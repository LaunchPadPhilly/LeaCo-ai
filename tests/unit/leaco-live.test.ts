import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agoText, isOffline, leaseArea, parseAmplifiedTime, todaySoFar } from '../../src/lib/leaco/ops/live';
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


describe('todaySoFar', () => {
	it("sums only today's running totals, by area, and counts injectors taking water", () => {
		const t = todaySoFar(
			'2026-11-30',
			'2026-11-30T20:26:00.000Z',
			[
				{ area: 'mlmu', points: [{ day: '2026-11-29', value: 38998.8 }, { day: '2026-11-30', value: 31445.4 }] },
				{ area: 'eeu', points: [{ day: '2026-11-30', value: 0 }] },
				{ area: 'rw', points: [{ day: '2026-11-29', value: 5 }] }
			],
			[[{ day: '2026-11-30', value: 3339.14 }], [{ day: '2026-11-30', value: 0 }], [{ day: '2026-11-29', value: 10 }], [{ day: '2026-11-30', value: null }]]
		);
		expect(t.injected).toBeCloseTo(31445.4);
		expect(t.injectedByArea).toEqual({ mlmu: 31445.4, eeu: 0, rw: null });
		expect(t.injectorsTaking).toEqual([1, 2]);
	});
	it('reports nothing before any lease or injector has a value for today', () => {
		const t = todaySoFar('2026-12-01', '2026-12-01T00:05:00.000Z', [{ area: 'mlmu', points: [{ day: '2026-11-30', value: 1 }] }], []);
		expect(t.injected).toBeNull();
		expect(t.injectorsTaking).toBeNull();
	});
});
