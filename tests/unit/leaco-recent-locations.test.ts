import { describe, expect, it } from 'vitest';
import { groupByLocation, locations, NO_LEASE, OTHER } from '../../src/lib/leaco/issues/locations';
import type { LiveSnapshot, LiveWell } from '../../src/lib/leaco/ops/live';
import { recentIssues, type NeedItem } from '../../src/lib/leaco/ops/needs';

const well = (key: string, leaseName: string | null, daily: { day: string; value: number | null }[]): LiveWell => ({
	key,
	customerAssetId: key,
	amplifiedId: null,
	name: key,
	leaseName,
	link: null,
	linkNote: null,
	status: 'Shutdown',
	runtimeYesterday: 0,
	tubingPressure: null,
	casingPressure: null,
	lastConnection: null,
	tickets: [],
	daily
});

const snapshot = (wells: LiveWell[], leases: LiveSnapshot['leases'] = []): LiveSnapshot => ({
	syncedAt: '2026-11-30T12:00:00Z',
	wells: Object.fromEntries(wells.map((w) => [w.key, w])),
	leases,
	notLinked: {},
	warnings: []
});

const need = (key: string, kind: NeedItem['kind'], assetKind: NeedItem['assetKind'] = 'well'): NeedItem => ({
	key,
	name: key,
	property: 'East Eumont',
	assetKind,
	kind,
	state: kind,
	detail: '',
	source: 'Amplified',
	location: null
});

describe('recentIssues', () => {
	const live = snapshot([
		// Ran on the latest day, stopped since.
		well('A', 'East Eumont Unit', [
			{ day: '2026-11-28', value: 90 },
			{ day: '2026-11-29', value: 40 }
		]),
		// Ran the day before the latest, zero on the latest.
		well('B', 'East Eumont Unit', [
			{ day: '2026-11-28', value: 96 },
			{ day: '2026-11-29', value: 0 }
		]),
		// Last ran five days before the latest.
		well('C', null, [
			{ day: '2026-11-24', value: 1240 },
			{ day: '2026-11-25', value: 0 },
			{ day: '2026-11-29', value: null }
		]),
		// Hasn't run in the window at all.
		well('D', null, [
			{ day: '2026-11-10', value: 50 },
			{ day: '2026-11-29', value: 0 }
		]),
		// No daily readings: nothing shows it was working.
		well('E', null, [])
	]);
	const items = [need('A', 'shutdown'), need('B', 'shutdown'), need('C', 'stuck', 'injector'), need('D', 'shutdown'), need('E', 'offline'), need('A', 'ticket')];

	it('keeps assets that worked within the last 7 days, newest stop first', () => {
		const rows = recentIssues(items, live, 7);
		expect(rows.map((r) => r.key)).toEqual(['A', 'B', 'C']);
		expect(rows[1]).toMatchObject({ lease: 'East Eumont Unit', lastWorking: '2026-11-28', lastValue: 96 });
		expect(rows[2]).toMatchObject({ lease: null, lastWorking: '2026-11-24', lastValue: 1240 });
	});

	it('narrows to the latest day and the one before it', () => {
		expect(recentIssues(items, live, 1).map((r) => r.key)).toEqual(['A', 'B']);
	});

	it('on the latest day, behaves as without a picked day', () => {
		expect(recentIssues(items, live, 7, '2026-11-29').map((r) => r.key)).toEqual(['A', 'B', 'C']);
	});

	it('on an earlier day, reads the daily values up to that day', () => {
		const history = snapshot([
			// Ran Nov 25, zero on the picked day (Nov 26), running again since.
			well('P', 'Wills Federal', [
				{ day: '2026-11-25', value: 88 },
				{ day: '2026-11-26', value: 0 },
				{ day: '2026-11-29', value: 95 }
			]),
			// An injector that last took water four days before the picked day.
			well('Q-INJ', null, [
				{ day: '2026-11-22', value: 980 },
				{ day: '2026-11-26', value: 0 },
				{ day: '2026-11-29', value: 0 }
			]),
			// Running on the picked day: not an issue then, even if it is now.
			well('R', null, [
				{ day: '2026-11-26', value: 70 },
				{ day: '2026-11-29', value: 0 }
			])
		]);
		const rows = recentIssues([need('R', 'shutdown')], history, 7, '2026-11-26', null, (d) => d.slice(5));
		expect(rows.map((r) => [r.key, r.kind, r.assetKind, r.lastWorking])).toEqual([
			['P', 'shutdown', 'well', '2026-11-25'],
			['Q-INJ', 'stuck', 'injector', '2026-11-22']
		]);
		expect(rows[0]).toMatchObject({ detail: 'ran 0% on 11-26', lease: 'Wills Federal' });
		expect(recentIssues([], history, 1, '2026-11-26').map((r) => r.key)).toEqual(['P']);
	});

	it('leaves out tickets and returns nothing without a snapshot', () => {
		expect(recentIssues([need('A', 'ticket')], live, 7)).toEqual([]);
		expect(recentIssues(items, null, 7)).toEqual([]);
	});
});

describe('issue locations', () => {
	const live = snapshot(
		[],
		[
			{ customerAssetId: 'l1', name: 'Wills Federal', area: 'rw', days: [] },
			{ customerAssetId: 'l2', name: 'East Eumont Unit', area: 'eeu', days: [] }
		]
	);
	const issues = [
		{ id: '1', assetKey: 'WF-8', property: 'Rhodes & Wills', lease: 'Wills Federal' },
		{ id: '2', assetKey: 'EEU-14', property: 'East Eumont', lease: 'East Eumont Unit' },
		{ id: '3', assetKey: 'EEU-9', property: 'East Eumont', lease: null },
		{ id: '4', assetKey: 'ALL', property: null, lease: null }
	];

	it('lists every property, its leases, and where unplaced issues go', () => {
		const locs = locations(live, issues);
		expect(locs.map((l) => l.property)).toEqual(['Myers Langlie Mattix', 'East Eumont', 'Rhodes & Wills', 'Winkler Ranch', 'Crawford Ranch', OTHER]);
		expect(locs.find((l) => l.property === 'East Eumont')?.leases).toEqual(['East Eumont Unit', NO_LEASE]);
		expect(locs.find((l) => l.property === 'Winkler Ranch')).toMatchObject({ land: true, leases: [] });
	});

	it('groups issues by property then lease, leaving out empty groups', () => {
		const groups = groupByLocation(issues, locations(live, issues));
		expect(groups.map((g) => [g.property, g.count])).toEqual([
			['East Eumont', 2],
			['Rhodes & Wills', 1],
			[OTHER, 1]
		]);
		expect(groups[0].leases.map((l) => [l.lease, l.rows.map((r) => r.id)])).toEqual([
			['East Eumont Unit', ['2']],
			[NO_LEASE, ['3']]
		]);
	});
});
