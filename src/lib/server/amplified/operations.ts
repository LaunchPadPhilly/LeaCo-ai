import {
	DAY_MS,
	HOUR_MS,
	PROBLEM_ORDER,
	byId,
	dailySeries,
	dayString,
	good,
	intervalOf,
	isoOf,
	isoOrNull,
	mergeSeries,
	num,
	obj,
	parseAmplifiedTime,
	pointsOf,
	problemOf,
	productionMetrics,
	reportWindow,
	round,
	runTicketOf,
	str
} from './analytics.ts';
import { catalogIndex, describe, inField, type CatalogAsset } from './catalog.ts';
import { AmplifiedError, getData } from './client.ts';
import type { AssetType } from './types.ts';

/**
 * Operational tools added with Amplified's Nov 2026 API release: run/stop history and timer
 * settings, pumper notes and last operator activity, water injection, meters and the
 * daily-report problem-well list. Read-only aggregations over upstream GETs; nothing is stored.
 */

/** status_history is interval-grain: 7 days per request. Longer windows are read in 7-day steps. */
const INTERVAL_WINDOW_DAYS = 7;

function requireAssets(ids: string[], catalog: Awaited<ReturnType<typeof catalogIndex>>, types: AssetType[]) {
	const found: CatalogAsset[] = [];
	const unknown: string[] = [];
	for (const id of ids) {
		const a = catalog.byId.get(id);
		if (a && types.includes(a.type)) found.push(a);
		else unknown.push(id);
	}
	if (unknown.length) {
		throw new AmplifiedError(
			'INVALID_REQUEST',
			`Not a known ${types.join('/')} id: ${unknown.join(', ')}. Use amplified_find_assets to get exact ids (e.g. MLM-204-INJ).`
		);
	}
	return found;
}

// --- Well run history and timers -------------------------------------------------------

type Interval = NonNullable<ReturnType<typeof intervalOf>>;

function clipSeconds(i: Interval, from: number, to: number) {
	const s = Math.max(Date.parse(i.start ?? ''), from);
	const e = Math.min(Date.parse(i.end ?? ''), to);
	return Number.isFinite(s) && Number.isFinite(e) && e > s ? (e - s) / 1000 : 0;
}

function controlOf(value: unknown) {
	const v = obj(value);
	if (!v) return null;
	const on = num(v.on_time_seconds);
	const period = num(v.period_seconds);
	return {
		runMode: str(v.run_mode),
		onMinutes: on === null ? null : round(on / 60, 1),
		periodMinutes: period === null ? null : round(period / 60, 1),
		offsetMinutes: num(v.offset_seconds) === null ? null : round(num(v.offset_seconds)! / 60, 1),
		dutyPct: on !== null && period ? round((on / period) * 100, 0) : null,
		setBy: str(v.set_by),
		start: isoOf(v.start),
		end: isoOf(v.end)
	};
}

export async function wellHistory(input: { ids: string[]; days: number; maxIntervals: number }) {
	const now = Date.now();
	const from = now - input.days * DAY_MS;
	const catalog = await catalogIndex();
	const wells = requireAssets(input.ids, catalog, ['well']);
	const asWells = (tags: string[]) => wells.map((w) => ({ type: 'well' as const, customer_asset_id: w.id, tags }));

	// Intervals: consecutive 7-day windows, deduplicated on their start time.
	const intervals = new Map<string, Map<string, Interval>>();
	const errors = new Map<string, Set<string>>();
	const addErrors = (id: string, list: string[]) => {
		if (!list.length) return;
		const set = errors.get(id) ?? new Set();
		list.forEach((e) => set.add(e));
		errors.set(id, set);
	};
	for (let end = now; end > from; end -= INTERVAL_WINDOW_DAYS * DAY_MS) {
		const start = Math.max(from, end - INTERVAL_WINDOW_DAYS * DAY_MS);
		for (const r of await getData({ assets: asWells(['status_history']), start, end })) {
			const id = r.metadata.customer_asset_id ?? '';
			addErrors(id, r.errors);
			const map = intervals.get(id) ?? new Map<string, Interval>();
			for (const p of pointsOf(r.data.status_history)) {
				const i = intervalOf(p.value);
				if (i?.start) map.set(i.start, i);
			}
			intervals.set(id, map);
		}
	}

	// Daily measured runtime and control changes over the whole window (daily/event grain).
	const daily = byId(await getData({ assets: asWells(['measured_daily_runtime', 'control_settings']), start: from, end: now }));
	const current = byId(await getData({ assets: asWells(['control_settings', 'status_history', 'well_run_status', 'problem_status']) }));

	const result = wells.map((w) => {
		const list = [...(intervals.get(w.id)?.values() ?? [])].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
		const d = daily.get(w.id);
		const c = current.get(w.id);
		addErrors(w.id, [...(d?.errors ?? []), ...(c?.errors ?? [])]);

		const seconds = { running: 0, off: 0, no_data: 0 } as Record<string, number>;
		const stops: Record<string, number> = {};
		let downtime = 0;
		let runs = 0;
		let longestRun: Interval | null = null;
		const perDay = new Map<string, { runningHours: number; stops: number }>();

		for (const i of list) {
			const secs = clipSeconds(i, from, now);
			if (i.state) seconds[i.state] = (seconds[i.state] ?? 0) + secs;
			if (i.state === 'running') {
				runs++;
				if (!longestRun || (i.durationSeconds ?? 0) > (longestRun.durationSeconds ?? 0)) longestRun = i;
			}
			if (i.state === 'off') {
				const reason = i.stopReason ?? 'unknown';
				stops[reason] = (stops[reason] ?? 0) + 1;
				downtime += Math.min(i.downtimeSeconds ?? 0, secs || (i.downtimeSeconds ?? 0));
			}
			// Per UTC day: running hours and stops that began that day.
			const s = Date.parse(i.start ?? '');
			const e = Date.parse(i.end ?? '');
			if (Number.isFinite(s) && Number.isFinite(e)) {
				for (let day = Math.floor(Math.max(s, from) / DAY_MS) * DAY_MS; day < Math.min(e, now); day += DAY_MS) {
					const key = dayString(day);
					const entry = perDay.get(key) ?? { runningHours: 0, stops: 0 };
					if (i.state === 'running') entry.runningHours += clipSeconds(i, day, day + DAY_MS) / 3600;
					perDay.set(key, entry);
				}
				if (i.state === 'off' && s >= from) {
					const key = dayString(s);
					const entry = perDay.get(key) ?? { runningHours: 0, stops: 0 };
					entry.stops++;
					perDay.set(key, entry);
				}
			}
		}

		// measured_daily_runtime is stamped at the END of the day it measures.
		const measured = new Map<string, number | null>();
		for (const p of pointsOf(d?.data.measured_daily_runtime)) {
			measured.set(dayString(p.at - DAY_MS), p.quality === 'Bad' ? null : round(num(p.value)));
		}
		const days = [...new Set([...perDay.keys(), ...measured.keys()])]
			.filter((day) => day >= dayString(from))
			.sort()
			.map((day) => ({
				day,
				measuredRuntimePct: measured.get(day) ?? null,
				runningHours: round(perDay.get(day)?.runningHours ?? null),
				stops: perDay.get(day)?.stops ?? 0
			}));

		const lastStop = [...list].reverse().find((i) => i.state === 'off') ?? null;
		const changes = pointsOf(d?.data.control_settings)
			.map((p) => controlOf(p.value))
			.filter((x): x is NonNullable<typeof x> => Boolean(x))
			.reverse();
		const nowInterval = intervalOf(good(c?.data.status_history));

		return {
			...describe(w, w.id),
			now: {
				runStatus: str(good(c?.data.well_run_status)),
				state: nowInterval?.state ?? null,
				since: nowInterval?.start ?? null,
				sinceIsExact: nowInterval?.startIsExact ?? null,
				stopReason: nowInterval?.stopReason ?? null,
				problem: problemOf(good(c?.data.problem_status)),
				control: controlOf(good(c?.data.control_settings))
			},
			window: {
				runningHours: round(seconds.running / 3600),
				offHours: round(seconds.off / 3600),
				noDataHours: round((seconds.no_data ?? 0) / 3600),
				downtimeHours: round(downtime / 3600),
				runs,
				stopsByReason: stops,
				longestRun: longestRun
					? { start: longestRun.start, end: longestRun.end, hours: round((longestRun.durationSeconds ?? 0) / 3600, 2) }
					: null,
				lastStop: lastStop ? { at: lastStop.start, reason: lastStop.stopReason, control: lastStop.control } : null
			},
			days,
			controlChanges: { count: changes.length, latest: changes.slice(0, 10) },
			intervals: list.slice(-input.maxIntervals).reverse(),
			intervalsTruncated: list.length > input.maxIntervals ? list.length - input.maxIntervals : 0,
			errors: [...(errors.get(w.id) ?? [])]
		};
	});

	return {
		from: new Date(from).toISOString(),
		to: new Date(now).toISOString(),
		wells: result,
		notes: [
			'Intervals are what the well was measured doing: running, off or no_data. A stop is timer_off (the timer stopped it), shut_off, or unexpected_stop (it stopped while the control wanted it running).',
			'downtimeHours counts only time off while the control wanted the well running; a timer\'s planned off time is not downtime.',
			'measuredRuntimePct is the share of the UTC day the well was measured running. now.control is the run mode and timer in force (dutyPct = on time / period).',
			'Amplified does not report the time of day a well produced the most, or a free-text reason for a stop (see amplified_notes for pumper notes).'
		]
	};
}

// --- Notes and operator activity --------------------------------------------------------

const NOTE_TYPES: AssetType[] = ['well', 'tank', 'lease'];

export async function operatorNotes(input: {
	ids?: string[];
	field?: string;
	days: number;
	maxNotes: number;
	includeActivity: boolean;
	query?: string;
}) {
	const now = Date.now();
	const from = now - input.days * DAY_MS;
	const catalog = await catalogIndex();
	const assets = input.ids?.length
		? requireAssets(input.ids, catalog, NOTE_TYPES)
		: catalog.all.filter((a) => NOTE_TYPES.includes(a.type) && inField(input.field)(a));
	const request = (tags: string[]) => assets.map((a) => ({ type: a.type, customer_asset_id: a.id, tags }));

	const noteResults = assets.length ? await getData({ assets: request(['notes']), start: from, end: now }) : [];
	const needle = input.query?.toLowerCase().trim();
	const notes = noteResults
		.flatMap((r) => {
			const asset = catalog.byId.get(r.metadata.customer_asset_id ?? '');
			// An asset with no note in range answers one Bad point with a null value: skip it.
			return pointsOf(r.data.notes).flatMap((p) => {
				const v = obj(p.value);
				if (!v || p.quality === 'Bad') return [];
				return [
					{
						at: isoOf(v.created) ?? isoOrNull(p.at),
						...describe(asset, r.metadata.customer_asset_id ?? ''),
						author: str(v.author),
						text: str(v.text) ?? ''
					}
				];
			});
		})
		.filter((n) => !needle || n.text.toLowerCase().includes(needle))
		.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));

	let activity: unknown[] | undefined;
	if (input.includeActivity && assets.length) {
		const latest = await getData({ assets: request(['last_operator_activity']) });
		activity = latest
			.map((r) => {
				const v = obj(good(r.data.last_operator_activity));
				const time = parseAmplifiedTime(v?.time);
				return {
					...describe(catalog.byId.get(r.metadata.customer_asset_id ?? ''), r.metadata.customer_asset_id ?? ''),
					lastActivity: isoOrNull(time),
					daysAgo: time === null ? null : round((now - time) / DAY_MS),
					activityKind: str(v?.kind),
					by: str(v?.author)
				};
			})
			.sort((a, b) => (b.daysAgo ?? Infinity) - (a.daysAgo ?? Infinity));
	}

	return {
		from: new Date(from).toISOString(),
		to: new Date(now).toISOString(),
		assetsSearched: assets.length,
		noteCount: notes.length,
		notes: notes.slice(0, input.maxNotes),
		...(notes.length > input.maxNotes ? { notesTruncated: notes.length - input.maxNotes } : {}),
		...(activity ? { lastOperatorActivity: activity } : {}),
		errors: noteResults.filter((r) => r.errors.length).map((r) => ({ id: r.metadata.customer_asset_id, errors: r.errors })),
		notes_on_data: [
			"A lease's notes are the ones written on the lease itself, not on its wells and tanks.",
			'lastOperatorActivity is the newest note, operation log entry or hand-entered reading (kind note, operation_update or manual_reading), oldest first. Amplified does not record site visits, so this is the closest thing to a last check.'
		]
	};
}

// --- Water injection -------------------------------------------------------------------

export async function waterInjection(input: { reportDate?: number; field?: string }) {
	const { reportDay, yesterday, monthStart, start } = reportWindow(input.reportDate);
	const catalog = await catalogIndex();
	const injectors = catalog.of('well').filter((a) => a.kind === 'injector' && inField(input.field)(a));
	const leases = catalog.of('lease').filter(inField(input.field));
	const tanks = catalog.of('tank').filter(inField(input.field));

	const daily = byId(
		await getData({
			assets: [
				...injectors.map((a) => ({ type: 'well' as const, customer_asset_id: a.id, tags: ['daily_injected_volume'] })),
				...leases.map((a) => ({ type: 'lease' as const, customer_asset_id: a.id, tags: ['daily_water_injected'] }))
			],
			start,
			end: reportDay - 1
		})
	);
	const pressure = injectors.length
		? byId(
				await getData({
					assets: injectors.map((a) => ({ type: 'well' as const, customer_asset_id: a.id, tags: ['injection_pressure', 'last_connection'] }))
				})
			)
		: new Map();
	const hauls = tanks.length
		? byId(
				await getData({
					assets: tanks.map((a) => ({ type: 'tank' as const, customer_asset_id: a.id, tags: ['run_tickets'] })),
					start,
					end: reportDay - 1
				})
			)
		: new Map();

	const injectorRows = injectors
		.map((a) => {
			const series = dailySeries(daily.get(a.id)?.data.daily_injected_volume);
			const p = pressure.get(a.id);
			const psi = num(good(p?.data.injection_pressure));
			return {
				...describe(a, a.id),
				...productionMetrics(series, yesterday, monthStart),
				pressurePsig: round(psi),
				pressureAt: psi === null ? null : isoOf(p?.data.injection_pressure?.timestamp),
				lastConnection: isoOf(good(p?.data.last_connection)),
				errors: [...(daily.get(a.id)?.errors ?? []), ...(p?.errors ?? [])]
			};
		})
		.sort((a, b) => (b.total30Day ?? 0) - (a.total30Day ?? 0));

	const leaseSeries = leases.map((l) => ({ lease: l, series: dailySeries(daily.get(l.id)?.data.daily_water_injected) }));
	const byField = new Map<string, typeof leaseSeries>();
	for (const ls of leaseSeries) byField.set(ls.lease.field, [...(byField.get(ls.lease.field) ?? []), ls]);

	const waterHaulDays = new Map<string, number>();
	let waterHauled30 = 0;
	for (const [, r] of hauls) {
		for (const p of pointsOf(r.data.run_tickets)) {
			const t = runTicketOf(p.value);
			if (t?.fluid !== 'water' || t.correctedVolume === null) continue;
			const day = (t.pickupTime ?? isoOrNull(p.at) ?? '').slice(0, 10);
			waterHaulDays.set(day, (waterHaulDays.get(day) ?? 0) + t.correctedVolume);
			if (p.at >= yesterday - 29 * DAY_MS) waterHauled30 += t.correctedVolume;
		}
	}

	return {
		reportDate: dayString(reportDay),
		yesterday: dayString(yesterday),
		unit: 'bbl',
		total: productionMetrics(mergeSeries(leaseSeries.map((l) => l.series)), yesterday, monthStart),
		byField: [...byField.entries()]
			.map(([field, members]) => ({
				field,
				leases: members.map((m) => m.lease.id),
				...productionMetrics(mergeSeries(members.map((m) => m.series)), yesterday, monthStart)
			}))
			.filter((f) => f.daysWithData30 > 0),
		injectors: injectorRows,
		waterHauledFromTanks: {
			total30Day: round(waterHauled30),
			yesterday: round(waterHaulDays.get(dayString(yesterday)) ?? null),
			note: 'Water hauled off tanks (filed run tickets with fluid water).'
		},
		notes: [
			'Days are UTC; a day nothing was reported for is absent, not zero. A lease total is exactly the sum of its injectors.',
			'pressurePsig is the newest injection-pressure minute of the last 24 hours (null when none).',
			'Third-party water received and disposal volumes are not recorded by Amplified.'
		]
	};
}

// --- Meters -----------------------------------------------------------------------------

export async function meterReadings(input: { days: number }) {
	const now = Date.now();
	const catalog = await catalogIndex();
	const meters = catalog.of('meter');
	if (!meters.length) return { checkedAt: new Date(now).toISOString(), meters: [] };
	const request = (tags: string[]) => meters.map((m) => ({ type: 'meter' as const, customer_asset_id: m.id, tags }));
	const latest = byId(await getData({ assets: request(['flow_rate', 'daily_volume', 'static_pressure', 'temperature', 'last_connection']) }));
	const history = input.days
		? byId(await getData({ assets: request(['daily_volume']), start: startOfDayAgo(now, input.days), end: now }))
		: new Map();

	const reading = (tag: { value?: unknown; quality?: string; timestamp?: string | null; unit?: string } | undefined) => {
		const v = num(good(tag));
		return v === null ? null : { value: round(v, 2), unit: tag?.unit ?? null, at: isoOf(tag?.timestamp) };
	};

	return {
		checkedAt: new Date(now).toISOString(),
		meters: meters.map((m) => {
			const l = latest.get(m.id);
			const lastConnection = parseAmplifiedTime(good(l?.data.last_connection));
			return {
				...describe(m, m.id),
				latitude: m.latitude,
				longitude: m.longitude,
				flowRate: reading(l?.data.flow_rate),
				dailyVolume: reading(l?.data.daily_volume),
				staticPressure: reading(l?.data.static_pressure),
				temperature: reading(l?.data.temperature),
				lastConnection: isoOrNull(lastConnection),
				hoursSilent: lastConnection === null ? null : round((now - lastConnection) / HOUR_MS),
				...(input.days
					? {
							dailyVolumes: pointsOf(history.get(m.id)?.data.daily_volume)
								.filter((p) => p.quality !== 'Bad')
								.map((p) => ({ day: dayString(p.at), value: round(num(p.value), 2) }))
						}
					: {}),
				errors: l?.errors ?? []
			};
		}),
		notes: [
			'pressure_sensor meters (…-CHP) are the casing head pressure sensors on the MLM injectors: their staticPressure is the casing head pressure, psig. Producers have no casing sensor.',
			'flow_meter EU-001-FM is the East Eumont separator flow meter. Units follow the meter (barrels or MCF); a tag a meter has no sensor for is null.',
			'MLM-294-CHP is named for well 294, which is not in LeaCo\'s list; Amplified has asked LeaCo which well it is on.'
		]
	};
}

function startOfDayAgo(now: number, days: number) {
	return Math.floor(now / DAY_MS) * DAY_MS - days * DAY_MS;
}

// --- Problem wells -------------------------------------------------------------------------

export async function problemWells(input: { field?: string }) {
	const catalog = await catalogIndex();
	const leases = catalog.of('lease').filter(inField(input.field));
	const results = leases.length
		? await getData({ assets: leases.map((l) => ({ type: 'lease' as const, customer_asset_id: l.id, tags: ['problem_wells'] })) })
		: [];
	const now = Date.now();

	const wells = results
		.flatMap((r) =>
			pointsOf(r.data.problem_wells).flatMap((p) => {
				const v = obj(p.value);
				if (!v || p.quality === 'Bad') return [];
				const id = str(v.customer_asset_id);
				const problem = problemOf(v);
				const since = parseAmplifiedTime(v.since);
				return [{
					id,
					name: str(v?.asset_name) ?? id,
					lease: catalog.byId.get(r.metadata.customer_asset_id ?? '')?.name ?? r.metadata.asset_name ?? null,
					field: catalog.leaseField(r.metadata.customer_asset_id ?? ''),
					level: problem?.level ?? 'none',
					issues: problem?.issues ?? [],
					since: problem?.since ?? null,
					daysOpen: since === null ? null : round((now - since) / DAY_MS)
				}];
			})
		)
		.sort((a, b) => PROBLEM_ORDER.indexOf(a.level) - PROBLEM_ORDER.indexOf(b.level) || (b.since ?? '').localeCompare(a.since ?? ''));

	const counts: Record<string, number> = {};
	for (const w of wells) counts[w.level] = (counts[w.level] ?? 0) + 1;

	return {
		checkedAt: new Date(now).toISOString(),
		counts,
		wells,
		errors: results.filter((r) => r.errors.length).map((r) => ({ lease: r.metadata.customer_asset_id, errors: r.errors })),
		notes: [
			'This is the problem-well list of the Amplified daily report email, by the same rule, as of now.',
			'critical: an open Inactive, Emergency shutdown, No power, Rod part or Tubing leak ticket. warning: Runaway, Low pressure, High pressure or Load anomaly. shut_off: a control keeps it shut off, with no ticket above.',
			'Covers active producing wells on rod pump. The tickets themselves, with their text, come from amplified_well_health with includeTickets, or the tickets tag in amplified_data.'
		]
	};
}


