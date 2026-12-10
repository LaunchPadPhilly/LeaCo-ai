import { describe, expect, it } from 'vitest';
import { opsFromAmplified } from '../../src/lib/leaco/ops/fromAmplified';
import type { LiveSnapshot, LiveWell } from '../../src/lib/leaco/ops/live';
import { currentSince, durationText, fitPoints, lastVsBefore, neighbours, runEvents, runtimeBand, shutdownsSince } from '../../src/lib/leaco/wells/detail';
import { dailyStatus, lastDays } from '../../src/lib/leaco/wells/history';
import { byAttention, checkInText, inSet, readingTimeText, wellRows } from '../../src/lib/leaco/wells/list';

describe('well status by day, from recorded changes', () => {
	const days = ['2026-11-20', '2026-11-21', '2026-11-22'];
	it('days before the first recording are not recorded (null), never guessed', () => {
		expect(dailyStatus([{ status: 'Running', observedAt: '2026-11-21T10:00:00Z' }], days)).toEqual([null, 'Running', 'Running']);
	});
	it('a status carries into later days until it changes', () => {
		const s = dailyStatus(
			[
				{ status: 'Running', observedAt: '2026-11-19T10:00:00Z' },
				{ status: 'Shutdown', observedAt: '2026-11-21T18:20:00Z' }
			],
			days
		);
		expect(s).toEqual(['Running', 'Shutdown', 'Shutdown']);
	});
	it('a day shows the worst status seen that day', () => {
		const s = dailyStatus(
			[
				{ status: 'Running', observedAt: '2026-11-20T01:00:00Z' },
				{ status: 'Idle', observedAt: '2026-11-20T05:00:00Z' },
				{ status: 'Running', observedAt: '2026-11-20T09:00:00Z' }
			],
			['2026-11-20', '2026-11-21']
		);
		expect(s).toEqual(['Idle', 'Running']);
	});
	it('lastDays ends today, oldest first', () => {
		expect(lastDays(3, Date.parse('2026-11-25T15:00:00Z'))).toEqual(['2026-11-23', '2026-11-24', '2026-11-25']);
	});
});

const NOW = Date.parse('2026-12-02T15:00:00Z');

const liveWell = (over: Partial<LiveWell> = {}): LiveWell => ({
	key: 'AMP-P14',
	customerAssetId: 'EU-014-PRD',
	amplifiedId: 1,
	name: 'East Eumont Unit 14',
	leaseName: 'East Eumont Unit',
	link: 'confirmed',
	linkNote: null,
	status: 'Running',
	runtimeYesterday: 90,
	tubingPressure: null,
	casingPressure: null,
	lastConnection: '2026-12-02 14:40:00',
	tickets: [],
	daily: [{ day: '2026-12-01', value: 96 }],
	...over
});

const snapshot = (wells: LiveWell[]): LiveSnapshot => ({
	syncedAt: '2026-12-02T14:45:00Z',
	wells: Object.fromEntries(wells.map((w) => [w.key, w])),
	leases: [{ customerAssetId: 'EU', name: 'East Eumont Unit', area: 'eeu', days: [{ day: '2026-12-01', oil: 10, water: 100, injected: 0 }] }],
	notLinked: {},
	warnings: []
});

const rowsOf = (wells: LiveWell[], issues: Parameters<typeof wellRows>[2] = []) => {
	const s = snapshot(wells);
	return wellRows(opsFromAmplified(s), s, issues, NOW);
};

describe('wells list', () => {
	it('takes producer status from Amplified, and the latest complete day’s runtime', () => {
		const rows = rowsOf([liveWell(), liveWell({ key: 'AMP-P15', name: 'East Eumont Unit 15', status: 'Shutdown', daily: [{ day: '2026-12-01', value: 12 }] })]);
		expect(rows.map((r) => [r.key, r.state, r.value, r.lease])).toEqual([
			['AMP-P14', 'run', 96, 'East Eumont Unit'],
			['AMP-P15', 'shut', 12, 'East Eumont Unit']
		]);
	});

	it('a device that hasn’t checked in for a day is offline, whatever its last status', () => {
		expect(rowsOf([liveWell({ lastConnection: '2026-11-30 10:00:00' })])[0].state).toBe('off');
	});

	it('an injector is taking water above zero barrels, idle at zero, no reading without a value', () => {
		const inj = (key: string, value: number | null) =>
			liveWell({ key, customerAssetId: `${key}-INJ`, name: key, status: null, daily: value === null ? [] : [{ day: '2026-12-01', value }] });
		const rows = rowsOf([inj('A', 500), inj('B', 0), inj('C', null)]);
		expect(rows.map((r) => [r.key, r.kind, r.state, r.value])).toEqual([
			['A', 'injector', 'take', 500],
			['B', 'injector', 'iidle', 0],
			['C', 'injector', 'none', null]
		]);
	});

	it('a missing runtime stays null (No data), never zero', () => {
		expect(rowsOf([liveWell({ daily: [] })])[0].value).toBeNull();
	});

	it('an open issue is noted before a ticket', () => {
		const w = liveWell({ status: 'Shutdown', tickets: [{ id: 1, title: 'Belt', type: null, priority: 'P3', status: 'Open', created: null, assetName: null }] });
		const issue = { assetKey: 'AMP-P14', kind: 'SHUTDOWN' as const, status: 'OPEN', detail: 'ran 12% yesterday', firstSeenAt: '2026-11-30T12:00:00Z' };
		expect(rowsOf([w], [issue])[0].note).toEqual({ kind: 'issue', text: 'Issue open 2 days · Shut down · ran 12% yesterday' });
		expect(rowsOf([w])[0].note).toEqual({ kind: 'ticket', text: 'Ticket · Belt · P3' });
	});

	it('a well off for the dormant rule\u2019s days says so (with any open ticket), and an open issue still comes first', () => {
		const w = liveWell({ status: 'Shutdown', tickets: [{ id: 1, title: 'Leaking surface casing', type: null, priority: 'P2', status: 'Open', created: null, assetName: null }] });
		const s = snapshot([w, liveWell({ key: 'AMP-P15', name: 'East Eumont Unit 15' })]);
		const dormant = { keys: new Set(['AMP-P14']), days: 30 };
		const rows = wellRows(opsFromAmplified(s), s, [], NOW, dormant);
		expect(rows.map((r) => [r.key, r.dormantDays, r.note])).toEqual([
			['AMP-P14', 30, { kind: 'dormant', text: 'Off 30+ days · open ticket: Leaking surface casing' }],
			['AMP-P15', null, null]
		]);
		// A state notice can still be open on a dormant well: it is noted first.
		const notice = { assetKey: 'AMP-P14', kind: 'VIOLATION' as const, status: 'OPEN', detail: 'Sign missing, due Jan 5, 2027', firstSeenAt: '2026-11-30T12:00:00Z' };
		expect(wellRows(opsFromAmplified(s), s, [notice], NOW, dormant)[0].note?.kind).toBe('issue');
		// Without the rule (or its result), nothing changes.
		expect(rowsOf([w])[0]).toMatchObject({ dormantDays: null, note: { kind: 'ticket' } });
	});

	it('sorts what needs a look first, then by name with numbers in order', () => {
		const rows = [
			{ name: 'EEU 10', state: 'run' as const },
			{ name: 'EEU 2', state: 'run' as const },
			{ name: 'EEU 9', state: 'shut' as const }
		];
		expect(rows.sort(byAttention).map((r) => r.name)).toEqual(['EEU 9', 'EEU 2', 'EEU 10']);
	});

	it('status chips group the states', () => {
		expect(inSet('stuck', 'attention')).toBe(true);
		expect(inSet('iidle', 'idle')).toBe(true);
		expect(inSet('take', 'stopped')).toBe(false);
		expect(inSet('none', 'all')).toBe(true);
	});

	it('check-in shows the time today, the date before that', () => {
		expect(checkInText('2026-12-02 07:40:12', NOW)).toBe('07:40');
		expect(checkInText('2026-11-28 07:40:12', NOW)).toBe('Nov 28');
		expect(checkInText(null, NOW)).toBe('No data');
	});
});

describe('well page', () => {
	const ev = [
		{ status: 'Running' as const, observedAt: '2026-11-20T08:00:00Z' },
		{ status: 'Shutdown' as const, observedAt: '2026-11-29T18:20:00Z' },
		{ status: 'Running' as const, observedAt: '2026-11-29T19:00:00Z' },
		{ status: 'Shutdown' as const, observedAt: '2026-12-01T06:00:00Z' }
	];

	it('lists status changes newest first, each with how long it lasted', () => {
		expect(runEvents(ev).map((x) => [x.status, x.lastedMs === null ? null : durationText(x.lastedMs)])).toEqual([
			['Shutdown', null],
			['Running', '35 h'],
			['Shutdown', '40 min'],
			['Running', '9 days']
		]);
	});

	it('knows when the current status began, only if it was recorded changing to it', () => {
		expect(currentSince(ev, 'Shutdown')).toBe('2026-12-01T06:00:00.000Z');
		expect(currentSince(ev, 'Running')).toBeNull();
	});

	it('counts shutdowns in the window', () => {
		expect(shutdownsSince(ev, Date.parse('2026-11-25T00:00:00Z'))).toHaveLength(2);
	});

	it('compares the last 7 days with the 7 before, skipping missing days', () => {
		const v = [90, 90, 90, 90, 90, 90, 90, 80, null, 80, 80, 80, 80, 80];
		expect(lastVsBefore(v)).toEqual({ last: 80, before: 90 });
		expect(lastVsBefore([50, 60])).toEqual({ last: 55, before: null });
	});

	it('runtime bands match the chart legend', () => {
		expect([runtimeBand(80), runtimeBand(79), runtimeBand(30), runtimeBand(29)]).toEqual(['good', 'warn', 'warn', 'danger']);
	});

	it('finds the wells either side on the lease', () => {
		const list = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
		expect(neighbours(list, 'a')).toEqual({ prev: null, next: { key: 'b' } });
		expect(neighbours(list, 'c').prev).toEqual({ key: 'b' });
	});

	it('fits located points into the mini map box, north up, leaving out unlocated ones', () => {
		const pts = fitPoints(
			[
				{ lon: -103.2, lat: 32.7 },
				{ lon: -103.1, lat: 32.8 },
				{ lon: null, lat: null }
			],
			340,
			200
		);
		expect(pts).toHaveLength(2);
		for (const p of pts) {
			expect(p.x).toBeGreaterThanOrEqual(0);
			expect(p.x).toBeLessThanOrEqual(340);
			expect(p.y).toBeGreaterThanOrEqual(0);
			expect(p.y).toBeLessThanOrEqual(200);
		}
		expect(pts[1].y).toBeLessThan(pts[0].y);
	});
});

describe('readingTimeText', () => {
	const now = Date.parse('2026-12-02T20:00:00Z');
	it('gives the time and age of a reading from today', () => {
		expect(readingTimeText('2026-12-02 16:29:00', now)).toBe('16:29 UTC · 4 h ago');
	});
	it('gives the date for an older reading', () => {
		expect(readingTimeText('2026-11-30 20:00:00', now)).toBe('Nov 30 UTC · 2 days ago');
	});
	it('says when Amplified sent no time', () => {
		expect(readingTimeText(null, now)).toBe('Reading time not sent');
		expect(readingTimeText(undefined, now)).toBe('Reading time not sent');
	});
});
