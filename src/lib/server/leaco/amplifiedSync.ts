import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { AmplifiedError, getAssets, getData } from '../amplified/client.ts';
import { isAmplifiedConfigured } from '../amplified/config.ts';
import type { AssetResult, TagData } from '../amplified/types.ts';
import {
	LIVE_STALE_MS,
	leaseArea,
	type LiveLease,
	type LiveRunStatus,
	type LiveSnapshot,
	type LiveState,
	type LiveNote,
	type LiveTicket,
	type LiveWell,
	type LiveWellDay,
	dayPoints,
	parseAmplifiedTime,
	todaySoFar
} from '../../leaco/ops/live.ts';
import {
	dailyAverages,
	lastCompleteDays,
	matchCasingSensors,
	mergeDays,
	pressureWindows,
	trustedReadDays
} from '../../leaco/ops/injectorPressure.ts';
import reference from '../../leaco/reference/wells.json' with { type: 'json' };

/**
 * The Amplified connector for the dashboard: source → (memory) → dashboard.
 *
 * Pulls every well, lease and injector casing sensor LeaCo has in Amplified (read-only GET, ~21 requests, well under the
 * 100/minute limit): current well state, each lease's daily oil, produced water and water
 * injected, and each well's daily measured runtime (producers) or injected barrels (injectors) and keeps the result in this server process's memory, so it works in any
 * container. Wells are tied to public state records (src/lib/leaco/reference/wells.json) only
 * through reviewed links: "confirmed", or "probable" (same lease and number, kind labelled
 * differently). An asset with no reviewed link is shown on its own, unlinked. Nothing is guessed.
 * Links match on Amplified's numeric asset id, which is permanent: the customer_asset_id
 * text changed when Amplified moved to LeaCo's code scheme (Nov 2026, e.g. `EU-021-PRD`).
 *
 * Locally, where data/private/ exists, the snapshot is also cached there so a dev-server
 * restart doesn't need a fresh pull. Deployed, it lives in memory and a server timer
 * (startAmplifiedSchedule, started from hooks.server.ts) refreshes it every 15 min.
 */
const CACHE_DIR = 'data/private/amplified';
const CACHE_FILE = `${CACHE_DIR}/live.json`;

const WELL_TAGS = ['well_run_status', 'daily_runtime', 'tubing_pressure', 'casing_pressure', 'last_connection', 'tickets'];
/**
 * Injectors have no tubing_pressure/casing_pressure (Amplified returns them empty, quality Bad).
 * Their injection pressure is `injection_pressure`; their casing pressure is a separate
 * casing-head sensor meter (MLM-<n>-CHP, `static_pressure`), matched in injectorPressure.ts.
 */
const INJECTOR_TAGS = ['well_run_status', 'daily_runtime', 'injection_pressure', 'last_connection', 'tickets'];
const SENSOR_TAGS = ['static_pressure', 'last_connection'];
/** Daily average injection pressure is kept for the dashboard's 30 shown days. */
const PRESSURE_DAYS = 30;
const LEASE_TAGS = ['daily_oil_production', 'daily_water_production', 'daily_water_injected'];
/** 60 days so 30-day oil totals can be computed for each of the last 30 days. */
const LEASE_DAYS = 60;
/** Per-well daily values for the dashboard's 30 shown days, plus one for end-of-day stamps. */
const WELL_DAYS = 32;
const PRODUCER_DAILY_TAG = 'measured_daily_runtime';
const INJECTOR_DAILY_TAG = 'daily_injected_volume';
const isInjectorId = (customerAssetId: string, name: string | null | undefined) => /-INJ$/i.test(customerAssetId) || /injector/i.test(name ?? '');
const DAY_MS = 86_400_000;

type RefWell = (typeof reference.wells)[number];

// ---------- links from the committed public reference

function links() {
	const byAmplifiedId = new Map<number, RefWell>();
	const notLinked: Record<string, string> = {};
	for (const w of reference.wells) {
		const link = w.amplified;
		if (link && link.amplifiedId !== null && (link.status === 'confirmed' || link.status === 'probable')) byAmplifiedId.set(link.amplifiedId, w);
		else notLinked[w.key] = link?.note ?? 'No Amplified asset has an ID for this well yet.';
	}
	return { byAmplifiedId, notLinked };
}

// ---------- shaping values (Bad quality or missing → null, never zero)

const good = (d: TagData | undefined) => (d && d.quality !== 'Bad' ? d.value : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** When a good reading was taken (Amplified's UTC timestamp), or null. */
const readAt = (d: TagData | undefined) => (d && d.quality !== 'Bad' && num(d.value) !== null && typeof d.timestamp === 'string' && d.timestamp.trim() ? d.timestamp : null);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const runStatus = (v: unknown): LiveRunStatus | null => (v === 'Running' || v === 'Shutdown' || v === 'Idle' ? v : null);

function tickets(d: TagData | undefined): LiveTicket[] {
	return (d?.values ?? [])
		.map((p) => p.value as Record<string, unknown> | null)
		.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
		.map((v) => ({
			id: num(v.id),
			title: str(v.title) ?? 'Untitled ticket',
			type: str(v.type),
			priority: str(v.priority),
			status: str(v.status),
			created: str(v.created),
			assetName: str(v.asset_name)
		}));
}

function toWell(r: AssetResult, ref: RefWell | undefined): LiveWell {
	const id = r.metadata.customer_asset_id ?? '';
	const link = ref?.amplified;
	const injector = isInjectorId(id, r.metadata.asset_name);
	return {
		key: ref ? ref.key : `AMP-${id}`,
		customerAssetId: id,
		amplifiedId: r.metadata.amplified_id ?? null,
		name: r.metadata.asset_name ?? id.replace(/_/g, ' '),
		leaseName: r.metadata.lease_name ?? null,
		link: link?.status === 'confirmed' || link?.status === 'probable' ? link.status : null,
		linkNote: link?.status === 'probable' ? link.note : null,
		status: runStatus(good(r.data.well_run_status)),
		runtimeYesterday: num(good(r.data.daily_runtime)),
		tubingPressure: injector ? null : num(good(r.data.tubing_pressure)),
		casingPressure: injector ? null : num(good(r.data.casing_pressure)),
		...(injector
			? { injectionPressure: num(good(r.data.injection_pressure)), injectionPressureAt: readAt(r.data.injection_pressure) }
			: { tubingPressureAt: readAt(r.data.tubing_pressure), casingPressureAt: readAt(r.data.casing_pressure) }),
		lastConnection: str(good(r.data.last_connection)),
		tickets: tickets(r.data.tickets)
	};
}

/** problem_status at level shut_off: since when (ISO). Any other level, or no date: null. */
function shutOffSince(d: TagData | undefined): string | null {
	const v = good(d);
	if (!v || typeof v !== 'object') return null;
	const p = v as Record<string, unknown>;
	if (p.level !== 'shut_off') return null;
	const at = typeof p.since === 'string' ? parseAmplifiedTime(p.since) : null;
	return at === null ? null : new Date(at).toISOString();
}

/** The latest pumper note. An asset with no note answers one Bad point with a null value. */
function latestNote(d: TagData | undefined): LiveNote | null {
	const v = good(d);
	if (!v || typeof v !== 'object') return null;
	const note = v as Record<string, unknown>;
	const text = str(note.text);
	return text ? { text, at: str(note.created), author: str(note.author) } : null;
}

function toLease(r: AssetResult, todayUtc: string): LiveLease {
	const byDay = new Map<string, { oil: number | null; water: number | null; injected: number | null }>();
	for (const [tag, field] of [
		['daily_oil_production', 'oil'],
		['daily_water_production', 'water'],
		['daily_water_injected', 'injected']
	] as const) {
		for (const p of r.data[tag]?.values ?? []) {
			const day = String(p.timestamp ?? '').slice(0, 10);
			if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day >= todayUtc) continue; // today is still in progress
			const entry = byDay.get(day) ?? { oil: null, water: null, injected: null };
			entry[field] = p.quality === 'Bad' ? null : num(p.value);
			byDay.set(day, entry);
		}
	}
	const id = r.metadata.customer_asset_id ?? '';
	return {
		customerAssetId: id,
		name: r.metadata.asset_name ?? id.replace(/_/g, ' '),
		area: leaseArea(id),
		days: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v }))
	};
}

/**
 * A well's daily series: injected barrels are stamped at the start of their UTC day;
 * measured_daily_runtime is stamped at the END of the day it measures (as in wellHistory).
 * Only complete days are kept.
 */
function wellDays(r: AssetResult | undefined, injector: boolean, todayUtc: string): LiveWellDay[] {
	const tag = r?.data[injector ? INJECTOR_DAILY_TAG : PRODUCER_DAILY_TAG];
	const byDay = new Map<string, number | null>();
	for (const p of tag?.values ?? []) {
		const at = Date.parse(`${String(p.timestamp ?? '').trim().replace(' ', 'T')}Z`);
		if (Number.isNaN(at)) continue;
		const day = new Date(injector ? at : at - DAY_MS).toISOString().slice(0, 10);
		if (day >= todayUtc) continue;
		byDay.set(day, p.quality === 'Bad' ? null : num(p.value));
	}
	return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, value }));
}

// ---------- injector pressures

/**
 * Casing pressure for each injector from its casing-head sensor meter (one request for all
 * sensors). A failure here is a warning; the rest of the sync still goes through.
 */
async function injectorPressures(wells: LiveWell[], meterIds: string[], warnings: string[]) {
	const injectors = wells.filter((w) => isInjectorId(w.customerAssetId, w.name));
	if (!injectors.length) return;
	const sensors = matchCasingSensors(injectors.map((w) => w.customerAssetId), meterIds);
	for (const w of injectors) w.casingSensor = sensors.get(w.customerAssetId) ?? 'none';
	const matched = [...new Set([...sensors.values()].filter((s) => s !== 'none' && s !== 'unconfirmed'))];
	if (!matched.length) return;
	try {
		const results = await getData({ assets: matched.map((id) => ({ type: 'meter' as const, customer_asset_id: id, tags: SENSOR_TAGS })) });
		const byId = new Map(results.map((r) => [r.metadata.customer_asset_id ?? '', r]));
		for (const w of injectors) {
			const r = w.casingSensor ? byId.get(w.casingSensor) : undefined;
			if (!r) continue;
			w.casingPressure = num(good(r.data.static_pressure));
			w.casingPressureAt = readAt(r.data.static_pressure);
			w.casingSensorLastConnection = str(good(r.data.last_connection));
			for (const e of r.errors) warnings.push(`${r.metadata.customer_asset_id}: ${e}`);
		}
	} catch (err) {
		warnings.push(`Casing sensors: ${err instanceof AmplifiedError ? err.message : 'request failed'}`);
	}
}

/** Amplified keeps daily volumes for 1098 days (its widest TIME_SERIES window). */
const HISTORY_DAYS = 1098;

/**
 * Up to three years of water injected per day, per injector (by customer_asset_id) and per lease,
 * to seed the record-day bests (src/lib/server/leaco/records.ts). Daily grain, so ~1,100 points
 * an asset; read once per asset, not every sync. Throws on failure (the caller skips records).
 */
export async function fetchInjectionHistory(injectorIds: string[], now = Date.now()): Promise<{ injectors: Record<string, LiveWellDay[]>; leases: LiveLease[] }> {
	if (!isAmplifiedConfigured()) throw new AmplifiedError('NOT_CONFIGURED', 'AMPLIFIED_API_KEY is not set in this environment.');
	const todayUtc = new Date(now).toISOString().slice(0, 10);
	const start = now - HISTORY_DAYS * DAY_MS + 60_000;
	const assets = await getAssets();
	const [wellResults, leaseResults] = await Promise.all([
		injectorIds.length
			? getData({ assets: injectorIds.map((id) => ({ type: 'well' as const, customer_asset_id: id, tags: [INJECTOR_DAILY_TAG] })), start, end: now })
			: Promise.resolve([]),
		getData({ assets: assets.leases.map((id) => ({ type: 'lease' as const, customer_asset_id: id, tags: ['daily_water_injected'] })), start, end: now })
	]);
	const injectors: Record<string, LiveWellDay[]> = {};
	for (const r of wellResults) injectors[r.metadata.customer_asset_id ?? ''] = wellDays(r, true, todayUtc);
	return { injectors, leases: leaseResults.map((r) => toLease(r, todayUtc)) };
}

/** Further than this from 24 hours ago, the nearest casing reading doesn't count as "a day earlier". */
const DAY_AGO_TOLERANCE_MS = 2 * 3_600_000;

/**
 * Casing pressure about 24 hours ago, for the casing-drop issue rule. Only the MLMU injectors'
 * casing-head sensors (meters) report casing pressure: producers' casing_pressure tag answers
 * Bad with no value (no sensor). One CLOSEST request: the reading nearest that instant.
 * Optional: if it fails, casingPressureDayAgo stays undefined and the rule skips this run.
 */
async function casingDayAgo(wells: LiveWell[], now: number, warnings: string[]) {
	const sensed = wells.filter((w) => w.casingSensor && w.casingSensor !== 'none' && w.casingSensor !== 'unconfirmed');
	if (!sensed.length) return;
	const at = now - DAY_MS;
	try {
		const results = await getData({ assets: [...new Set(sensed.map((w) => w.casingSensor!))].map((id) => ({ type: 'meter' as const, customer_asset_id: id, tags: ['static_pressure'] })), start: at });
		const byId = new Map(results.map((r) => [r.metadata.customer_asset_id ?? '', r]));
		for (const w of sensed) {
			const d = byId.get(w.casingSensor!)?.data.static_pressure;
			const when = d?.timestamp ? Date.parse(`${String(d.timestamp).trim().replace(' ', 'T')}Z`) : NaN;
			w.casingPressureDayAgo = Number.isFinite(when) && Math.abs(when - at) <= DAY_AGO_TOLERANCE_MS ? num(good(d)) : null;
		}
	} catch (err) {
		warnings.push(`Casing pressure a day earlier: ${err instanceof AmplifiedError ? err.message : 'request failed'}`);
	}
}

/**
 * Daily average injection pressure per injector over the last 30 complete UTC days.
 *
 * injection_pressure is minute grain and Amplified has no server-side averaging: a request
 * returns every raw minute (~1,440 points per injector-day; a week for one injector is ~10k
 * points and can take 10+ s). So requests are kept small (PRESSURE_REQUEST_DAYS days ×
 * PRESSURE_GROUP injectors), newest days first, at most PRESSURE_REQUESTS_PER_SYNC per sync.
 * After a restart the 30 days fill in over a few 15-minute syncs; after that each sync reads
 * only the newly closed day. Days already read are carried over from the previous snapshot
 * (memory, plus the local cache in dev). Returns the days fully read.
 */
const PRESSURE_REQUEST_DAYS = 2;
const PRESSURE_GROUP = 10;
const PRESSURE_REQUESTS_PER_SYNC = 6;
const PRESSURE_CONCURRENCY = 3;

async function injectorDailyPressures(wells: LiveWell[], previous: LiveSnapshot | null, todayUtc: string, warnings: string[]): Promise<string[]> {
	const injectors = wells.filter((w) => isInjectorId(w.customerAssetId, w.name));
	const wanted = lastCompleteDays(todayUtc, PRESSURE_DAYS);
	const keep = new Set(wanted);
	for (const w of injectors) w.pressureDaily = mergeDays(previous?.wells[w.key]?.pressureDaily, [], keep);
	const read = new Set(trustedReadDays(previous?.pressureDaysRead, injectors.map((w) => w.pressureDaily)).filter((d) => keep.has(d)));
	if (!injectors.length) return [...read].sort();

	const groups: LiveWell[][] = [];
	for (let i = 0; i < injectors.length; i += PRESSURE_GROUP) groups.push(injectors.slice(i, i + PRESSURE_GROUP));
	const windowsPerSync = Math.max(1, Math.floor(PRESSURE_REQUESTS_PER_SYNC / groups.length));
	const windows = pressureWindows(wanted, read, PRESSURE_REQUEST_DAYS).reverse().slice(0, windowsPerSync);

	const tasks = windows.flatMap((win) => groups.map((group) => ({ win, group })));
	const failed = new Set<string>();
	let next = 0;
	const worker = async () => {
		while (next < tasks.length) {
			const { win, group } = tasks[next++];
			try {
				const results = await getData({
					assets: group.map((w) => ({ type: 'well' as const, customer_asset_id: w.customerAssetId, tags: ['injection_pressure'] })),
					start: win.start,
					end: win.end
				});
				const byId = new Map(results.map((r) => [r.metadata.customer_asset_id ?? '', r]));
				const days = new Set(win.days);
				for (const w of group) {
					const r = byId.get(w.customerAssetId);
					w.pressureDaily = mergeDays(w.pressureDaily, dailyAverages(r?.data.injection_pressure?.values, days), keep);
					for (const e of r?.errors ?? []) warnings.push(`${w.customerAssetId}: ${e}`);
				}
			} catch (err) {
				failed.add(win.days[0]);
				warnings.push(`Injection pressure ${win.days[0]}–${win.days.at(-1)}: ${err instanceof AmplifiedError ? err.message : 'request failed'}`);
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(PRESSURE_CONCURRENCY, tasks.length) }, worker));
	// A window counts as read only when every group's request for it succeeded.
	for (const win of windows) if (!failed.has(win.days[0])) for (const d of win.days) read.add(d);
	return [...read].sort();
}

// ---------- state

let current: LiveSnapshot | null = null;
let lastError: string | null = null;
let running: Promise<LiveState> | null = null;

/** Runs one sync now. Concurrent callers share the same run. */
export function syncAmplified(): Promise<LiveState> {
	running ??= runSync().finally(() => (running = null));
	return running;
}

async function runSync(): Promise<LiveState> {
	if (!isAmplifiedConfigured()) return { status: 'none', reason: 'AMPLIFIED_API_KEY is not set in this environment.' };
	try {
		const { byAmplifiedId, notLinked } = links();
		const assets = await getAssets();
		const warnings: string[] = [];

		const wellResults = await getData({
			assets: assets.wells.map((id) => ({ type: 'well' as const, customer_asset_id: id, tags: isInjectorId(id, null) ? INJECTOR_TAGS : WELL_TAGS }))
		});
		const wells: Record<string, LiveWell> = {};
		for (const r of wellResults) {
			const amplifiedId = r.metadata.amplified_id;
			const w = toWell(r, amplifiedId == null ? undefined : byAmplifiedId.get(amplifiedId));
			wells[w.key] = w;
			for (const e of r.errors) warnings.push(`${w.customerAssetId}: ${e}`);
		}
		// Linked in the reference but no longer listed by Amplified.
		const listed = new Set(wellResults.map((r) => r.metadata.amplified_id));
		for (const [id, ref] of byAmplifiedId) if (!listed.has(id)) notLinked[ref.key] = `Amplified no longer lists asset ${id}.`;

		const now = Date.now();
		const todayUtc = new Date(now).toISOString().slice(0, 10);

		// Day by day: runtime for producers, barrels injected for injectors.
		const kinds = new Map(wellResults.map((r) => [r.metadata.customer_asset_id ?? '', isInjectorId(r.metadata.customer_asset_id ?? '', r.metadata.asset_name)]));
		const dailyResults = await getData({
			assets: [...kinds].map(([id, injector]) => ({ type: 'well' as const, customer_asset_id: id, tags: [injector ? INJECTOR_DAILY_TAG : PRODUCER_DAILY_TAG] })),
			start: now - WELL_DAYS * DAY_MS,
			end: now
		});
		const dailyById = new Map(dailyResults.map((r) => [r.metadata.customer_asset_id ?? '', r]));
		for (const w of Object.values(wells)) {
			const r = dailyById.get(w.customerAssetId);
			w.daily = wellDays(r, kinds.get(w.customerAssetId) ?? false, todayUtc);
			for (const e of r?.errors ?? []) warnings.push(`${w.customerAssetId}: ${e}`);
		}

		await injectorPressures(Object.values(wells), assets.meters, warnings);
		// Carry earlier daily pressures over (from memory, or the local cache when run from the CLI).
		const previous = current ?? (await readLocalCache());
		const pressureDaysRead = await injectorDailyPressures(Object.values(wells), previous, todayUtc, warnings);

		// Latest pumper note per well, for the note-conflict issue rule (src/lib/leaco/issues/conditions.ts).
		// Injection pressure for the injector rules already comes from the well request above (toWell).
		// Optional: if this request fails, latestNote stays undefined and that rule skips this run
		// instead of resolving its issues.
		// The same request reads problem_status: when a shut-off well was shut off, for the
		// long-shutdown rule. If it fails, the previous snapshot's dates are kept so long-shut wells
		// don't come back as one issue each for a run.
		try {
			const latest = await getData({
				assets: [...kinds].map(([id]) => ({ type: 'well' as const, customer_asset_id: id, tags: ['notes', 'problem_status'] }))
			});
			const latestById = new Map(latest.map((r) => [r.metadata.customer_asset_id ?? '', r]));
			for (const w of Object.values(wells)) {
				const r = latestById.get(w.customerAssetId);
				if (r) {
					w.latestNote = latestNote(r.data.notes);
					w.shutOffSince = shutOffSince(r.data.problem_status);
				}
			}
		} catch (err) {
			warnings.push(`Pumper notes: ${err instanceof AmplifiedError ? err.message : 'request failed'}`);
			for (const w of Object.values(wells)) {
				const before = previous?.wells[w.key]?.shutOffSince;
				if (before !== undefined && w.status === 'Shutdown') w.shutOffSince = before;
			}
		}

		await casingDayAgo(Object.values(wells), now, warnings);

		const leaseResults = await getData({
			assets: assets.leases.map((id) => ({ type: 'lease' as const, customer_asset_id: id, tags: LEASE_TAGS })),
			start: now - LEASE_DAYS * DAY_MS,
			end: now
		});
		const leases = leaseResults.map((r) => toLease(r, todayUtc));
		for (const r of leaseResults) for (const e of r.errors) warnings.push(`${r.metadata.customer_asset_id}: ${e}`);

		// Today so far: the partial day the complete-day series above leave out.
		const syncedAt = new Date(now).toISOString();
		const today = todaySoFar(
			todayUtc,
			syncedAt,
			leaseResults.map((r) => dayPoints(r.data.daily_water_injected?.values)),
			[...kinds].filter(([, injector]) => injector).map(([id]) => dayPoints(dailyById.get(id)?.data[INJECTOR_DAILY_TAG]?.values))
		);

		current = { syncedAt, wells, leases, today, notLinked, warnings, pressureDaysRead };
		lastError = null;
		await writeLocalCache(current);
		return { status: 'ok', snapshot: current };
	} catch (err) {
		// Safe to show: AmplifiedError never contains the key or a raw payload.
		lastError = err instanceof AmplifiedError ? err.message : 'The Amplified sync failed.';
		return { status: 'error', reason: lastError, snapshot: current };
	}
}

/** Local dev only: keep a copy where the private data folder already exists. */
async function writeLocalCache(s: LiveSnapshot) {
	if (!existsSync(CACHE_DIR)) return;
	try {
		await writeFile(`${CACHE_FILE}.tmp`, JSON.stringify(s));
		await rename(`${CACHE_FILE}.tmp`, CACHE_FILE);
	} catch {
		/* a cache miss just means one more pull next time */
	}
}

async function readLocalCache(): Promise<LiveSnapshot | null> {
	if (!existsSync(CACHE_FILE)) return null;
	try {
		return JSON.parse(await readFile(CACHE_FILE, 'utf8')) as LiveSnapshot;
	} catch {
		return null;
	}
}

const isStale = (s: LiveSnapshot) => Date.now() - Date.parse(s.syncedAt) > LIVE_STALE_MS;

let schedule: ReturnType<typeof setInterval> | null = null;

/**
 * Keeps the copy fresh on a fixed 15-min clock whether or not anyone has the page open, so
 * the first viewer never waits and the data is at most 15 min old. One timer per server
 * process; it never keeps the process alive on its own. A failed pull keeps the last copy.
 */
export function startAmplifiedSchedule(): void {
	if (schedule || !isAmplifiedConfigured()) return;
	void (async () => {
		current ??= await readLocalCache();
		if (!current || isStale(current)) await syncAmplified();
	})();
	schedule = setInterval(() => void syncAmplified(), LIVE_STALE_MS);
	schedule.unref();
}

/**
 * What the page shows. With nothing in memory yet (first request after a deploy) it waits for
 * one pull; with a stale copy it returns that at once and refreshes in the background.
 */
export async function getLiveState(): Promise<LiveState> {
	current ??= await readLocalCache();
	if (!current) return syncAmplified();
	if (isStale(current)) void syncAmplified();
	return lastError ? { status: 'error', reason: lastError, snapshot: current } : { status: 'ok', snapshot: current };
}

/** The current copy without calling Amplified. */
export async function readLiveSnapshot(): Promise<LiveState> {
	current ??= await readLocalCache();
	if (current) return { status: 'ok', snapshot: current };
	return {
		status: 'none',
		reason: isAmplifiedConfigured() ? 'Not synced from Amplified yet.' : 'AMPLIFIED_API_KEY is not set in this environment.'
	};
}
