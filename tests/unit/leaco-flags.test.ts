import { describe, expect, it } from 'vitest';
import {
	activeWhileShutDown,
	casingDrop,
	completeDaysBefore,
	findConditions,
	injectorSwing,
	meterRepeats,
	volumeWithoutPressure
} from '../../src/lib/leaco/issues/conditions';
import { recordUpdates, type RecordSeries, type StoredRecord } from '../../src/lib/leaco/issues/records';
import { defaultRules } from '../../src/lib/leaco/issues/rules';
import { opsFromAmplified } from '../../src/lib/leaco/ops/fromAmplified';
import type { LiveSnapshot, LiveWell } from '../../src/lib/leaco/ops/live';

// The client's flags to focus on (Dec 2026). NOW is Nov 25, so "yesterday" is Nov 24.
const NOW = Date.parse('2026-11-25T15:00:00Z');

/** Daily values ending on Nov 24 (the last is yesterday). */
const ending = (values: (number | null)[]) =>
	values.map((value, i) => ({ day: new Date(Date.UTC(2026, 10, 24 - (values.length - 1) + i)).toISOString().slice(0, 10), value }));

const well = (over: Partial<LiveWell>): LiveWell => ({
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
	...over
});
const injector = (n: number, over: Partial<LiveWell> = {}) =>
	well({ key: `EEU-${n}`, customerAssetId: `EU-0${n}-INJ`, name: `East Eumont Unit ${n}`, status: null, runtimeYesterday: null, ...over });
const snap = (wells: LiveWell[], over: Partial<LiveSnapshot> = {}): LiveSnapshot => ({
	syncedAt: '2026-11-25T14:50:00Z',
	wells: Object.fromEntries(wells.map((w) => [w.key, w])),
	leases: [],
	notLinked: {},
	warnings: [],
	...over
});
const run = (s: LiveSnapshot, extras = {}) => findConditions(opsFromAmplified(s), s, defaultRules(), NOW, extras);

describe('a well shown shut down that still reports', () => {
	const since = '2026-11-22T10:00:00.000Z';
	it('flags a whole day of running after it was first seen shut down', () => {
		const w = well({ status: 'Shutdown', daily: ending([80, 0, 45]) });
		expect(activeWhileShutDown(w, since, false)).toBe('shows shut down since Nov 22, but ran 45% on Nov 24. Either the status or the reading is wrong');
	});
	it('ignores the day it stopped on (it ran that morning) and wells with no recorded shutdown', () => {
		expect(activeWhileShutDown(well({ status: 'Shutdown', daily: ending([80, 0, 0]) }), since, false)).toBeNull();
		expect(activeWhileShutDown(well({ status: 'Shutdown', daily: ending([45]) }), undefined, false)).toBeNull();
		expect(activeWhileShutDown(well({ status: 'Running', daily: ending([45]) }), since, false)).toBeNull();
	});
	it('only runs when the shutdown times were read', () => {
		const s = snap([well({ status: 'Shutdown', daily: ending([45]) })]);
		expect(run(s).observed).not.toContain('STATUS_MISMATCH');
		expect(run(s, { shutdownSince: { 'EEU-21': '2026-11-20T00:00:00Z' } }).conditions.map((c) => c.kind)).toContain('STATUS_MISMATCH');
	});
});

describe('volume but no injection pressure', () => {
	it('flags water taken with no pressure reading or almost none, every day of the rule', () => {
		const w = injector(14, { daily: ending([87.4, 90]), pressureDaily: ending([2.1, null]) });
		expect(volumeWithoutPressure(w, 2, NOW)).toBe('took 90 bbl on Nov 24 with no injection pressure reading (2 days in a row). The pressure gauge may be out or disconnected');
	});
	it('needs real volume and no real pressure on every day', () => {
		expect(volumeWithoutPressure(injector(14, { daily: ending([87, 90]), pressureDaily: ending([2, 300]) }), 2, NOW)).toBeNull();
		expect(volumeWithoutPressure(injector(14, { daily: ending([30, 90]), pressureDaily: ending([null, null]) }), 2, NOW)).toBeNull();
	});
	it('is observed only when the daily pressures for those days were read', () => {
		const w = injector(14, { daily: ending([87, 90]) });
		expect(run(snap([w])).observed).not.toContain('NO_PRESSURE');
		expect(run(snap([w], { pressureDaysRead: completeDaysBefore(NOW, 2) })).observed).toContain('NO_PRESSURE');
	});
});

describe('injector drops or rises against the 7 days before', () => {
	const week = [200, 210, 220, 230, 240, 250, 260];
	it('a drop below the lowest day by more than the rule', () => {
		expect(injectorSwing(injector(20, { daily: ending([...week, 150]) }), 10, NOW)).toMatchObject({
			direction: 'drop',
			text: 'took 150 bbl on Nov 24, 25% below its lowest day of the 7 before (200 bbl on Nov 17)'
		});
	});
	it('a rise above the highest day; inside the range (or within 10% of it) is nothing', () => {
		expect(injectorSwing(injector(20, { daily: ending([...week, 300]) }), 10, NOW)?.direction).toBe('rise');
		expect(injectorSwing(injector(20, { daily: ending([...week, 280]) }), 10, NOW)?.direction).toBeNull();
	});
	it('small injectors are not judged', () => {
		expect(injectorSwing(injector(20, { daily: ending([10, 12, 9, 11, 10, 12, 10, 1]) }), 10, NOW)).toMatchObject({ eligible: false, direction: null });
	});
	it('most injectors dropping together is one water-supply issue, not one per well', () => {
		const wells = [20, 21, 22, 23].map((n) => injector(n, { daily: ending([...week, 100]) }));
		const swings = run(snap(wells)).conditions.filter((c) => c.kind === 'INJECTOR_SWING');
		expect(swings).toHaveLength(1);
		expect(swings[0]).toMatchObject({ assetKey: 'ALL', detail: '4 of 4 injectors dropped by more than 10% on Nov 24. Likely the water supply rather than the wells' });
	});
	it('one injector dropping on its own is its own issue', () => {
		const wells = [20, 21, 22, 23].map((n) => injector(n, { daily: ending([...week, n === 20 ? 100 : 250]) }));
		expect(run(snap(wells)).conditions.filter((c) => c.kind === 'INJECTOR_SWING').map((c) => c.assetKey)).toEqual(['EEU-20']);
	});
});

describe('stuck meter', () => {
	it('the exact same volume day after day', () => {
		expect(meterRepeats(injector(20, { daily: ending([300, 120.5, 120.5, 120.5, 120.5]) }), 3, NOW)).toBe(
			'its meter shows exactly 120.5 bbl a day for 4 days in a row (since Nov 21). The meter may be stuck'
		);
	});
	it('changing readings, zero, or a meter that stopped reporting are not', () => {
		expect(meterRepeats(injector(20, { daily: ending([120.5, 120.5, 121]) }), 3, NOW)).toBeNull();
		expect(meterRepeats(injector(20, { daily: ending([0, 0, 0, 0]) }), 3, NOW)).toBeNull();
		expect(meterRepeats(injector(20, { daily: ending([120.5, 120.5, 120.5, 120.5, null, null, null]).filter((d) => d.value !== null) }), 3, NOW)).toBeNull();
	});
});

describe('casing pressure drop (MLMU casing-head sensors)', () => {
	it('more than the rule below a day earlier', () => {
		expect(casingDrop({ casingPressure: 46.4, casingPressureDayAgo: 56.5 }, 10)).toBe('casing pressure 46.4 psi, down 18% from 56.5 psi a day earlier');
	});
	it('small drops and sensors near zero are noise', () => {
		expect(casingDrop({ casingPressure: 53, casingPressureDayAgo: 56 }, 10)).toBeNull();
		expect(casingDrop({ casingPressure: 2, casingPressureDayAgo: 10 }, 10)).toBeNull();
		expect(casingDrop({ casingPressure: 40, casingPressureDayAgo: null }, 10)).toBeNull();
	});
});

describe('record days', () => {
	const series = (value: number): RecordSeries => ({ scope: 'injector', key: 'EEU-20', name: 'East Eumont Unit 20', property: 'East Eumont', days: ending([value]) });
	const stored = (r: Partial<StoredRecord>) => new Map([['injector|EEU-20', { scope: 'injector' as const, key: 'EEU-20', bbl: 1000, day: '2026-11-01', prevBbl: null, prevDay: null, ...r }]]);

	it('beating the stored best is a record, and the row moves', () => {
		const { updates, hits } = recordUpdates([series(1200)], stored({}), '2026-11-24');
		expect(updates).toEqual([{ scope: 'injector', key: 'EEU-20', bbl: 1200, day: '2026-11-24', prevBbl: 1000, prevDay: '2026-11-01' }]);
		expect(hits[0]).toMatchObject({
			assetKey: 'EEU-20',
			kind: 'RECORD_DAY',
			detail: 'record day: 1,200 bbl injected on Nov 24, the most ever for this injector; the previous best was 1,000 bbl on Nov 1, 2026'
		});
	});
	it('stays a record all day, and grows if yesterday’s figure grows', () => {
		const { updates, hits } = recordUpdates([series(1250)], stored({ bbl: 1200, day: '2026-11-24', prevBbl: 1000, prevDay: '2026-11-01' }), '2026-11-24');
		expect(updates[0]).toMatchObject({ bbl: 1250, prevBbl: 1000 });
		expect(hits).toHaveLength(1);
	});
	it('no record below the best, none against a best that was nothing, none before seeding', () => {
		expect(recordUpdates([series(900)], stored({}), '2026-11-24').hits).toEqual([]);
		const fromNothing = recordUpdates([series(500)], stored({ bbl: 0, day: '0000-00-00' }), '2026-11-24');
		expect([fromNothing.updates.length, fromNothing.hits.length]).toEqual([1, 0]);
		expect(recordUpdates([series(5000)], new Map(), '2026-11-24')).toEqual({ updates: [], hits: [] });
	});
	it('records are observed only when they were read', () => {
		const s = snap([injector(20)]);
		expect(run(s).observed).not.toContain('RECORD_DAY');
		expect(run(s, { records: [] }).observed).toContain('RECORD_DAY');
	});
});

describe('wells shut down for a long time', () => {
	const shut = (n: number, since: string | null | undefined, over: Partial<LiveWell> = {}) =>
		well({ key: `EEU-${n}`, customerAssetId: `EU-0${n}-PRD`, name: `East Eumont Unit ${n}`, status: 'Shutdown', runtimeYesterday: 0, shutOffSince: since, ...over });

	it('rolls every well shut down over the rule into one alert, oldest first', () => {
		const s = snap([shut(13, '2026-09-09T19:37:41.000Z'), shut(26, '2026-06-25T15:23:47.000Z'), shut(19, '2026-11-07T14:32:28.000Z')]);
		const r = run(s);
		expect(r.observed).toContain('LONG_SHUTDOWN');
		const alert = r.conditions.filter((c) => c.kind === 'LONG_SHUTDOWN');
		expect(alert).toHaveLength(1);
		expect(alert[0]).toMatchObject({
			assetKey: 'ALL',
			detail: '2 wells have been shut down for more than 30 days: East Eumont Unit 26 (since Jun 25, 2026); East Eumont Unit 13 (since Sep 9, 2026)'
		});
		// Those two get no shut-down issue of their own; the recent one still does.
		expect(r.conditions.filter((c) => c.kind === 'SHUTDOWN').map((c) => c.assetKey)).toEqual(['EEU-19']);
	});
	it('a long-shut well that stopped checking in is not also an offline issue', () => {
		const r = run(snap([shut(13, '2026-09-09T19:37:41.000Z', { lastConnection: '2026-11-07 20:04:15' })]));
		expect(r.conditions.filter((c) => c.kind === 'OFFLINE')).toEqual([]);
	});
	it('no date, a running well, or the rule off: each shut-down well keeps its own issue', () => {
		expect(run(snap([shut(13, null)])).conditions.map((c) => c.kind)).toEqual(['SHUTDOWN']);
		expect(run(snap([shut(13, '2026-09-09T00:00:00Z', { status: 'Running' })])).conditions.map((c) => c.kind)).not.toContain('LONG_SHUTDOWN');
		const rules = defaultRules();
		rules.well_long_shutdown.enabled = false;
		const s = snap([shut(13, '2026-09-09T00:00:00Z')]);
		expect(findConditions(opsFromAmplified(s), s, rules, NOW).conditions.map((c) => c.kind)).toEqual(['SHUTDOWN']);
	});
	it('not observed when the shut-off dates were not read', () => {
		expect(run(snap([shut(13, undefined)])).observed).not.toContain('LONG_SHUTDOWN');
	});
});
