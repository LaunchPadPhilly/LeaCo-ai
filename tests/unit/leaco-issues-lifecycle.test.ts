import { describe, expect, it } from 'vitest';
import { findConditions, type IssueKind } from '../../src/lib/leaco/issues/conditions';
import { planReconcile, type StoredIssue } from '../../src/lib/leaco/issues/reconcile';
import { defaultRules, type RuleKey, type Rules } from '../../src/lib/leaco/issues/rules';
import { opsFromAmplified } from '../../src/lib/leaco/ops/fromAmplified';
import type { LiveLeaseDay, LiveSnapshot, LiveTank, LiveWell } from '../../src/lib/leaco/ops/live';

/**
 * Every rule, end to end in Amplified mode (as UAT and production run): the data raises the
 * issue, it stays while the problem lasts, and it leaves the Issues page (RESOLVED) when the
 * rule is switched off or the problem clears, whatever its status (open, contractor sent,
 * archived). A rule that could open issues it can never close would leave them on the page for
 * good; this is the guard against that.
 */

const NOW = Date.parse('2026-11-25T15:00:00Z');
const DAY = 86_400_000;
/** The n complete UTC days before NOW, oldest first (ends Nov 24). */
const lastDays = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse('2026-11-25T00:00:00Z') - (n - i) * DAY).toISOString().slice(0, 10));
const series = (values: (number | null)[]) => lastDays(values.length).map((day, i) => ({ day, value: values[i] }));
const leaseDays = (oil: number[], injected: number[]): LiveLeaseDay[] => lastDays(oil.length).map((day, i) => ({ day, oil: oil[i], water: 90, injected: injected[i] }));

const producer = (over: Partial<LiveWell> = {}): LiveWell => ({
	key: 'EEU-21',
	customerAssetId: 'EU-021-PRD',
	amplifiedId: 1,
	name: 'East Eumont Unit 21',
	leaseName: 'East Eumont Unit',
	link: 'confirmed',
	linkNote: null,
	status: 'Running',
	runtimeYesterday: 40,
	tubingPressure: null,
	casingPressure: null,
	lastConnection: '2026-11-25 14:00:00',
	tickets: [],
	latestNote: null,
	...over
});
const injector = (over: Partial<LiveWell> = {}): LiveWell =>
	producer({ key: 'MLMU-244', customerAssetId: 'MLM-244-INJ', name: 'MLMU 244', leaseName: 'Myers Langlie Mattix Unit', status: null, runtimeYesterday: null, injectionPressure: 850, daily: series(Array(30).fill(1500)), ...over });
const tank = (over: Partial<LiveTank> = {}): LiveTank => ({
	customerAssetId: 'RYU-001-OT',
	name: 'Rhodes Yates Unit Oil Tank',
	leaseName: 'East Eumont Unit',
	area: 'eeu',
	volume: 300,
	capacity: 537.7,
	levelFt: 9,
	highLevelFt: 12,
	lastConnection: '2026-11-25 14:00:00',
	...over
});
const steadyLease = leaseDays(Array(20).fill(12), Array(20).fill(1000));
const snap = (over: { wells?: LiveWell[]; days?: LiveLeaseDay[]; tanks?: LiveTank[] } = {}): LiveSnapshot => ({
	syncedAt: '2026-11-25T14:50:00Z',
	wells: Object.fromEntries((over.wells ?? [producer(), injector()]).map((w) => [w.key, w])),
	leases: [{ customerAssetId: 'East_Eumont_Unit', name: 'East Eumont Unit', area: 'eeu', days: over.days ?? steadyLease }],
	tanks: over.tanks ?? [tank()],
	notLinked: {},
	warnings: []
});
const run = (s: LiveSnapshot, rules: Rules = defaultRules()) => findConditions(opsFromAmplified(s), s, rules, NOW);

type Case = { kind: IssueKind; rule: RuleKey; key: string; problem: LiveSnapshot; cleared: LiveSnapshot };
const note = { text: 'Shut in due to leaking surface casing', at: '2026-11-03T12:00:00Z', author: 'pumper' };
const cases: Case[] = [
	{ kind: 'SHUTDOWN', rule: 'well_shutdown', key: 'EEU-21', problem: snap({ wells: [producer({ status: 'Shutdown', runtimeYesterday: 20 }), injector()] }), cleared: snap() },
	{ kind: 'IDLE', rule: 'well_idle', key: 'EEU-21', problem: snap({ wells: [producer({ status: 'Idle' }), injector()] }), cleared: snap() },
	{ kind: 'OFFLINE', rule: 'device_offline', key: 'EEU-21', problem: snap({ wells: [producer({ lastConnection: '2026-11-23 10:00:00' }), injector()] }), cleared: snap() },
	{ kind: 'TICKET', rule: 'ticket', key: 'EEU-21', problem: snap({ wells: [producer({ tickets: [{ id: 1, title: 'Pump down', type: null, priority: 'P1', status: 'Open', created: null, assetName: null }] }), injector()] }), cleared: snap() },
	{ kind: 'NOTE_CONFLICT', rule: 'well_note_conflict', key: 'EEU-21', problem: snap({ wells: [producer({ runtimeYesterday: 38, latestNote: note }), injector()] }), cleared: snap() },
	{ kind: 'UNDER_CAPACITY', rule: 'injector_under_capacity', key: 'MLMU-244', problem: snap({ wells: [producer(), injector({ daily: series([...Array(5).fill(1500), 1844, ...Array(23).fill(0.5), 1.2]), injectionPressure: 808 })] }), cleared: snap() },
	{ kind: 'NO_VOLUME', rule: 'injector_no_volume', key: 'MLMU-244', problem: snap({ wells: [producer(), injector({ daily: series(Array(30).fill(null)), injectionPressure: 482 })] }), cleared: snap() },
	{ kind: 'BAD_GAUGE', rule: 'injector_bad_gauge', key: 'MLMU-244', problem: snap({ wells: [producer(), injector({ injectionPressure: 4461 })] }), cleared: snap() },
	{ kind: 'OIL_SPIKE', rule: 'oil_spike', key: 'LEASE:East_Eumont_Unit', problem: snap({ days: leaseDays([...Array(19).fill(12), 688], Array(20).fill(1000)) }), cleared: snap() },
	{ kind: 'TANK_OVERFULL', rule: 'tank_overfull', key: 'TANK:RYU-001-OT', problem: snap({ tanks: [tank({ volume: 1072.5, levelFt: 31.9 })] }), cleared: snap() },
	{ kind: 'WATER_DROP', rule: 'water_drop', key: 'ALL', problem: snap({ days: leaseDays(Array(20).fill(12), [...Array(19).fill(1000), 500]) }), cleared: snap() }
];

const stored = (c: Case, status: StoredIssue['status']): StoredIssue => ({ id: `${c.kind}-${status}`, assetKey: c.key, kind: c.kind, status, firstSeenAt: new Date(NOW - 2 * DAY), returnOn: null });
const statuses: StoredIssue['status'][] = ['OPEN', 'CONTRACTOR_SENT', 'ARCHIVED'];

describe('every rule opens and closes its own issues', () => {
	it('covers every issue kind that Amplified mode raises', () => {
		// STUCK and REPORT_LATE only come from the daily reports (report mode); see below.
		const all: IssueKind[] = ['SHUTDOWN', 'IDLE', 'OFFLINE', 'TICKET', 'STUCK', 'WATER_DROP', 'REPORT_LATE', 'UNDER_CAPACITY', 'NO_VOLUME', 'BAD_GAUGE', 'NOTE_CONFLICT', 'OIL_SPIKE', 'TANK_OVERFULL'];
		expect(all.filter((k) => !cases.some((c) => c.kind === k))).toEqual(['STUCK', 'REPORT_LATE']);
	});
	it('the healthy baseline raises nothing', () => {
		expect(run(snap()).conditions).toEqual([]);
	});
	for (const c of cases) {
		describe(c.kind, () => {
			it('is raised by its rule, and only by it', () => {
				const raised = run(c.problem).conditions;
				expect(raised.map((x) => `${x.assetKey}|${x.kind}`)).toEqual([`${c.key}|${c.kind}`]);
			});
			it('stays while the problem lasts', () => {
				for (const status of statuses) {
					const plan = planReconcile([stored(c, status)], run(c.problem), defaultRules(), NOW);
					expect(plan.resolve).toEqual([]);
					expect(plan.update.map((u) => u.id)).toEqual([`${c.kind}-${status}`]);
				}
			});
			it('leaves the page when the problem clears, whatever its status', () => {
				for (const status of statuses) {
					expect(planReconcile([stored(c, status)], run(c.cleared), defaultRules(), NOW).resolve).toEqual([`${c.kind}-${status}`]);
				}
			});
			it('leaves the page when its rule is switched off', () => {
				const rules = defaultRules();
				rules[c.rule].enabled = false;
				const r = run(c.problem, rules);
				expect(r.conditions.some((x) => x.kind === c.kind)).toBe(false);
				expect(planReconcile([stored(c, 'OPEN')], r, rules, NOW).resolve).toEqual([`${c.kind}-OPEN`]);
			});
		});
	}
	it('report-only kinds left over from report mode close in Amplified mode', () => {
		const late: StoredIssue = { id: 'late', assetKey: 'REPORTS', kind: 'REPORT_LATE', status: 'OPEN', firstSeenAt: new Date(NOW - 2 * DAY), returnOn: null };
		expect(planReconcile([late], run(snap()), defaultRules(), NOW).resolve).toEqual(['late']);
		const stuck: StoredIssue = { ...late, id: 'stuck', assetKey: 'MLMU-244', kind: 'STUCK' };
		expect(planReconcile([stuck], run(snap()), defaultRules(), NOW).resolve).toEqual(['stuck']);
	});
});
