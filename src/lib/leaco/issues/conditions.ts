import { isInjector } from '../ops/fromAmplified';
import { parseAmplifiedTime, type LiveSnapshot, type LiveWell } from '../ops/live';
import { presetPeriod, shortDay } from '../ops/period';
import { PROPERTIES } from '../ops/properties';
import { attention } from '../ops/summary';
import type { OpsAsset, OpsData } from '../ops/types';
import { parsePriority, priorityCounts, type Rules } from './rules';

/**
 * What is wrong right now, one condition per asset and kind (direction A phase 2). The server
 * turns these into LeacoIssue rows (src/lib/server/leaco/issues.ts). Pure: no server imports.
 *
 * `observed` lists the kinds this run actually had data for. An issue of a kind that wasn't
 * observed (e.g. Amplified was unreachable) is left alone, never resolved by mistake.
 */
export type IssueKind =
	| 'SHUTDOWN'
	| 'IDLE'
	| 'OFFLINE'
	| 'TICKET'
	| 'STUCK'
	| 'WATER_DROP'
	| 'REPORT_LATE'
	| 'UNDER_CAPACITY'
	| 'NO_VOLUME'
	| 'BAD_GAUGE'
	| 'NOTE_CONFLICT';

export type Condition = {
	assetKey: string;
	kind: IssueKind;
	assetName: string;
	property: string | null;
	detail: string;
	source: string;
};

export type ConditionRun = { conditions: Condition[]; observed: IssueKind[] };

const HOUR = 3_600_000;

export function findConditions(ops: OpsData | null, live: LiveSnapshot | null, rules: Rules, now: number): ConditionRun {
	const out = new Map<string, Condition>();
	const observed = new Set<IssueKind>();
	const add = (c: Condition) => {
		const id = `${c.assetKey}|${c.kind}`;
		if (!out.has(id)) out.set(id, c);
	};
	const assetOf = (key: string): OpsAsset | null => ops?.assets.find((a) => a.key === key) ?? null;
	const where = (a: OpsAsset | null) => (a ? PROPERTIES[a.area].name : null);

	// ---------- from the daily-report view (and Amplified's current status in Amplified mode)
	if (ops && ops.dates.length) {
		const period = presetPeriod('day', ops.dates.length);
		const label = (i: number) => shortDay(ops.dates[i]);
		const reportDay = `Daily report ${label(period.e)}`;
		observed.add('SHUTDOWN');
		const fromReports = ops.mode === 'reports';
		const hasInjectorReports = ops.assets.some((a) => a.kind === 'injector' && a.days.length);
		if (hasInjectorReports) observed.add('STUCK');

		for (const item of attention(ops, period, null, label)) {
			if (item.severity !== 'high') continue;
			const a = item.asset;
			if (a.kind === 'injector') {
				if (!rules.injector_stuck.enabled) continue;
				add({ assetKey: a.key, kind: 'STUCK', assetName: a.name, property: where(a), detail: item.text, source: reportDay });
			} else if (rules.well_shutdown.enabled) {
				add({ assetKey: a.key, kind: 'SHUTDOWN', assetName: a.name, property: where(a), detail: item.text, source: fromReports ? reportDay : 'Amplified' });
			}
		}

		// Total water injected against the 7 days with data before it.
		const reported = ops.totals.map((t, i) => ({ i, water: t.water })).filter((r): r is { i: number; water: number } => r.water !== null);
		if (reported.length >= 8) {
			observed.add('WATER_DROP');
			const last = reported.at(-1)!;
			const prior = reported.slice(-8, -1);
			const avg = prior.reduce((s, r) => s + r.water, 0) / prior.length;
			const drop = avg > 0 ? ((avg - last.water) / avg) * 100 : 0;
			if (rules.water_drop.enabled && drop > (rules.water_drop.threshold ?? 20)) {
				add({
					assetKey: 'ALL',
					kind: 'WATER_DROP',
					assetName: 'All injectors',
					property: null,
					detail: `${Math.round(last.water).toLocaleString('en-US')} bbl on ${label(last.i)}, ${Math.round(drop)}% below the 7-${fromReports ? 'report' : 'day'} average of ${Math.round(avg).toLocaleString('en-US')} bbl`,
					source: fromReports ? `Daily report ${label(last.i)}` : 'Amplified'
				});
			}
		}

		// Daily report not in by the rule's hour (Central time) for the day before. Only the report
		// view has daily reports. In Amplified mode the figures come from the API, so it is observed
		// but never raised there, which resolves any report-late issue left open from before.
		if (!fromReports) observed.add('REPORT_LATE');
		else if (reported.length) {
			observed.add('REPORT_LATE');
			const lastDay = ops.dates[reported.at(-1)!.i];
			const central = new Date(now - 6 * HOUR); // CST; a DST hour either way doesn't change the answer
			const yesterday = new Date(Date.UTC(central.getUTCFullYear(), central.getUTCMonth(), central.getUTCDate() - 1)).toISOString().slice(0, 10);
			const dueHour = rules.report_late.threshold ?? 9;
			if (rules.report_late.enabled && lastDay < yesterday && central.getUTCHours() >= dueHour) {
				add({
					assetKey: 'REPORTS',
					kind: 'REPORT_LATE',
					assetName: 'Daily report',
					property: null,
					detail: `No report for ${shortDay(yesterday)} yet; the latest is ${shortDay(lastDay)}`,
					source: 'Daily reports'
				});
			}
		}
	}

	// ---------- from Amplified's live snapshot
	if (live) {
		for (const k of ['SHUTDOWN', 'IDLE', 'OFFLINE', 'TICKET', 'UNDER_CAPACITY'] as const) observed.add(k);
		// Only when this snapshot read pressure and notes (older snapshots, or a failed request, didn't).
		const wellsList = Object.values(live.wells);
		if (wellsList.some((w) => isInjector(w) && w.injectionPressure !== undefined)) observed.add('NO_VOLUME').add('BAD_GAUGE');
		if (wellsList.some((w) => w.latestNote !== undefined)) observed.add('NOTE_CONFLICT');
		const offlineAfter = (rules.device_offline.threshold ?? 24) * HOUR;
		const ticketRule = parsePriority(rules.ticket.option);
		for (const w of Object.values(live.wells)) {
			const a = assetOf(w.key);
			const base = { assetKey: w.key, assetName: a?.name ?? w.name, property: where(a) };
			const runtime = w.runtimeYesterday === null ? null : `ran ${Math.round(w.runtimeYesterday)}% yesterday`;
			if (w.status === 'Shutdown' && rules.well_shutdown.enabled) {
				add({ ...base, kind: 'SHUTDOWN', detail: runtime ?? 'shut down right now', source: 'Amplified' });
			}
			if (w.status === 'Idle' && rules.well_idle.enabled) {
				add({ ...base, kind: 'IDLE', detail: runtime ?? 'idle right now', source: 'Amplified' });
			}
			const seen = parseAmplifiedTime(w.lastConnection);
			if (rules.device_offline.enabled && w.status !== null && (seen === null || now - seen >= offlineAfter)) {
				add({ ...base, kind: 'OFFLINE', detail: w.lastConnection ? `no check-in since ${w.lastConnection.slice(0, 16)} UTC; status may be out of date` : 'device has never checked in', source: 'Amplified' });
			}
			if (isInjector(w)) {
				const under = rules.injector_under_capacity.enabled ? underCapacity(w, rules.injector_under_capacity.threshold ?? 5) : null;
				if (under) add({ ...base, kind: 'UNDER_CAPACITY', detail: under, source: 'Amplified' });
				const noVolume = rules.injector_no_volume.enabled ? pressureWithoutVolume(w, rules.injector_no_volume.threshold ?? 3, now) : null;
				if (noVolume) add({ ...base, kind: 'NO_VOLUME', detail: noVolume, source: 'Amplified' });
				const limit = rules.injector_bad_gauge.threshold ?? 3000;
				if (rules.injector_bad_gauge.enabled && typeof w.injectionPressure === 'number' && w.injectionPressure > limit) {
					add({ ...base, kind: 'BAD_GAUGE', detail: `reads ${fmt(w.injectionPressure)} psi, above the ${fmt(limit)} psi limit; most likely a bad pressure gauge`, source: 'Amplified' });
				}
			} else if (rules.well_note_conflict.enabled) {
				const conflict = runsAgainstNote(w);
				if (conflict) add({ ...base, kind: 'NOTE_CONFLICT', detail: conflict, source: 'Amplified pumper note' });
			}
			if (rules.ticket.enabled) {
				for (const t of w.tickets) {
					if (!priorityCounts(t.priority, ticketRule)) continue;
					add({ ...base, kind: 'TICKET', detail: `${t.title}${t.priority ? ` · ${t.priority}` : ''}`, source: 'Amplified ticket' });
					break; // one ticket issue per well; the detail names the first
				}
			}
		}
	}

	return { conditions: [...out.values()], observed: [...observed] };
}

const DAY = 24 * HOUR;
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const fmtBbl = (n: number) => (n < 10 && n > 0 ? n.toFixed(1) : fmt(n));

/** An injector needs to have taken this much on its best day before "far below its best" means lost capacity. */
export const UNDER_CAPACITY_MIN_BEST = 500;
/** "Far below" is under this share of the best day. */
export const UNDER_CAPACITY_SHARE = 0.1;
/** Below this, an injection pressure reading is noise, not a sign of water moving. */
export const NO_VOLUME_MIN_PSI = 100;

/**
 * Greg: "#244 took almost nothing (1.2 bbl at 808 psi). Thirty-first report in a row under 140
 * bbl/day (it took 1,844 bbl on Oct 22)." Days with no reading neither extend nor break the run.
 */
export function underCapacity(w: Pick<LiveWell, 'daily'>, minDays: number): string | null {
	const days = (w.daily ?? []).filter((d): d is { day: string; value: number } => d.value !== null);
	if (!days.length) return null;
	const best = days.reduce((b, d) => (d.value > b.value ? d : b));
	if (best.value < UNDER_CAPACITY_MIN_BEST) return null;
	const floor = best.value * UNDER_CAPACITY_SHARE;
	let run = 0;
	for (let i = days.length - 1; i >= 0 && days[i].value < floor; i--) run++;
	if (run < minDays) return null;
	const last = days.at(-1)!;
	return `${run} days in a row under ${fmt(floor)} bbl/day (10% of its best, ${fmt(best.value)} bbl on ${shortDay(best.day)}); took ${fmtBbl(last.value)} bbl on ${shortDay(last.day)}`;
}

/**
 * Greg: "#25 and #28 showing pressure but no volume… Either those two injectors are taking water
 * their meters don't record, or the tank was also hauled." Pressure now, and no volume reading on
 * any of the last `minDays` complete days. A zero reading is a reading (not taking water), not this.
 */
export function pressureWithoutVolume(w: Pick<LiveWell, 'daily' | 'injectionPressure'>, minDays: number, now: number): string | null {
	if (typeof w.injectionPressure !== 'number' || w.injectionPressure < NO_VOLUME_MIN_PSI) return null;
	const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
	const recent = new Set(Array.from({ length: minDays }, (_, i) => new Date(today - (i + 1) * DAY).toISOString().slice(0, 10)));
	if ((w.daily ?? []).some((d) => recent.has(d.day) && d.value !== null)) return null;
	const lastReading = (w.daily ?? []).filter((d) => d.value !== null).at(-1);
	const since = lastReading ? `; last reading ${fmtBbl(lastReading.value!)} bbl on ${shortDay(lastReading.day)}` : '; no volume reading this month';
	return `${fmt(w.injectionPressure)} psi but no volume reading for ${minDays}+ days${since}. It may be taking water its meter doesn't record`;
}

// Pumpers write it several ways: "Shut in due to…", "Shut well off", "shut unit off", "Well shut down".
const SHUT_IN = /\b(shut[\s-]?in|shut\s+down|shut\s+(?:\w+\s+)?off|do\s+not\s+(run|start|turn\s+on)|don'?t\s+(run|start|turn\s+on)|keep\s+(it\s+)?off|lock(ed)?\s*out)\b/i;
const BACK_ON = /\b(back\s+(on|online|up)|turned\s+(back\s+)?on|restart(ed)?|returned\s+to\s+production|ok\s+to\s+run)\b/i;

/**
 * Greg: "#24 is still running (38% yesterday) under a 'shut in due to leaking surface casing'
 * note… worth confirming the note is out of date." Only the latest note counts, so a later
 * "back on" note clears it.
 */
export function runsAgainstNote(w: Pick<LiveWell, 'latestNote' | 'runtimeYesterday' | 'status'>): string | null {
	const note = w.latestNote;
	if (!note || !SHUT_IN.test(note.text) || BACK_ON.test(note.text)) return null;
	const ran = w.runtimeYesterday !== null && w.runtimeYesterday > 0;
	if (!ran && w.status !== 'Running') return null;
	const how = ran ? `ran ${Math.round(w.runtimeYesterday!)}% yesterday` : 'running right now';
	const text = note.text.length > 120 ? `${note.text.slice(0, 118).trimEnd()}…` : note.text;
	const when = note.at ? ` (${shortDay(note.at.slice(0, 10))})` : '';
	return `${how} under the pumper note “${text}”${when}`;
}

/** Hours a condition must last before its issue shows (rules with a duration). */
export function minHours(kind: IssueKind, rules: Rules): number {
	if (kind === 'SHUTDOWN') return rules.well_shutdown.threshold ?? 0;
	if (kind === 'IDLE') return rules.well_idle.threshold ?? 24;
	return 0;
}

/** Shown once it has lasted as long as its rule asks. */
export function isVisible(issue: { kind: IssueKind; firstSeenAt: Date | string }, rules: Rules, now: number): boolean {
	return now - new Date(issue.firstSeenAt).getTime() >= minHours(issue.kind, rules) * HOUR;
}
