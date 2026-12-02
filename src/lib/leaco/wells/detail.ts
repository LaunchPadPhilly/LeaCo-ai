import type { RecordedStatus, StatusEvent } from './history';

/**
 * Pieces of the well page (direction A, "Well detail" artboard) that are pure arithmetic over
 * the data the page already has. No server imports; nothing is estimated.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "25 min", "9 h", "3 days": the rough length people read at a glance. */
export function durationText(ms: number): string {
	if (ms < HOUR) return `${Math.max(1, Math.round(ms / MIN))} min`;
	if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} h`;
	return `${Math.round(ms / DAY)} days`;
}

export type RunEvent = {
	at: string;
	status: RecordedStatus;
	/** How long it lasted, or null while it is still in effect. */
	lastedMs: number | null;
};

/**
 * Recorded status changes, newest first, each with how long it lasted. Repeats of the same
 * status (there shouldn't be any; the recorder writes only changes) are folded together.
 */
export function runEvents(events: StatusEvent[]): RunEvent[] {
	const sorted = events
		.map((e) => ({ status: e.status, t: new Date(e.observedAt).getTime() }))
		.sort((a, b) => a.t - b.t)
		.filter((e, i, all) => i === 0 || all[i - 1].status !== e.status);
	return sorted
		.map((e, i) => ({ at: new Date(e.t).toISOString(), status: e.status, lastedMs: i + 1 < sorted.length ? sorted[i + 1].t - e.t : null }))
		.reverse();
}

/** When the current status began, if it was recorded changing to it. */
export function currentSince(events: StatusEvent[], status: RecordedStatus): string | null {
	const newest = runEvents(events)[0];
	return newest && newest.status === status ? newest.at : null;
}

/** Times the well was recorded changing to Shutdown at or after `since`. */
export function shutdownsSince(events: StatusEvent[], since: number): string[] {
	return runEvents(events)
		.filter((e) => e.status === 'Shutdown' && Date.parse(e.at) >= since)
		.map((e) => e.at);
}

const mean = (vals: (number | null)[]): number | null => {
	const v = vals.filter((x): x is number => x !== null);
	return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Average of the last `n` values with a reading, and of the `n` before them (by position). */
export function lastVsBefore(values: (number | null)[], n = 7): { last: number | null; before: number | null } {
	return { last: mean(values.slice(-n)), before: values.length > n ? mean(values.slice(-2 * n, -n)) : null };
}

/** Runtime bar color band: 80% or more, 30–80%, under 30% (the artboard's legend). */
export function runtimeBand(v: number): 'good' | 'warn' | 'danger' {
	return v >= 80 ? 'good' : v >= 30 ? 'warn' : 'danger';
}

/** Neighbours in a sorted list: the one before and the one after `key`, if any. */
export function neighbours<T extends { key: string }>(sorted: T[], key: string): { prev: T | null; next: T | null } {
	const i = sorted.findIndex((r) => r.key === key);
	if (i < 0) return { prev: null, next: null };
	return { prev: sorted[i - 1] ?? null, next: sorted[i + 1] ?? null };
}

/**
 * Fit points (lon/lat) into a width × height box with padding, keeping the shape (longitude
 * scaled by cos(latitude)). Points without a location are left out.
 */
export function fitPoints<T extends { lon: number | null; lat: number | null }>(points: T[], width: number, height: number, pad = 18): (T & { x: number; y: number })[] {
	const located = points.filter((p): p is T & { lon: number; lat: number } => p.lon !== null && p.lat !== null);
	if (!located.length) return [];
	const k = Math.cos((located.reduce((s, p) => s + p.lat, 0) / located.length) * (Math.PI / 180));
	const xs = located.map((p) => p.lon * k);
	const ys = located.map((p) => p.lat);
	const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
	const span = Math.max(x1 - x0, y1 - y0, 1e-6);
	const scale = Math.min((width - 2 * pad) / Math.max(x1 - x0, span * 0.05), (height - 2 * pad) / Math.max(y1 - y0, span * 0.05));
	const cx = (x0 + x1) / 2;
	const cy = (y0 + y1) / 2;
	return located.map((p) => ({ ...p, x: width / 2 + (p.lon * k - cx) * scale, y: height / 2 - (p.lat - cy) * scale }));
}
