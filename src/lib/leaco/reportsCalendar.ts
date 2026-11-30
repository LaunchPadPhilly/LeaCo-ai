import type { DailyReport } from './dailyReport';
import { injectorRowsTaking, reconcile, type ReconcileCheck } from './rules';

/**
 * The Daily reports page (direction A phase 3): which reports arrived, which are missing,
 * and which don't add up. A report arrives the morning after the day it covers, so today's
 * expected report is yesterday's (Central time). Days before the first report on hand are
 * left out rather than called missing. Pure: no server imports.
 */
export type ReportDayState = 'ok' | 'rounding' | 'mismatch' | 'no-total' | 'missing' | 'due';

export type ReportDay = {
	date: string;
	state: ReportDayState;
	water: number | null;
	wellsRunning: [number, number] | null;
	injectorsTaking: [number, number] | null;
	/** Header "taking water" count minus the per-injector rows taking water (PLAN D4). */
	headerRowGap: number | null;
	/** The largest reconciliation gap, for "doesn't add up" and rounding notes. */
	worstCheck: ReconcileCheck | null;
};

/** Central-time calendar date for a moment (CST; a DST hour either way doesn't move the date at the hours this is used). */
export function centralDate(now: number): string {
	return new Date(now - 6 * 3_600_000).toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

export function reportDays(reports: DailyReport[], now: number): ReportDay[] {
	const byDate = new Map(reports.map((r) => [r.date, r]));
	const dates = [...byDate.keys()].sort();
	if (!dates.length) return [];
	const expected = addDays(centralDate(now), -1);
	const out: ReportDay[] = [];
	for (let d = dates[0]; d <= expected; d = addDays(d, 1)) {
		const r = byDate.get(d);
		if (!r) {
			out.push({ date: d, state: d === expected ? 'due' : 'missing', water: null, wellsRunning: null, injectorsTaking: null, headerRowGap: null, worstCheck: null });
			continue;
		}
		const rec = reconcile(r);
		const worstCheck = rec.checks.length ? rec.checks.reduce((a, b) => (Math.abs(b.gap) > Math.abs(a.gap) ? b : a)) : null;
		const state: ReportDayState = rec.status === 'no-data' ? 'no-total' : rec.status === 'exact' ? 'ok' : rec.status;
		out.push({
			date: d,
			state,
			water: r.water,
			wellsRunning: r.wells_running,
			injectorsTaking: r.inj_taking,
			headerRowGap: r.inj_taking ? r.inj_taking[0] - injectorRowsTaking(r) : null,
			worstCheck
		});
	}
	return out;
}
