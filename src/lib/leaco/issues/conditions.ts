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
	| 'LONG_SHUTDOWN'
	| 'IDLE'
	| 'OFFLINE'
	| 'TICKET'
	| 'STUCK'
	| 'WATER_DROP'
	| 'REPORT_LATE'
	| 'UNDER_CAPACITY'
	| 'NO_VOLUME'
	| 'BAD_GAUGE'
	| 'NOTE_CONFLICT'
	| 'STATUS_MISMATCH'
	| 'CASING_DROP'
	| 'NO_PRESSURE'
	| 'INJECTOR_SWING'
	| 'METER_STUCK'
	| 'RECORD_DAY';

export type Condition = {
	assetKey: string;
	kind: IssueKind;
	assetName: string;
	property: string | null;
	detail: string;
	source: string;
};

export type ConditionRun = { conditions: Condition[]; observed: IssueKind[] };

/** What the server reads besides the snapshot (src/lib/server/leaco/issues.ts). */
export type ConditionExtras = {
	/** Asset key → when the dashboard first saw its current Shutdown status (ISO). Absent: not read. */
	shutdownSince?: Record<string, string>;
	/** Record days found this run (src/lib/leaco/issues/records.ts). null or absent: records not read. */
	records?: Condition[] | null;
};

const HOUR = 3_600_000;

export function findConditions(ops: OpsData | null, live: LiveSnapshot | null, rules: Rules, now: number, extras: ConditionExtras = {}): ConditionRun {
	const out = new Map<string, Condition>();
	const observed = new Set<IssueKind>();
	const add = (c: Condition) => {
		const id = `${c.assetKey}|${c.kind}`;
		if (!out.has(id)) out.set(id, c);
	};
	const assetOf = (key: string): OpsAsset | null => ops?.assets.find((a) => a.key === key) ?? null;
	const where = (a: OpsAsset | null) => (a ? PROPERTIES[a.area].name : null);
	// Wells shut down longer than the rule: one alert for them all, no shut-down or offline issue each.
	const longShut = rules.well_long_shutdown.enabled && live ? longShutdowns(Object.values(live.wells), rules.well_long_shutdown.threshold ?? 30, now) : [];
	const isLongShut = new Set(longShut.map((l) => l.key));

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
			if (isLongShut.has(a.key)) continue;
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
		if (wellsList.some((w) => w.shutOffSince !== undefined)) observed.add('LONG_SHUTDOWN');
		if (wellsList.some((w) => isInjector(w) && w.injectionPressure !== undefined)) observed.add('NO_VOLUME').add('BAD_GAUGE');
		if (wellsList.some((w) => w.latestNote !== undefined)) observed.add('NOTE_CONFLICT');
		if (extras.shutdownSince) observed.add('STATUS_MISMATCH');
		if (wellsList.some((w) => w.casingPressureDayAgo !== undefined)) observed.add('CASING_DROP');
		const injectorDays = wellsList.some((w) => isInjector(w) && w.daily?.length);
		if (injectorDays) observed.add('INJECTOR_SWING').add('METER_STUCK');
		// Pressure without volume needs the daily pressure averages for every day it looks at.
		const pressureRead = new Set(live.pressureDaysRead ?? []);
		const noPressureDays = rules.injector_no_pressure.threshold ?? 2;
		if (injectorDays && completeDaysBefore(now, noPressureDays).every((d) => pressureRead.has(d))) observed.add('NO_PRESSURE');
		const offlineAfter = (rules.device_offline.threshold ?? 24) * HOUR;
		const ticketRule = parsePriority(rules.ticket.option);
		const swingPct = rules.injector_swing.threshold ?? 10;
		const swings: { base: { assetKey: string; assetName: string; property: string | null }; swing: Swing }[] = [];
		let swingEligible = 0;
		for (const w of Object.values(live.wells)) {
			const a = assetOf(w.key);
			const base = { assetKey: w.key, assetName: a?.name ?? w.name, property: where(a) };
			const runtime = w.runtimeYesterday === null ? null : `ran ${Math.round(w.runtimeYesterday)}% yesterday`;
			const longShutHere = isLongShut.has(w.key);
			if (w.status === 'Shutdown' && rules.well_shutdown.enabled && !longShutHere) {
				add({ ...base, kind: 'SHUTDOWN', detail: runtime ?? 'shut down right now', source: 'Amplified' });
			}
			if (w.status === 'Idle' && rules.well_idle.enabled) {
				add({ ...base, kind: 'IDLE', detail: runtime ?? 'idle right now', source: 'Amplified' });
			}
			const seen = parseAmplifiedTime(w.lastConnection);
			if (rules.device_offline.enabled && !longShutHere && w.status !== null && (seen === null || now - seen >= offlineAfter)) {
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
				if (rules.injector_no_pressure.enabled && observed.has('NO_PRESSURE')) {
					const noPressure = volumeWithoutPressure(w, noPressureDays, now);
					if (noPressure) add({ ...base, kind: 'NO_PRESSURE', detail: noPressure, source: 'Amplified' });
				}
				if (rules.injector_swing.enabled) {
					const swing = injectorSwing(w, swingPct, now);
					if (swing?.eligible) swingEligible++;
					if (swing?.direction) swings.push({ base, swing });
				}
				const stuck = rules.injector_meter_stuck.enabled ? meterRepeats(w, rules.injector_meter_stuck.threshold ?? 3, now) : null;
				if (stuck) add({ ...base, kind: 'METER_STUCK', detail: stuck, source: 'Amplified' });
			} else if (rules.well_note_conflict.enabled) {
				const conflict = runsAgainstNote(w);
				if (conflict) add({ ...base, kind: 'NOTE_CONFLICT', detail: conflict, source: 'Amplified pumper note' });
			}
			if (rules.well_status_mismatch.enabled && extras.shutdownSince) {
				const mismatch = activeWhileShutDown(w, extras.shutdownSince[w.key], isInjector(w));
				if (mismatch) add({ ...base, kind: 'STATUS_MISMATCH', detail: mismatch, source: 'Amplified' });
			}
			if (rules.casing_drop.enabled) {
				const drop = casingDrop(w, rules.casing_drop.threshold ?? 10);
				if (drop) add({ ...base, kind: 'CASING_DROP', detail: drop, source: isInjector(w) ? 'Amplified casing-head sensor' : 'Amplified' });
			}
			if (rules.ticket.enabled) {
				for (const t of w.tickets) {
					if (!priorityCounts(t.priority, ticketRule)) continue;
					add({ ...base, kind: 'TICKET', detail: `${t.title}${t.priority ? ` · ${t.priority}` : ''}`, source: 'Amplified ticket' });
					break; // one ticket issue per well; the detail names the first
				}
			}
		}

		if (longShut.length) {
			const days = rules.well_long_shutdown.threshold ?? 30;
			const list = longShut.map((l) => `${assetOf(l.key)?.name ?? l.name} (since ${longDay(l.since)})`).join('; ');
			add({
				assetKey: 'ALL',
				kind: 'LONG_SHUTDOWN',
				assetName: 'Long shut-down wells',
				property: null,
				detail: `${longShut.length} ${longShut.length === 1 ? 'well has' : 'wells have'} been shut down for more than ${days} days: ${list}`,
				source: 'Amplified'
			});
		}

		// When half or more of the injectors that take water drop on the same day, the cause is
		// upstream (the water supply), not each well: one issue instead of one per injector.
		const drops = swings.filter((s) => s.swing.direction === 'drop');
		const supplyDrop = drops.length >= SUPPLY_DROP_MIN_WELLS && drops.length * 2 >= swingEligible;
		if (supplyDrop) {
			add({
				assetKey: 'ALL',
				kind: 'INJECTOR_SWING',
				assetName: 'All injectors',
				property: null,
				detail: `${drops.length} of ${swingEligible} injectors dropped by more than ${swingPct}% on ${shortDay(drops[0].swing.day)}. Likely the water supply rather than the wells`,
				source: 'Amplified'
			});
		}
		for (const s of swings) if (!(supplyDrop && s.swing.direction === 'drop')) add({ ...s.base, kind: 'INJECTOR_SWING', detail: s.swing.text, source: 'Amplified' });
	}

	// Record days are worked out by the server against stored bests; it hands them in.
	if (extras.records) {
		observed.add('RECORD_DAY');
		if (rules.record_day.enabled) for (const c of extras.records) add(c);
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

// ---------- the client's flags to focus on (Dec 2026)

/** Least water a day for "taking water with no pressure" to count. */
export const NO_PRESSURE_MIN_BBL = 50;
/** A daily average injection pressure under this is "no pressure". */
export const NO_PRESSURE_MAX_PSI = 5;
/** Injectors below this volume (both yesterday and the 7 days before) swing by noise. */
export const SWING_MIN_BBL = 100;
/** Fewest days with data in the 7 before yesterday for a swing to be judged. */
export const SWING_MIN_PRIOR_DAYS = 5;
/** Fewest injectors dropping together that count as a water-supply drop. */
export const SUPPLY_DROP_MIN_WELLS = 3;
/** Casing pressure below this is too close to zero for a percentage to mean anything. */
export const CASING_MIN_PSI = 20;
/** And a drop smaller than this is sensor noise. */
export const CASING_MIN_DROP_PSI = 5;
/** Least daily activity that counts as running (runtime %) or taking water (bbl). */
const ACTIVE_MIN = 1;

/** The last `n` complete UTC days before `now`, newest first. */
export function completeDaysBefore(now: number, n: number): string[] {
	const d = new Date(now);
	const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
	return Array.from({ length: n }, (_, i) => new Date(today - (i + 1) * DAY).toISOString().slice(0, 10));
}

const valueOn = (days: LiveWell['daily'] | undefined, day: string) => days?.find((d) => d.day === day)?.value ?? null;

/**
 * "Wells with data but status is shut down." Only whole UTC days that started after the
 * dashboard first saw the Shutdown status count: a well that stopped this morning legitimately
 * ran yesterday.
 */
export function activeWhileShutDown(w: Pick<LiveWell, 'status' | 'daily'>, since: string | undefined, injector: boolean): string | null {
	if (w.status !== 'Shutdown' || !since) return null;
	const from = Date.parse(since);
	if (Number.isNaN(from)) return null;
	const active = (w.daily ?? []).filter((d) => d.value !== null && d.value >= ACTIVE_MIN && Date.parse(`${d.day}T00:00:00Z`) >= from);
	const last = active.at(-1);
	if (!last) return null;
	const what = injector ? `took ${fmtBbl(last.value!)} bbl` : `ran ${Math.round(last.value!)}%`;
	return `shows shut down since ${shortDay(since.slice(0, 10))}, but ${what} on ${shortDay(last.day)}. Either the status or the reading is wrong`;
}

/** "Volume processed but no pressure": every one of the last `minDays` days. */
export function volumeWithoutPressure(w: Pick<LiveWell, 'daily' | 'pressureDaily'>, minDays: number, now: number): string | null {
	const days = completeDaysBefore(now, minDays);
	for (const day of days) {
		const bbl = valueOn(w.daily, day);
		const psi = valueOn(w.pressureDaily, day);
		if (bbl === null || bbl < NO_PRESSURE_MIN_BBL || (psi !== null && psi >= NO_PRESSURE_MAX_PSI)) return null;
	}
	const bbl = valueOn(w.daily, days[0])!;
	const psi = valueOn(w.pressureDaily, days[0]);
	const pressure = psi === null ? 'no injection pressure reading' : `an average of only ${psi.toFixed(1)} psi`;
	const run = minDays === 1 ? '' : ` (${minDays} days in a row)`;
	return `took ${fmt(bbl)} bbl on ${shortDay(days[0])} with ${pressure}${run}. The pressure gauge may be out or disconnected`;
}

export type Swing = { eligible: boolean; direction: 'drop' | 'rise' | null; day: string; text: string };

/**
 * "Injectors drop or rise 10% relative to any day in the last 7": yesterday below the lowest of
 * the 7 days before by more than `pct`, or above the highest by more than `pct`. `eligible`
 * says the injector takes enough water to be judged (for the water-supply grouping).
 */
export function injectorSwing(w: Pick<LiveWell, 'daily'>, pct: number, now: number): Swing | null {
	const [day, ...before] = completeDaysBefore(now, 8);
	const last = valueOn(w.daily, day);
	if (last === null) return null;
	const prior = before.map((d) => ({ day: d, value: valueOn(w.daily, d) })).filter((d): d is { day: string; value: number } => d.value !== null);
	if (prior.length < SWING_MIN_PRIOR_DAYS) return null;
	const low = prior.reduce((m, d) => (d.value < m.value ? d : m));
	const high = prior.reduce((m, d) => (d.value > m.value ? d : m));
	const eligible = high.value >= SWING_MIN_BBL || last >= SWING_MIN_BBL;
	if (!eligible) return { eligible, direction: null, day, text: '' };
	const f = pct / 100;
	if (last < low.value * (1 - f)) {
		const by = Math.round(((low.value - last) / low.value) * 100);
		return { eligible, direction: 'drop', day, text: `took ${fmtBbl(last)} bbl on ${shortDay(day)}, ${by}% below its lowest day of the 7 before (${fmt(low.value)} bbl on ${shortDay(low.day)})` };
	}
	if (last > high.value * (1 + f)) {
		const by = high.value > 0 ? `${Math.round(((last - high.value) / high.value) * 100)}% above` : 'above';
		return { eligible, direction: 'rise', day, text: `took ${fmt(last)} bbl on ${shortDay(day)}, ${by} its highest day of the 7 before (${fmt(high.value)} bbl on ${shortDay(high.day)})` };
	}
	return { eligible, direction: null, day, text: '' };
}

/**
 * A meter that repeats the exact same non-zero volume day after day is likely stuck. Days with
 * no reading break the run. Only while the meter is still reporting (yesterday or the day before).
 */
export function meterRepeats(w: Pick<LiveWell, 'daily'>, minDays: number, now: number): string | null {
	const days = (w.daily ?? []).filter((d): d is { day: string; value: number } => d.value !== null);
	const last = days.at(-1);
	if (!last || last.value <= 0 || !completeDaysBefore(now, 2).includes(last.day)) return null;
	let run = 0;
	for (let i = days.length - 1; i >= 0; i--) {
		const prevDay = i < days.length - 1 ? days[i + 1].day : null;
		if (prevDay && Date.parse(`${prevDay}T00:00:00Z`) - Date.parse(`${days[i].day}T00:00:00Z`) !== DAY) break;
		if (Math.abs(days[i].value - last.value) > 0.005) break;
		run++;
	}
	if (run < minDays) return null;
	return `its meter shows exactly ${last.value.toLocaleString("en-US", { maximumFractionDigits: 2 })} bbl a day for ${run} days in a row (since ${shortDay(days[days.length - run].day)}). The meter may be stuck`;
}

/** "Casing pressure drop by 10%": now against about 24 hours earlier. */
export function casingDrop(w: Pick<LiveWell, 'casingPressure' | 'casingPressureDayAgo'>, pct: number): string | null {
	const now = w.casingPressure;
	const before = w.casingPressureDayAgo;
	if (typeof now !== 'number' || typeof before !== 'number' || before < CASING_MIN_PSI) return null;
	const drop = before - now;
	if (drop < CASING_MIN_DROP_PSI || (drop / before) * 100 <= pct) return null;
	return `casing pressure ${now.toFixed(1)} psi, down ${Math.round((drop / before) * 100)}% from ${before.toFixed(1)} psi a day earlier`;
}

/**
 * Wells shut down for more than `days`, longest first: status Shutdown now, and Amplified's
 * problem_status marked them shut off before the cut-off. Wells without that date aren't counted.
 */
export function longShutdowns(wells: Pick<LiveWell, 'key' | 'name' | 'status' | 'shutOffSince'>[], days: number, now: number): { key: string; name: string; since: string }[] {
	return wells
		.filter((w): w is typeof w & { shutOffSince: string } => w.status === 'Shutdown' && typeof w.shutOffSince === 'string' && now - Date.parse(w.shutOffSince) > days * DAY)
		.map((w) => ({ key: w.key, name: w.name, since: w.shutOffSince }))
		.sort((a, b) => a.since.localeCompare(b.since));
}

const longDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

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
