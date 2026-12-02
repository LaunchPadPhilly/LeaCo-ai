import type { LiveWellDay } from './live';

/**
 * Injector pressures from Amplified. Injectors don't report tubing_pressure/casing_pressure:
 * - injection pressure is the injector's own `injection_pressure` tag (minute grain);
 * - casing pressure comes from a stand-alone casing-head sensor, a *meter* named
 *   `MLM-<n>-CHP`, whose `static_pressure` is the casing pressure of injector `MLM-<n>-INJ`.
 * Pure logic only; the requests are in src/lib/server/leaco/amplifiedSync.ts.
 */

const DAY_MS = 86_400_000;
/** injection_pressure is minute grain: Amplified serves at most 7 days per TIME_SERIES request. */
export const PRESSURE_WINDOW_DAYS = 7;

/**
 * Sensors whose name doesn't match the well they are on, pending confirmation from Amplified.
 * Their reading is NOT used; the well is shown as "casing sensor unconfirmed" instead of
 * "no casing sensor". MLM-294-CHP: there is no well 294 on LeaCo's list; the sensor sits about
 * a metre from injector 204 (and its name is mistyped, "STANDAL9NE"). Once Amplified confirms,
 * rename it there (preferred) or move the pair into CONFIRMED_SENSORS below.
 */
export const UNCONFIRMED_SENSORS: Record<string, string> = { 'MLM-294-CHP': 'MLM-204-INJ' };
/** Confirmed sensor → injector pairs whose names don't match. Empty today. */
export const CONFIRMED_SENSORS: Record<string, string> = {};

/** `MLM-071-INJ` / `MLM-71-CHP` → `MLM-71`; null for anything else. */
export function wellNumberKey(id: string): string | null {
	const m = /^([A-Z]+)-0*(\d+)-(?:INJ|CHP)$/i.exec(id.trim());
	return m ? `${m[1].toUpperCase()}-${Number(m[2])}` : null;
}

export const isCasingSensorId = (id: string) => /-CHP$/i.test(id.trim());

export type CasingSensor = string | 'none' | 'unconfirmed';

/** Each injector's casing sensor: the meter id, 'none', or 'unconfirmed'. */
export function matchCasingSensors(injectorIds: string[], meterIds: string[]): Map<string, CasingSensor> {
	const byNumber = new Map<string, string>();
	const unconfirmedFor = new Set<string>();
	for (const meter of meterIds.filter(isCasingSensorId)) {
		if (UNCONFIRMED_SENSORS[meter]) {
			unconfirmedFor.add(UNCONFIRMED_SENSORS[meter]);
			continue;
		}
		const target = CONFIRMED_SENSORS[meter] ?? meter;
		const key = wellNumberKey(target);
		if (key) byNumber.set(key, meter);
	}
	const out = new Map<string, CasingSensor>();
	for (const id of injectorIds) {
		const key = wellNumberKey(id);
		const meter = key ? byNumber.get(key) : undefined;
		out.set(id, meter ?? (unconfirmedFor.has(id) ? 'unconfirmed' : 'none'));
	}
	return out;
}

type Point = { value?: unknown; timestamp?: string | null; quality?: string };

/** Mean of each UTC day's good numeric points, for the days in `days` only. */
export function dailyAverages(points: Point[] | undefined, days: Set<string>): LiveWellDay[] {
	const sums = new Map<string, { total: number; n: number }>();
	for (const p of points ?? []) {
		if (p.quality === 'Bad' || typeof p.value !== 'number' || !Number.isFinite(p.value)) continue;
		const at = Date.parse(`${String(p.timestamp ?? '').trim().replace(' ', 'T')}Z`);
		if (Number.isNaN(at)) continue;
		const day = new Date(at).toISOString().slice(0, 10);
		if (!days.has(day)) continue;
		const s = sums.get(day) ?? { total: 0, n: 0 };
		s.total += p.value;
		s.n++;
		sums.set(day, s);
	}
	return [...sums.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([day, s]) => ({ day, value: Math.round((s.total / s.n) * 10) / 10 }));
}

/** The `count` complete UTC days before `todayUtc`, oldest first. */
export function lastCompleteDays(todayUtc: string, count: number): string[] {
	const today = Date.parse(`${todayUtc}T00:00:00Z`);
	return Array.from({ length: count }, (_, i) => new Date(today - (count - i) * DAY_MS).toISOString().slice(0, 10));
}

/**
 * The days not read yet, as request windows of at most `maxDays` (≤ 7) consecutive days:
 * `start` is the first day's midnight UTC, `end` 1 ms before the midnight after the last day.
 */
export function pressureWindows(
	wanted: string[],
	read: Iterable<string>,
	maxDays = PRESSURE_WINDOW_DAYS
): { days: string[]; start: number; end: number }[] {
	const done = new Set(read);
	const cap = Math.min(Math.max(1, maxDays), PRESSURE_WINDOW_DAYS);
	const windows: { days: string[]; start: number; end: number }[] = [];
	let run: string[] = [];
	const flush = () => {
		if (!run.length) return;
		const start = Date.parse(`${run[0]}T00:00:00Z`);
		windows.push({ days: run, start, end: start + run.length * DAY_MS - 1 });
		run = [];
	};
	for (const day of [...wanted].sort()) {
		if (done.has(day)) {
			flush();
			continue;
		}
		const prev = run.at(-1);
		if (prev && (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`) !== DAY_MS || run.length === cap)) flush();
		run.push(day);
	}
	flush();
	return windows;
}

/** Merges new daily values into old ones (new wins), keeping only `keep` days, oldest first. */
export function mergeDays(old: LiveWellDay[] | undefined, fresh: LiveWellDay[], keep: Set<string>): LiveWellDay[] {
	const byDay = new Map((old ?? []).filter((d) => keep.has(d.day)).map((d) => [d.day, d.value]));
	for (const d of fresh) byDay.set(d.day, d.value);
	return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, value }));
}

/**
 * What to show instead of a casing reading when there is no sensor to read, so nobody goes
 * looking for a reading that doesn't exist. null means show the reading (or "No data").
 */
export function casingSensorText(w: { casingSensor?: CasingSensor } | null | undefined): string | null {
	if (w?.casingSensor === 'none') return 'No casing sensor';
	if (w?.casingSensor === 'unconfirmed') return 'Sensor not confirmed';
	return null;
}

/**
 * The previously read days still worth trusting: a day counts as read only when at least one
 * injector has a value for it. A day marked read with no value anywhere (a lost or partial
 * snapshot) is read again instead of staying blank for good.
 */
export function trustedReadDays(read: string[] | undefined, injectorDays: (LiveWellDay[] | undefined)[]): string[] {
	const withValue = new Set(injectorDays.flatMap((days) => (days ?? []).filter((d) => d.value !== null).map((d) => d.day)));
	return (read ?? []).filter((d) => withValue.has(d));
}
