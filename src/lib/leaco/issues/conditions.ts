import { isInjector } from '../ops/fromAmplified';
import { parseAmplifiedTime, type LiveLeaseDay, type LiveSnapshot, type LiveTank, type LiveWell } from '../ops/live';
import { presetPeriod, shortDay } from '../ops/period';
import { PROPERTIES } from '../ops/properties';
import { attention } from '../ops/summary';
import type { OpsAsset, OpsData } from '../ops/types';
import { OIL_SPIKE_BASELINE, OIL_SPIKE_DAYS, OIL_SPIKE_MIN_BBL, parsePriority, priorityCounts, type Rules } from './rules';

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
	| 'NOTE_CONFLICT'
	| 'OIL_SPIKE'
	| 'TANK_OVERFULL'
	| 'VIOLATION'
	| 'MIT_DUE'
	| 'OVER_PERMIT';

export type Condition = {
	assetKey: string;
	kind: IssueKind;
	assetName: string;
	property: string | null;
	detail: string;
	source: string;
};

/**
 * `dormant`: wells and injectors that haven't run for the dormant rule's days (well_dormant).
 * Their shut-down, idle and not-taking-water issues are not raised, and open ones close as
 * "off on purpose" rather than as fixed. Optional so older callers and tests can leave it out.
 */
export type ConditionRun = { conditions: Condition[]; observed: IssueKind[]; dormant?: { assetKey: string; days: number }[] };

const HOUR = 3_600_000;

export function findConditions(ops: OpsData | null, live: LiveSnapshot | null, rules: Rules, now: number): ConditionRun {
	const out = new Map<string, Condition>();
	const observed = new Set<IssueKind>();
	const dormantDays = rules.well_dormant.threshold ?? 30;
	const dormant = live && rules.well_dormant.enabled ? dormantWells(live, dormantDays, now) : new Set<string>();
	// A dormant well or injector raises no issue of any kind: being off (and its device going quiet,
	// its old tickets and notes) is expected by now, so it leaves the Issues page entirely until it
	// runs again. Dormant keys are well keys only, so lease, tank and fleet issues are unaffected.
	const add = (c: Condition) => {
		if (dormant.has(c.assetKey)) return;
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

	// ---------- lease oil and tanks (Amplified)
	if (live) {
		if (live.leases.some((l) => l.days.length)) observed.add('OIL_SPIKE');
		if (rules.oil_spike.enabled) {
			for (const l of live.leases) {
				const spike = oilSpike(l.days, rules.oil_spike.threshold ?? 3, now);
				if (spike) add({ assetKey: `LEASE:${l.customerAssetId}`, kind: 'OIL_SPIKE', assetName: `${l.name} lease`, property: PROPERTIES[l.area].name, detail: spike, source: 'Amplified lease oil' });
			}
		}
		// Only when this snapshot read the tanks (older snapshots, or a failed request, didn't).
		if (live.tanks) {
			observed.add('TANK_OVERFULL');
			if (rules.tank_overfull.enabled) {
				for (const t of live.tanks) {
					const over = tankOverfull(t, rules.tank_overfull.threshold ?? 100);
					if (over) add({ assetKey: `TANK:${t.customerAssetId}`, kind: 'TANK_OVERFULL', assetName: t.name, property: t.area ? PROPERTIES[t.area].name : null, detail: over, source: 'Amplified tank gauge' });
				}
			}
		}
	}

	return { conditions: [...out.values()], observed: [...observed], dormant: [...dormant].map((assetKey) => ({ assetKey, days: dormantDays })) };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utcMidnight = (now: number) => {
	const d = new Date(now);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

/**
 * Wells and injectors that haven't run for `days` complete UTC days: no runtime above zero
 * (producers, and not running now or yesterday) or no water taken (injectors) on any day of
 * the window. A window with no reading at all counts as not running only when the device has
 * not checked in since before the window started: a well shut in for months often has a silent
 * device too, and Amplified then sends nothing rather than 0 (EU-013, silent since Nov 7). A
 * device that checked in recently but sent no daily readings (a failed or partial reply) is not
 * dormant, so one bad sync never retires a well's issues. Only when the snapshot's daily series
 * reach back to the window's first day, so a short history never makes a well look dormant, and
 * only for wells whose snapshot carries a daily series at all (the sync leaves it out when the
 * well's reply failed). One exception: an
 * injector with no volume reading at all but real injection pressure (NO_VOLUME_MIN_PSI) may be
 * taking water its meter doesn't record (Greg, East Eumont #25 and #28), so it is not dormant
 * and its no-volume issue stays. A reading of 0 bbl does count as off.
 */
export function dormantWells(live: Pick<LiveSnapshot, 'wells'>, days: number, now: number): Set<string> {
	const today = utcMidnight(now);
	const start = isoDay(today - days * DAY);
	const end = isoDay(today);
	const wells = Object.values(live.wells);
	const out = new Set<string>();
	if (!wells.some((w) => (w.daily ?? []).some((d) => d.day <= start))) return out;
	for (const w of wells) {
		if (!w.daily) continue;
		const window = w.daily.filter((d) => d.day >= start && d.day < end);
		if (window.some((d) => (d.value ?? 0) > 0)) continue;
		const readings = window.some((d) => d.value !== null);
		const seen = parseAmplifiedTime(w.lastConnection);
		// No readings: off only if the device itself has been silent since before the window.
		if (!readings && (seen === null || seen >= Date.parse(`${start}T00:00:00Z`))) continue;
		if (isInjector(w) && !window.some((d) => d.value !== null) && (w.injectionPressure ?? 0) >= NO_VOLUME_MIN_PSI) continue;
		if (!isInjector(w) && (w.status === 'Running' || (w.runtimeYesterday ?? 0) > 0)) continue;
		out.add(w.key);
	}
	return out;
}

const median = (xs: number[]) => {
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * A lease's oil on one of the last OIL_SPIKE_DAYS complete days far above its usual day (the
 * median of the OIL_SPIKE_BASELINE days with data before it; at least 7 needed). The biggest
 * jump is named. Rhodes, Dec 2026: 688 bbl on a lease that makes 10–15 bbl a day, while its oil
 * tank read 199% full: a gauge problem, not oil.
 */
export function oilSpike(days: LiveLeaseDay[], times: number, now: number): string | null {
	const oil = days.filter((d): d is LiveLeaseDay & { oil: number } => d.oil !== null);
	const from = isoDay(utcMidnight(now) - OIL_SPIKE_DAYS * DAY);
	let worst: { day: string; oil: number; usual: number; ratio: number } | null = null;
	oil.forEach((d, i) => {
		if (d.day < from) return;
		const before = oil.slice(Math.max(0, i - OIL_SPIKE_BASELINE), i).map((b) => b.oil);
		if (before.length < 7) return;
		const usual = median(before);
		if (d.oil <= usual * times || d.oil - usual < OIL_SPIKE_MIN_BBL) return;
		const ratio = usual > 0 ? d.oil / usual : Infinity;
		if (!worst || ratio > worst.ratio) worst = { day: d.day, oil: d.oil, usual, ratio };
	});
	if (!worst) return null;
	const w: { day: string; oil: number; usual: number; ratio: number } = worst;
	const how = Number.isFinite(w.ratio) ? `${w.ratio >= 10 ? fmt(w.ratio) : w.ratio.toFixed(1)}× its usual ${fmtBbl(w.usual)} bbl/day` : 'against a usual day of 0 bbl';
	return `${fmtBbl(w.oil)} bbl of oil on ${shortDay(w.day)}, ${how} (median of the ${OIL_SPIKE_BASELINE} days before). Usually a tank gauge or ticket entry rather than real oil; check the tank before trusting the day`;
}

/** A tank reading above `pct`% of its capacity. Above 100% can't be real: a gauge or setup error. */
export function tankOverfull(t: Pick<LiveTank, 'volume' | 'capacity' | 'levelFt' | 'highLevelFt'>, pct: number): string | null {
	if (t.volume === null || t.capacity === null || t.capacity <= 0) return null;
	const full = (t.volume / t.capacity) * 100;
	if (full <= pct) return null;
	const level = t.levelFt !== null ? `; level ${t.levelFt.toFixed(1)} ft${t.highLevelFt !== null ? ` (high level ${t.highLevelFt.toFixed(1)} ft)` : ''}` : '';
	const why = full > 100 ? '. More than the tank holds, so most likely a bad gauge or a wrong tank setup in Amplified; the lease’s oil figures are suspect until it is fixed' : '. Due for a haul';
	return `reads ${fmt(t.volume)} bbl in a ${fmt(t.capacity)} bbl tank (${Math.round(full)}% full)${level}${why}`;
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

/** Does a pumper note say to keep the well off (and not that it is back on)? */
export function saysShutIn(text: string): boolean {
	return SHUT_IN.test(text) && !BACK_ON.test(text);
}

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
	if (!note || !saysShutIn(note.text)) return null;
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
