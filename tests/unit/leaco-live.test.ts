import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agoText, checkInOf, isOffline, leaseArea, dayPoints, parseAmplifiedTime, todaySoFar, todayToShow } from '../../src/lib/leaco/ops/live';
import type { LiveSnapshot } from '../../src/lib/leaco/ops/live';

const NOW = Date.parse('2026-11-20T21:15:00Z');

describe('live helpers', () => {
	it('reads Amplified timestamps as UTC', () => {
		expect(parseAmplifiedTime('2026-11-20 21:10:05')).toBe(Date.parse('2026-11-20T21:10:05Z'));
		expect(parseAmplifiedTime(null)).toBeNull();
		expect(parseAmplifiedTime('not a time')).toBeNull();
	});
	it('treats a device silent for over a day, or never seen, as offline', () => {
		expect(isOffline({ lastConnection: '2026-11-20 21:10:05' }, NOW)).toBe(false);
		expect(isOffline({ lastConnection: '2026-10-26 02:35:00' }, NOW)).toBe(true);
		expect(isOffline({ lastConnection: null }, NOW)).toBe(true);
	});
	it('maps leases to areas', () => {
		expect(leaseArea('Myers_Langlie_Mattix_Unit')).toBe('mlmu');
		expect(leaseArea('East_Eumont_Unit')).toBe('eeu');
		expect(leaseArea('Mary_E_Wills_A_Federal')).toBe('rw');
		// Amplified's lease codes since Nov 2026
		expect(leaseArea('MLM')).toBe('mlmu');
		expect(leaseArea('EU')).toBe('eeu');
		expect(leaseArea('MEWAF')).toBe('rw');
		expect(leaseArea('RHODES')).toBe('rw');
	});
	it('says how old the sync is in words', () => {
		expect(agoText('2026-11-20T21:14:40Z', NOW)).toBe('just now');
		expect(agoText('2026-11-20T21:03:00Z', NOW)).toBe('12 min ago');
		expect(agoText('2026-11-20T18:15:00Z', NOW)).toBe('3 h ago');
	});
});

const SNAP = 'data/private/amplified/live.json';
describe.skipIf(!existsSync(SNAP))(`saved Amplified snapshot (${SNAP})`, () => {
	const s = existsSync(SNAP) ? (JSON.parse(readFileSync(SNAP, 'utf8')) as LiveSnapshot) : null;
	it('pulls every Amplified well, and links to state records only through reviewed links', () => {
		const wells = Object.values(s!.wells);
		expect(wells.length).toBeGreaterThan(100);
		// Links follow amplified_id, so renaming customer_asset_ids can't drop them all.
		expect(wells.filter((w) => w.link !== null).length).toBeGreaterThanOrEqual(100);
		// Settled 2026-11-30 from the IDs LeaCo set in Amplified: asset 6851 is WHRB #20 …
		expect(s!.wells['WHRB-20']).toMatchObject({ amplifiedId: 6851, link: 'confirmed' });
		expect(s!.notLinked['WHRB-20']).toBeUndefined();
		// … the wells Amplified used to label as plain wells are injectors …
		expect(s!.wells['EEU-18']).toMatchObject({ link: 'confirmed', linkNote: null });
		// … and MLMU 204 Injector is asset 5964.
		expect(s!.wells['MLMU-204']).toMatchObject({ amplifiedId: 5964, link: 'confirmed' });
		// Every pulled well is either linked or marked Amplified-only.
		for (const w of wells) expect(w.link === null ? w.key.startsWith('AMP-') : !w.key.startsWith('AMP-')).toBe(true);
	});
	it('stores missing values as null, never zero, and leaves out the unfinished day', () => {
		for (const w of Object.values(s!.wells)) {
			for (const v of [w.runtimeYesterday, w.tubingPressure, w.casingPressure]) expect(v === null || typeof v === 'number').toBe(true);
		}
		const today = s!.syncedAt.slice(0, 10);
		expect(s!.leases.flatMap((l) => l.days).every((d) => d.day < today)).toBe(true);
	});
});

describe('dayPoints', () => {
	it('keeps the UTC day, turns Bad quality and non-numbers into null, and drops points without a date', () => {
		expect(
			dayPoints([
				{ timestamp: '2026-11-30 00:00:00', value: 31445.4, quality: 'Good' },
				{ timestamp: '2026-11-29 00:00:00', value: 12, quality: 'Bad' },
				{ timestamp: '2026-11-28 00:00:00', value: null, quality: 'Good' },
				{ timestamp: null, value: 5, quality: 'Good' },
				{ timestamp: 'garbage', value: 5 }
			])
		).toEqual([
			{ day: '2026-11-30', value: 31445.4 },
			{ day: '2026-11-29', value: null },
			{ day: '2026-11-28', value: null }
		]);
		expect(dayPoints(undefined)).toEqual([]);
	});
});

describe('todaySoFar', () => {
	it("sums only today's running totals and counts injectors taking water", () => {
		const t = todaySoFar(
			'2026-11-30',
			'2026-11-30T20:26:00.000Z',
			[[{ day: '2026-11-29', value: 38998.8 }, { day: '2026-11-30', value: 31445.4 }], [{ day: '2026-11-30', value: 0 }], [{ day: '2026-11-29', value: 5 }]],
			[[{ day: '2026-11-30', value: 3339.14 }], [{ day: '2026-11-30', value: 0 }], [{ day: '2026-11-29', value: 10 }], [{ day: '2026-11-30', value: null }]]
		);
		expect(t.injected).toBeCloseTo(31445.4);
		expect(t.injectorsTaking).toEqual([1, 2]);
	});
	it('reports nothing before any lease or injector has a value for today', () => {
		const t = todaySoFar('2026-12-01', '2026-12-01T00:05:00.000Z', [[{ day: '2026-11-30', value: 1 }]], []);
		expect(t.injected).toBeNull();
		expect(t.injectorsTaking).toBeNull();
	});
});

describe('todayToShow', () => {
	const today = { day: '2026-11-30', asOf: '2026-11-30T20:26:00.000Z', injected: 31445.4, injectorsTaking: [11, 22] as [number, number] };
	const at = (iso: string) => Date.parse(iso);

	it('shows today while it is still the current UTC day and the selection ends on the latest day', () => {
		expect(todayToShow(today, at('2026-11-30T23:59:00Z'), true)).toEqual(today);
	});
	it("hides yesterday's partial total after midnight UTC (a failed or not-yet-run sync)", () => {
		expect(todayToShow(today, at('2026-12-01T00:05:00Z'), true)).toBeNull();
	});
	it('hides it when a past period is selected', () => {
		expect(todayToShow(today, at('2026-11-30T21:00:00Z'), false)).toBeNull();
	});
	it('hides a zero or missing total, which right after midnight means not reported yet', () => {
		expect(todayToShow({ ...today, injected: 0, injectorsTaking: [0, 22] }, at('2026-11-30T00:10:00Z'), true)).toBeNull();
		expect(todayToShow({ ...today, injected: null, injectorsTaking: null }, at('2026-11-30T00:10:00Z'), true)).toBeNull();
		expect(todayToShow(null, at('2026-11-30T00:10:00Z'), true)).toBeNull();
	});
	it('drops a zero injector count but keeps the water total', () => {
		expect(todayToShow({ ...today, injectorsTaking: [0, 22] }, at('2026-11-30T21:00:00Z'), true)).toEqual({ ...today, injectorsTaking: null });
	});
});

describe('checkInOf', () => {
	it("uses the device's own check-in when it sends one", () => {
		expect(checkInOf({ lastConnection: '2026-12-02 19:16:00', casingSensorLastConnection: '2026-12-02 19:30:00', injectionPressureAt: null })).toEqual({
			at: '2026-12-02 19:16:00',
			source: 'device'
		});
	});

	it('falls back to the newer of the casing sensor and the injection-pressure reading', () => {
		// MLM-141-INJ on Dec 2: no last_connection; sensor 18:19, pressure reading 16:29.
		expect(checkInOf({ lastConnection: null, casingSensorLastConnection: '2026-12-02 18:19:54', injectionPressureAt: '2026-12-02 16:29:00' })).toEqual({
			at: '2026-12-02 18:19:54',
			source: 'casing sensor'
		});
		expect(checkInOf({ lastConnection: null, casingSensorLastConnection: '2026-12-01 08:00:00', injectionPressureAt: '2026-12-02 16:29:00' })).toEqual({
			at: '2026-12-02 16:29:00',
			source: 'injection pressure'
		});
	});

	it('has nothing when no time is known', () => {
		expect(checkInOf({ lastConnection: null })).toEqual({ at: null, source: null });
		expect(checkInOf(null)).toEqual({ at: null, source: null });
	});
});
