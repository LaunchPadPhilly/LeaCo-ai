import { describe, expect, it } from 'vitest';
import { dormantWells, findConditions, oilSpike, tankOverfull } from '../../src/lib/leaco/issues/conditions';
import { isWellKey } from '../../src/lib/leaco/issues/labels';
import { issueLease } from '../../src/lib/leaco/issues/locations';
import { planReconcile, type StoredIssue } from '../../src/lib/leaco/issues/reconcile';
import { defaultRules, mergeRules } from '../../src/lib/leaco/issues/rules';
import type { LiveLeaseDay, LiveSnapshot, LiveTank, LiveWell } from '../../src/lib/leaco/ops/live';

const NOW = Date.parse('2026-12-09T15:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The n complete UTC days before NOW, oldest first. */
const lastDays = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse('2026-12-09T00:00:00Z') - (n - i) * DAY).toISOString().slice(0, 10));

const well = (over: Partial<LiveWell>): LiveWell => ({
	key: 'EEU-21',
	customerAssetId: 'EU-021-PRD',
	amplifiedId: 1,
	name: 'East Eumont Unit 21',
	leaseName: 'East Eumont Unit',
	link: 'confirmed',
	linkNote: null,
	status: 'Shutdown',
	runtimeYesterday: 0,
	tubingPressure: null,
	casingPressure: null,
	lastConnection: '2026-12-09 14:00:00',
	tickets: [],
	...over
});
const daily = (values: (number | null)[]) => lastDays(values.length).map((day, i) => ({ day, value: values[i] }));
const oilDays = (values: (number | null)[]): LiveLeaseDay[] => lastDays(values.length).map((day, i) => ({ day, oil: values[i], water: 50 }));
const tank = (over: Partial<LiveTank>): LiveTank => ({
	customerAssetId: 'RYU-001-OT',
	name: 'Rhodes Yates Unit Oil Tank',
	leaseName: 'Rhodes',
	area: 'rw',
	volume: 1072.5,
	capacity: 537.7,
	levelFt: 31.9,
	highLevelFt: 12,
	lastConnection: '2026-12-09 14:00:00',
	...over
});
const snap = (over: Partial<LiveSnapshot>): LiveSnapshot => ({ syncedAt: '2026-12-09T14:50:00Z', wells: {}, leases: [], notLinked: {}, warnings: [], ...over });

describe('oil spike', () => {
	// Rhodes, Dec 2026: 10–15 bbl a day, then 688 bbl on Dec 7.
	const rhodes = [12, 11, 14, 13, 10, 15, 12, 13, 11, 14, 12, 13, null, null, 0, 688.3, 194.5];
	it('flags a day far above the median of the days before, naming the biggest jump', () => {
		const text = oilSpike(oilDays(rhodes), 3, NOW);
		expect(text).toMatch(/^688 bbl of oil on Dec 7/);
		expect(text).toContain('57× its usual 12 bbl/day');
	});
	it('ignores ordinary days, small jumps under 20 bbl, and spikes older than the last 3 days', () => {
		expect(oilSpike(oilDays([12, 11, 14, 13, 10, 15, 12, 13, 11, 14, 12, 13]), 3, NOW)).toBeNull();
		expect(oilSpike(oilDays([2, 2, 2, 2, 2, 2, 2, 2, 15]), 3, NOW)).toBeNull();
		expect(oilSpike(oilDays([12, 11, 14, 13, 10, 15, 12, 400, 12, 13, 12, 13]), 3, NOW)).toBeNull();
	});
	it('needs a week of history before judging a day', () => {
		expect(oilSpike(oilDays([10, 10, 10, 500]), 3, NOW)).toBeNull();
	});
	it('opens one issue per lease, keyed LEASE:<id>, under the lease’s property', () => {
		const live = snap({ leases: [{ customerAssetId: 'RHODES', name: 'Rhodes', area: 'rw', days: oilDays(rhodes) }] });
		const run = findConditions(null, live, defaultRules(), NOW);
		const c = run.conditions.find((x) => x.kind === 'OIL_SPIKE');
		expect(c?.assetKey).toBe('LEASE:RHODES');
		expect(c?.property).toBe('Rhodes & Wills');
		expect(run.observed).toContain('OIL_SPIKE');
	});
});

describe('overfull tank', () => {
	it('above 100% says it is a gauge or setup error', () => {
		expect(tankOverfull(tank({}), 100)).toMatch(/1,073 bbl in a 538 bbl tank \(199% full\).*bad gauge/);
	});
	it('a lower threshold reports a tank due for a haul; a normal tank is fine', () => {
		expect(tankOverfull(tank({ volume: 480 }), 85)).toMatch(/89% full.*Due for a haul/);
		expect(tankOverfull(tank({ volume: 200 }), 100)).toBeNull();
		expect(tankOverfull(tank({ capacity: null }), 100)).toBeNull();
	});
	it('is observed only when the snapshot read the tanks', () => {
		expect(findConditions(null, snap({}), defaultRules(), NOW).observed).not.toContain('TANK_OVERFULL');
		const run = findConditions(null, snap({ tanks: [tank({})] }), defaultRules(), NOW);
		expect(run.observed).toContain('TANK_OVERFULL');
		expect(run.conditions[0]).toMatchObject({ assetKey: 'TANK:RYU-001-OT', kind: 'TANK_OVERFULL', property: 'Rhodes & Wills' });
	});
});

describe('dormant wells', () => {
	const off = well({ daily: daily(Array(31).fill(0)) });
	it('a well with no runtime for 30 days is dormant; one that ran in the window is not', () => {
		expect(dormantWells(snap({ wells: { a: off } }), 30, NOW).has('EEU-21')).toBe(true);
		const ran = well({ daily: daily([...Array(20).fill(0), 35, ...Array(10).fill(0)]) });
		expect(dormantWells(snap({ wells: { a: ran } }), 30, NOW).size).toBe(0);
	});
	it('never with too short a history, while it is running, or without a daily series', () => {
		expect(dormantWells(snap({ wells: { a: well({ daily: daily(Array(10).fill(0)) }) } }), 30, NOW).size).toBe(0);
		expect(dormantWells(snap({ wells: { a: { ...off, status: 'Running' } } }), 30, NOW).size).toBe(0);
		expect(dormantWells(snap({ wells: { a: { ...off, runtimeYesterday: 40 } } }), 30, NOW).size).toBe(0);
		expect(dormantWells(snap({ wells: { a: off, b: well({ key: 'EEU-13', daily: undefined }) } }), 30, NOW).has('EEU-13')).toBe(false);
	});
	it('a device silent since before the window counts as not running: no readings, or Bad ones', () => {
		// EU-013, Dec 2026: shut off since September, device silent since Nov 7, so Amplified sends no days.
		const silent = well({ key: 'EEU-13', lastConnection: '2026-11-07 09:00:00', daily: daily([...Array(5).fill(0), ...Array(26).fill(null)]).filter((d) => d.value !== null) });
		const bad = well({ key: 'EEU-14', lastConnection: '2026-11-07 09:00:00', daily: daily(Array(31).fill(null)) });
		const set = dormantWells(snap({ wells: { a: off, b: silent, c: bad } }), 30, NOW);
		expect([...set].sort()).toEqual(['EEU-13', 'EEU-14', 'EEU-21']);
	});
	it('a device that checked in recently but sent no readings (a failed reply) is not dormant', () => {
		const failed = well({ key: 'EEU-13', daily: [] }); // lastConnection an hour before NOW
		const allBad = well({ key: 'EEU-14', daily: daily(Array(31).fill(null)) });
		const unknown = well({ key: 'EEU-15', lastConnection: null, daily: [] });
		const set = dormantWells(snap({ wells: { a: off, b: failed, c: allBad, d: unknown } }), 30, NOW);
		expect([...set]).toEqual(['EEU-21']);
		// So one bad sync retires nothing: its open issues stay as they are.
		const run = findConditions(null, snap({ wells: { a: { ...failed, status: 'Shutdown' } } }), defaultRules(), NOW);
		expect(run.dormant).toEqual([]);
	});
	it('an injector with pressure but no volume reading may be taking unmetered water: not dormant', () => {
		const inj = (over: Partial<LiveWell>) => well({ key: 'EEU-25', customerAssetId: 'EU-025-INJ', name: 'East Eumont Unit 25 injector', status: null, runtimeYesterday: null, daily: daily(Array(31).fill(null)), ...over });
		expect(dormantWells(snap({ wells: { x: off, a: inj({ injectionPressure: 482 }) } }), 30, NOW).has('EEU-25')).toBe(false);
		expect(dormantWells(snap({ wells: { x: off, a: inj({ injectionPressure: 40, lastConnection: '2026-11-01 00:00:00' }) } }), 30, NOW).has('EEU-25')).toBe(true);
		expect(dormantWells(snap({ wells: { x: off, a: inj({ injectionPressure: 482, daily: daily(Array(31).fill(0)) }) } }), 30, NOW).has('EEU-25')).toBe(true);
	});
	it('injectors count by water taken', () => {
		const inj = well({ key: 'MLM-204', customerAssetId: 'MLM-204-INJ', name: 'MLM 204 injector', status: 'Running', daily: daily(Array(31).fill(0)) });
		expect(dormantWells(snap({ wells: { a: inj } }), 30, NOW).has('MLM-204')).toBe(true);
	});
	it('raises no issue of any kind, offline and tickets included', () => {
		const stale = { ...off, lastConnection: '2026-12-01 00:00:00', tickets: [{ id: 1, title: 'Pump down', type: null, priority: 'High', status: 'Open', created: null, assetName: null }] };
		const run = findConditions(null, snap({ wells: { a: stale } }), defaultRules(), NOW);
		expect(run.conditions).toEqual([]);
		expect(run.dormant).toEqual([{ assetKey: 'EEU-21', days: 30 }]);
		const offRule = mergeRules([{ key: 'well_dormant', enabled: false, threshold: 30, option: null }]);
		expect(findConditions(null, snap({ wells: { a: stale } }), offRule, NOW).conditions.map((c) => c.kind).sort()).toEqual(['OFFLINE', 'SHUTDOWN', 'TICKET']);
	});
	it('retires its open issues with their own reason, and drops ones never shown', () => {
		const run = findConditions(null, snap({ wells: { a: off } }), defaultRules(), NOW);
		const stored = (over: Partial<StoredIssue>): StoredIssue => ({ id: 'i1', assetKey: 'EEU-21', kind: 'SHUTDOWN', status: 'OPEN', firstSeenAt: new Date(NOW - 20 * DAY), returnOn: null, ...over });
		const plan = planReconcile([stored({}), stored({ id: 'i2', kind: 'IDLE', firstSeenAt: new Date(NOW - HOUR) }), stored({ id: 'i3', kind: 'OFFLINE' })], run, defaultRules(), NOW);
		expect(plan.retire).toEqual([{ id: 'i1', days: 30 }, { id: 'i3', days: 30 }]);
		expect(plan.drop).toEqual(['i2']);
		expect(plan.resolve).toEqual([]);
	});
});

describe('issue keys', () => {
	it('only well keys link to a well page', () => {
		expect(['EEU-21', 'ALL', 'REPORTS', 'LEASE:RHODES', 'TANK:RYU-001-OT'].map(isWellKey)).toEqual([true, false, false, false, false]);
	});
	it('lease and tank issues find their lease', () => {
		const live = snap({ wells: { 'EEU-21': well({}) }, leases: [{ customerAssetId: 'RHODES', name: 'Rhodes', area: 'rw', days: [] }], tanks: [tank({})] });
		expect(['EEU-21', 'LEASE:RHODES', 'TANK:RYU-001-OT', 'TANK:nope'].map((k) => issueLease(k, live))).toEqual(['East Eumont Unit', 'Rhodes', 'Rhodes', null]);
	});
});
