import { catalogIndex, describe, inField, type AssetKind, type CatalogAsset } from './catalog.ts';
import { getData } from './client.ts';
import type { AssetResult, TagData } from './types.ts';

/**
 * Read-only aggregations over the Amplified Customer API, shaped for MCP answers:
 * lease production rollups, fleet health, tank activity, series downsampling and
 * asset search. Everything here is derived from upstream GETs; nothing is stored.
 *
 * Amplified timestamps are UTC strings without a zone ("2026-11-20 18:38:20").
 * Outputs use ISO-8601 with `Z` so clients never have to guess the zone.
 */

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
const START_WINDOW_MS = 30 * 60_000;

// --- Small helpers -----------------------------------------------------------------

export function parseAmplifiedTime(value: unknown): number | null {
	if (typeof value !== 'string' || !value.trim()) return null;
	const iso = value.trim().replace(' ', 'T');
	const ms = Date.parse(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`);
	return Number.isNaN(ms) ? null : ms;
}

export const isoOrNull = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
export const dayString = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const startOfUtcDay = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const round = (v: number | null, dp = 1) => (v === null ? null : Math.round(v * 10 ** dp) / 10 ** dp);
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : null);

/** A single-point tag's value, unless its quality is Bad. */
export const good = (tag: TagData | undefined) => (tag && tag.quality !== 'Bad' ? tag.value : undefined);
export const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
export const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
/** Amplified's "YYYY-MM-DD HH:MM:SS" UTC string → ISO-8601 with Z. */
export const isoOf = (v: unknown) => isoOrNull(parseAmplifiedTime(v));

export type Point = { at: number; value: unknown; quality?: string };

/** A tag's points, oldest first. A single-point tag (LATEST/CLOSEST) yields one point. */
export function pointsOf(tag: TagData | undefined): Point[] {
	if (!tag) return [];
	const raw = tag.values ?? (tag.value !== undefined ? [tag] : []);
	const points: Point[] = [];
	for (const p of raw) {
		const at = parseAmplifiedTime(p.timestamp);
		if (at !== null) points.push({ at, value: p.value, quality: p.quality });
	}
	return points.sort((a, b) => a.at - b.at);
}

export function byId(results: AssetResult[]) {
	const map = new Map<string, AssetResult>();
	for (const r of results) if (r.metadata.customer_asset_id) map.set(r.metadata.customer_asset_id, r);
	return map;
}

// --- Lease production --------------------------------------------------------------

export type DailySeries = Map<number, number>;

export function dailySeries(tag: TagData | undefined): DailySeries {
	const series: DailySeries = new Map();
	for (const p of pointsOf(tag)) {
		const v = num(p.value);
		if (v !== null && p.quality !== 'Bad') series.set(startOfUtcDay(p.at), v);
	}
	return series;
}

export function mergeSeries(all: DailySeries[]): DailySeries {
	const merged: DailySeries = new Map();
	for (const s of all) for (const [day, v] of s) merged.set(day, (merged.get(day) ?? 0) + v);
	return merged;
}

export function productionMetrics(series: DailySeries, yesterday: number, monthStart: number) {
	const valuesIn = (from: number, to: number) => {
		const out: number[] = [];
		for (let d = from; d <= to; d += DAY_MS) {
			const v = series.get(d);
			if (v !== undefined) out.push(v);
		}
		return out;
	};
	const y = series.get(yesterday) ?? null;
	const prior = series.get(yesterday - DAY_MS) ?? null;
	const last7 = valuesIn(yesterday - 6 * DAY_MS, yesterday);
	const month = valuesIn(monthStart, yesterday);
	const last30 = valuesIn(yesterday - 29 * DAY_MS, yesterday);
	return {
		yesterday: round(y),
		priorDay: round(prior),
		changePct: y !== null && prior ? round(((y - prior) / prior) * 100, 0) : null,
		avg7Day: round(mean(last7)),
		monthToDate: round(sum(month)),
		monthAvg: round(mean(month)),
		total30Day: round(sum(last30)),
		daysWithData30: last30.length
	};
}

/** Report-day framing shared by the daily tools: yesterday (UTC), its month start, and a window start covering both. */
export function reportWindow(reportDate?: number) {
	const reportDay = startOfUtcDay(reportDate ?? Date.now());
	const yesterday = reportDay - DAY_MS;
	const y = new Date(yesterday);
	const monthStart = Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), 1);
	return { reportDay, yesterday, monthStart, start: Math.min(monthStart, yesterday - 29 * DAY_MS) };
}

export async function leaseProduction(input: { reportDate?: number; groupBy: 'field' | 'lease' }) {
	const { reportDay, yesterday, monthStart, start } = reportWindow(input.reportDate);

	const catalog = await catalogIndex();
	const leases = catalog.of('lease');
	const results = await getData({
		assets: leases.map((l) => ({
			type: 'lease' as const,
			customer_asset_id: l.id,
			tags: ['daily_oil_production', 'daily_water_production', 'daily_water_injected']
		})),
		start,
		// Stop before the report day so its partial (not yet complete) value is excluded.
		end: reportDay - 1
	});

	const perLease = results.map((r) => {
		const id = r.metadata.customer_asset_id ?? 'unknown';
		return {
			id,
			name: r.metadata.asset_name ?? id,
			field: catalog.leaseField(id),
			oil: dailySeries(r.data.daily_oil_production),
			water: dailySeries(r.data.daily_water_production),
			injected: dailySeries(r.data.daily_water_injected),
			errors: r.errors
		};
	});

	const groups = new Map<string, typeof perLease>();
	for (const lease of perLease) {
		const key = input.groupBy === 'field' ? lease.field : lease.id;
		groups.set(key, [...(groups.get(key) ?? []), lease]);
	}

	const metrics = (members: typeof perLease) => ({
		oil: productionMetrics(mergeSeries(members.map((m) => m.oil)), yesterday, monthStart),
		ownWater: productionMetrics(mergeSeries(members.map((m) => m.water)), yesterday, monthStart),
		waterInjected: productionMetrics(mergeSeries(members.map((m) => m.injected)), yesterday, monthStart)
	});

	const allRows = [...groups.entries()].map(([name, members]) => ({
		name,
		leases: members.map((m) => `${m.id} (${m.name})`),
		...metrics(members)
	}));
	const hasData = (r: (typeof allRows)[number]) =>
		r.oil.daysWithData30 > 0 || r.ownWater.daysWithData30 > 0 || r.waterInjected.daysWithData30 > 0;
	const rows = allRows.filter(hasData).sort((a, b) => (b.oil.total30Day ?? 0) - (a.oil.total30Day ?? 0));
	const noData = allRows.filter((r) => !hasData(r)).map((r) => r.name);

	return {
		reportDate: dayString(reportDay),
		yesterday: dayString(yesterday),
		unit: 'bbl',
		groupBy: input.groupBy,
		rows,
		...(noData.length ? { noData } : {}),
		total: metrics(perLease),
		errors: perLease.filter((l) => l.errors.length).map((l) => ({ lease: l.id, errors: l.errors })),
		notes: [
			'Days are UTC. A day with no value is absent, not zero; averages are over days with data.',
			"ownWater is water produced on the lease. waterInjected is the sum of the lease's injection wells (per injector: amplified_water_injection).",
			'Lease figures already include the tank run tickets: never add tank tickets on top.',
			'Third-party water received and disposal volumes are not recorded by Amplified.'
		]
	};
}

// --- Fleet health ------------------------------------------------------------------

const SEVERITY = ['offline', 'error', 'shutdown', 'unknown', 'idle', 'running', 'reporting'] as const;
type HealthStatus = (typeof SEVERITY)[number];
export const PROBLEM_ORDER = ['critical', 'warning', 'shut_off', 'none'];

const PRODUCER_TAGS = ['well_run_status', 'daily_runtime', 'last_connection', 'problem_status', 'status_history'];
const INJECTOR_TAGS = ['last_connection', 'daily_injected_volume', 'injection_pressure'];

/** One `status_history` interval, shaped for output. */
export function intervalOf(value: unknown) {
	const v = obj(value);
	if (!v) return null;
	return {
		state: str(v.state),
		start: isoOf(v.start),
		end: isoOf(v.end),
		durationSeconds: num(v.duration_seconds),
		control: str(v.control),
		stopReason: str(v.reason),
		downtimeSeconds: num(v.downtime_seconds),
		startIsExact: v.start_is_exact !== false
	};
}

/** The `status_history` LATEST interval: the state the well is in now and since when. */
export function currentInterval(tag: TagData | undefined) {
	const i = intervalOf(good(tag));
	if (!i) return null;
	return { state: i.state, since: i.start, sinceIsExact: i.startIsExact, control: i.control, stopReason: i.stopReason };
}

export function problemOf(value: unknown) {
	const v = obj(value);
	if (!v) return null;
	return {
		level: str(v.level) ?? 'none',
		issues: Array.isArray(v.issues) ? v.issues.filter((i): i is string => typeof i === 'string') : [],
		since: isoOf(v.since)
	};
}

export async function wellHealth(input: {
	staleHours: number;
	lowRuntimePct: number;
	includeTickets: boolean;
	field?: string;
}) {
	const now = Date.now();
	const catalog = await catalogIndex();
	const selected = catalog.of('well').filter(inField(input.field));
	const ticketTag = input.includeTickets ? ['tickets'] : [];

	const results = byId(
		selected.length
			? await getData({
					assets: selected.map((a) => ({
						type: 'well' as const,
						customer_asset_id: a.id,
						tags: [...(a.kind === 'injector' ? INJECTOR_TAGS : PRODUCER_TAGS), ...ticketTag]
					}))
				})
			: []
	);

	const rows = selected.map((asset) => {
		const id = asset.id;
		const r = results.get(id);
		const injector = asset.kind === 'injector';
		const injectedTag = r?.data.daily_injected_volume;
		const injectedBbl = num(good(injectedTag));
		const pressureTag = r?.data.injection_pressure;
		const pressure = num(good(pressureTag));
		const pressureAt = pressure === null ? null : parseAmplifiedTime(pressureTag?.timestamp);
		// Many injector devices answer last_connection with Bad quality while still sending
		// pressure every minute, so an injector is as fresh as its newest pressure reading.
		const lastConnection =
			[parseAmplifiedTime(good(r?.data.last_connection)), injector ? pressureAt : null]
				.filter((t): t is number => t !== null)
				.sort((a, b) => b - a)[0] ?? null;
		const hoursSilent = lastConnection === null ? null : round((now - lastConnection) / HOUR_MS);
		const runStatus = str(good(r?.data.well_run_status));
		const offline = lastConnection === null || (hoursSilent ?? 0) > input.staleHours;

		let status: HealthStatus;
		if (!r || (r.errors.length && !Object.keys(r.data).length)) status = 'error';
		else if (offline) status = 'offline';
		else if (injector) status = 'reporting';
		else if (/shut/i.test(runStatus ?? '')) status = 'shutdown';
		else if (/idle/i.test(runStatus ?? '')) status = 'idle';
		else if (/run/i.test(runStatus ?? '')) status = 'running';
		else status = 'unknown';

		const tickets = pointsOf(r?.data.tickets)
			.map((p) => obj(p.value))
			.filter((t): t is Record<string, unknown> => Boolean(t));

		return {
			id,
			name: asset.name,
			kind: asset.kind,
			lease: asset.lease,
			field: asset.field,
			status,
			runStatus,
			current: injector ? null : currentInterval(r?.data.status_history),
			problem: injector ? null : problemOf(good(r?.data.problem_status)),
			runtimePctYesterday: injector ? null : round(num(good(r?.data.daily_runtime))),
			injection: injector
				? {
						latestDay: injectedBbl === null ? null : (str(injectedTag?.timestamp) ?? '').slice(0, 10) || null,
						latestDayBbl: round(injectedBbl),
						pressurePsig: round(pressure),
						pressureAt: isoOrNull(pressureAt)
					}
				: null,
			lastHeard: isoOrNull(lastConnection),
			hoursSilent,
			...(input.includeTickets
				? {
						openTickets: tickets.length,
						tickets: tickets
							.slice(0, 5)
							.map((t) => ({ title: str(t.title), type: str(t.type), priority: str(t.priority), created: isoOf(t.created) }))
					}
				: {}),
			...(r?.errors.length ? { errors: r.errors } : {})
		};
	});

	rows.sort((a, b) => SEVERITY.indexOf(a.status) - SEVERITY.indexOf(b.status) || a.id.localeCompare(b.id));

	const producers = rows.filter((r) => r.kind !== 'injector');
	const injectors = rows.filter((r) => r.kind === 'injector');
	const count = (list: typeof rows, status: HealthStatus) => list.filter((r) => r.status === status).length;
	const problems = producers
		.filter((r) => r.problem && r.problem.level !== 'none')
		.sort((a, b) => PROBLEM_ORDER.indexOf(a.problem!.level) - PROBLEM_ORDER.indexOf(b.problem!.level));
	const newestInjectionDay =
		injectors
			.map((r) => r.injection?.latestDay)
			.filter((d): d is string => Boolean(d))
			.sort()
			.at(-1) ?? null;

	return {
		checkedAt: new Date(now).toISOString(),
		staleHours: input.staleHours,
		producers: {
			total: producers.length,
			ranYesterday: producers.filter((r) => (r.runtimePctYesterday ?? 0) > 0).length,
			running: count(producers, 'running'),
			idle: count(producers, 'idle'),
			shutdown: count(producers, 'shutdown'),
			offline: count(producers, 'offline'),
			unknownOrError: count(producers, 'unknown') + count(producers, 'error'),
			lowRuntime: producers
				.filter((r) => r.runtimePctYesterday !== null && r.runtimePctYesterday > 0 && r.runtimePctYesterday < input.lowRuntimePct)
				.map((r) => ({ id: r.id, runtimePctYesterday: r.runtimePctYesterday })),
			problemWells: problems.map((r) => ({ id: r.id, name: r.name, ...r.problem! }))
		},
		injectors: {
			total: injectors.length,
			reporting: count(injectors, 'reporting'),
			offline: count(injectors, 'offline'),
			newestInjectionDay,
			takingWaterOnNewestDay: injectors.filter(
				(r) => r.injection?.latestDay === newestInjectionDay && (r.injection?.latestDayBbl ?? 0) > 0
			).length
		},
		notes: [
			'current.since is when the well entered its current state, searched up to 7 days back (sinceIsExact false: longer than that).',
			'problem follows the daily report email rule: critical, warning, shut_off or none.',
			"lastHeard is the device's last connection; for an injector, the newer of that and its latest injection-pressure reading (many injector devices do not report last_connection).",
			"injection.latestDayBbl is the injector's newest reported UTC day (up to 90 days back); the current day is a running total until it closes."
		],
		wells: rows
	};
}

// --- Tank activity -----------------------------------------------------------------

/** One whole run ticket (`run_tickets` tag), shaped for output. Volumes bbl, gauges ft. */
export function runTicketOf(value: unknown) {
	const v = obj(value);
	if (!v) return null;
	return {
		ticketNumber: str(v.ticket_number) ?? (num(v.ticket_number) !== null ? String(v.ticket_number) : null),
		pickupTime: isoOf(v.pickup_time),
		fluid: str(v.fluid_type),
		hauler: str(v.hauler),
		correctedVolume: round(num(v.corrected_volume), 2),
		grossObservedVolume: round(num(v.gross_observed_volume), 2),
		grossStandardVolume: round(num(v.gross_standard_volume), 2),
		bswVolume: round(num(v.bsw_volume), 2),
		bswPercent: round(num(v.bsw_percent), 2),
		openingGaugeFt: round(num(v.opening_gauge), 2),
		closingGaugeFt: round(num(v.closing_gauge), 2),
		observedApi: round(num(v.observed_api), 1),
		observedTemperatureF: round(num(v.observed_temperature), 1),
		sealOff: str(v.seal_off),
		sealOn: str(v.seal_on),
		notes: str(v.notes),
		onLedger: v.on_ledger !== false
	};
}

export async function tankActivity(input: { hours: number; staleHours: number }) {
	const now = Date.now();
	const start = now - input.hours * HOUR_MS;
	const catalog = await catalogIndex();
	const tanks = catalog.of('tank');
	if (!tanks.length) return { checkedAt: new Date(now).toISOString(), tanks: [] };

	const asset = (tags: string[]) => tanks.map((t) => ({ type: 'tank' as const, customer_asset_id: t.id, tags }));
	const latest = byId(await getData({ assets: asset(['volume', 'top_liquid_level', 'high_level', 'capacity', 'last_connection']) }));
	// CLOSEST on tank volume can answer with a current point, so read the first good
	// minute of a short window at the start instead.
	const atStart = byId(await getData({ assets: asset(['volume']), start, end: start + START_WINDOW_MS }));
	const tickets = byId(await getData({ assets: asset(['run_tickets', 'bsw_ticket_volume']), start, end: now }));

	const rows = tanks.map((tank) => {
		const id = tank.id;
		const l = latest.get(id);
		const s = atStart.get(id);
		const t = tickets.get(id);
		const volumeNow = num(good(l?.data.volume));
		const capacity = num(good(l?.data.capacity));
		const startPoint = pointsOf(s?.data.volume).find((p) => p.quality !== 'Bad' && num(p.value) !== null);
		const volumeStart = startPoint ? num(startPoint.value) : null;
		const lastConnection = parseAmplifiedTime(l?.data.last_connection?.value);
		const hoursSilent = lastConnection === null ? null : round((now - lastConnection) / HOUR_MS);

		const pickups = pointsOf(t?.data.run_tickets)
			.map((p) => runTicketOf(p.value))
			.filter((p): p is NonNullable<typeof p> => Boolean(p));
		const cleanings = pointsOf(t?.data.bsw_ticket_volume)
			.filter((p) => num(p.value) !== null)
			.map((p) => ({ at: isoOrNull(p.at), volume: round(num(p.value)) }));

		return {
			id,
			name: tank.name,
			kind: tank.kind,
			lease: tank.lease,
			field: tank.field,
			volumeNow: round(volumeNow),
			capacity: round(capacity),
			fullPct: volumeNow !== null && capacity ? round((volumeNow / capacity) * 100, 0) : null,
			volumeAtWindowStart: round(volumeStart),
			volumeAtWindowStartTime: isoOrNull(startPoint?.at ?? null),
			change: volumeNow !== null && volumeStart !== null ? round(volumeNow - volumeStart) : null,
			levelFt: round(num(good(l?.data.top_liquid_level)), 2),
			highLevelFt: round(num(good(l?.data.high_level)), 2),
			lastConnection: isoOrNull(lastConnection),
			gaugeStale: lastConnection === null || (hoursSilent ?? 0) > input.staleHours,
			pickups,
			bswCleanings: cleanings,
			errors: [...(l?.errors ?? []), ...(t?.errors ?? [])]
		};
	});

	const allPickups = rows.flatMap((r) => r.pickups);
	const hauled = (fluid: string) => round(sum(allPickups.filter((p) => p.fluid === fluid).map((p) => p.correctedVolume ?? 0)));

	return {
		checkedAt: new Date(now).toISOString(),
		windowHours: input.hours,
		unit: 'bbl',
		summary: {
			tanks: rows.length,
			staleGauges: rows.filter((r) => r.gaugeStale).map((r) => r.id),
			pickups: allPickups.length,
			pickedUpVolume: round(sum(allPickups.map((p) => p.correctedVolume ?? 0))),
			oilHauled: hauled('oil'),
			waterHauled: hauled('water')
		},
		tanks: rows,
		notes: [
			'Pickups are filed run tickets in the window; a haul nobody filed is absent. Ticket volumes are barrels, gauges feet.',
			'Amplified records the hauler, not the purchaser, and no skim-oil split.',
			'onLedger false: the operator kept the ticket out of the lease ledger, so lease production does not count it.',
			'A drop in volume without a pickup may be an unfiled haul, a transfer or a gauge problem.'
		]
	};
}

// --- Downsampling ------------------------------------------------------------------

/** Replaces a series' raw points with per-hour or per-day {avg,min,max,count} buckets. */
export function downsample(tag: TagData, interval: 'hour' | 'day') {
	if (!tag.values) return tag;
	const size = interval === 'hour' ? HOUR_MS : DAY_MS;
	const buckets = new Map<number, { total: number; min: number; max: number; count: number }>();
	let nonNumeric = 0;
	for (const p of pointsOf(tag)) {
		const v = num(p.value);
		if (v === null || p.quality === 'Bad') {
			nonNumeric++;
			continue;
		}
		const key = Math.floor(p.at / size) * size;
		const b = buckets.get(key);
		if (b) {
			b.total += v;
			b.min = Math.min(b.min, v);
			b.max = Math.max(b.max, v);
			b.count++;
		} else buckets.set(key, { total: v, min: v, max: v, count: 1 });
	}
	return {
		unit: tag.unit,
		interval,
		rawPoints: tag.values.length,
		...(nonNumeric ? { skippedPoints: nonNumeric } : {}),
		buckets: [...buckets.entries()]
			.sort(([a], [b]) => a - b)
			.map(([start, b]) => ({
				start: new Date(start).toISOString(),
				avg: round(b.total / b.count, 3),
				min: b.min,
				max: b.max,
				count: b.count
			}))
	};
}

// --- Asset search ------------------------------------------------------------------

const ALIASES: Record<string, string> = {
	mlmu: 'myers langlie mattix unit',
	eeu: 'east eumont unit',
	mewa: 'mary e wills a',
	nct1: 'nct 1'
};

const tokens = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.split(' ')
		.filter(Boolean);

/** Number tokens lose leading zeros, so "204", "#204" and the ID part "204" (or "24" and "024") match. */
const normalize = (t: string) => (/^\d+$/.test(t) ? String(Number(t)) : t);

function queryTokens(query: string) {
	return tokens(query)
		.flatMap((t) => (ALIASES[t] ? tokens(ALIASES[t]) : [t]))
		.map(normalize);
}

/** Every query token must match a token of the text: numbers exactly, words by prefix. */
export function matches(text: string, query: string[]) {
	const textTokens = tokens(text).map(normalize);
	return query.every((q) => textTokens.some((t) => (/^\d+$/.test(q) ? t === q : t.startsWith(q))));
}

const KIND_FILTER: Record<string, AssetKind[]> = {
	producer: ['producer', 'well'],
	injector: ['injector'],
	tank: ['oil_tank', 'water_tank', 'tank'],
	oil_tank: ['oil_tank'],
	water_tank: ['water_tank'],
	meter: ['flow_meter', 'pressure_sensor', 'meter'],
	lease: ['lease'],
	other: ['battery']
};
export const kindFilters = Object.keys(KIND_FILTER) as [string, ...string[]];

export async function findAssets(input: { query?: string; kind?: string; field?: string }) {
	const catalog = await catalogIndex();
	const q = input.query ? queryTokens(input.query) : [];
	const kinds = input.kind ? KIND_FILTER[input.kind] : null;
	const found = catalog.all.filter(
		(a: CatalogAsset) =>
			(!kinds || kinds.includes(a.kind)) && inField(input.field)(a) && (!q.length || matches(`${a.id} ${a.name} ${a.lease ?? ''}`, q))
	);

	const counts: Record<string, number> = {};
	for (const a of found) counts[a.kind] = (counts[a.kind] ?? 0) + 1;
	return {
		count: found.length,
		counts,
		assets: found.map((a) => ({ ...describe(a, a.id), type: a.type, latitude: a.latitude, longitude: a.longitude })),
		note: 'Use `id` as customer_asset_id and `type` as the asset type in amplified_data. Positions are those on the Amplified dashboard map (decimal degrees); leases have none.'
	};
}
