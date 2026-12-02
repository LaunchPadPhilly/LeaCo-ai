import { describe, expect, it } from 'vitest';
import { opsFromAmplified } from '../../src/lib/leaco/ops/fromAmplified';
import {
	casingSensorText,
	dailyAverages,
	lastCompleteDays,
	matchCasingSensors,
	mergeDays,
	pressureWindows,
	trustedReadDays,
	wellNumberKey
} from '../../src/lib/leaco/ops/injectorPressure';
import type { LiveSnapshot, LiveWell } from '../../src/lib/leaco/ops/live';

// The meters Amplified lists today (Dec 2026): nine casing sensors plus the separator flow meter.
const METERS = ['EU-001-FM', 'MLM-071-CHP', 'MLM-099-CHP', 'MLM-103-CHP', 'MLM-105-CHP', 'MLM-141-CHP', 'MLM-170-CHP', 'MLM-294-CHP', 'MLM-212-CHP', 'MLM-246-CHP'];
const INJECTORS = [71, 99, 103, 105, 141, 170, 204, 212, 239, 241, 244, 246].map((n) => `MLM-${String(n).padStart(3, '0')}-INJ`);

describe('casing sensor matching', () => {
	it('reads the well number regardless of zero padding', () => {
		expect(wellNumberKey('MLM-071-INJ')).toBe('MLM-71');
		expect(wellNumberKey('MLM-71-CHP')).toBe('MLM-71');
		expect(wellNumberKey('EU-001-FM')).toBeNull();
	});

	it('pairs each injector with the sensor of the same number', () => {
		const m = matchCasingSensors(INJECTORS, METERS);
		expect(m.get('MLM-071-INJ')).toBe('MLM-071-CHP');
		expect(m.get('MLM-246-INJ')).toBe('MLM-246-CHP');
	});

	it('marks injectors with no sensor as none, and never links MLM-294-CHP to 204 until confirmed', () => {
		const m = matchCasingSensors(INJECTORS, METERS);
		expect(['MLM-239-INJ', 'MLM-241-INJ', 'MLM-244-INJ'].map((id) => m.get(id))).toEqual(['none', 'none', 'none']);
		expect(m.get('MLM-204-INJ')).toBe('unconfirmed');
		expect([...m.values()]).not.toContain('MLM-294-CHP');
	});

	it('gives the right message in place of a reading', () => {
		expect(casingSensorText({ casingSensor: 'none' })).toBe('No casing sensor');
		expect(casingSensorText({ casingSensor: 'unconfirmed' })).toBe('Sensor not confirmed');
		expect(casingSensorText({ casingSensor: 'MLM-071-CHP' })).toBeNull();
		expect(casingSensorText({})).toBeNull(); // producers
	});
});

describe('daily injection pressure', () => {
	it('averages good points per UTC day and skips Bad and other days', () => {
		const pts = [
			{ value: 800, timestamp: '2026-11-30 00:00:00', quality: 'Good' },
			{ value: 820, timestamp: '2026-11-30 23:59:00', quality: 'Good' },
			{ value: 0, timestamp: '2026-11-30 12:00:00', quality: 'Bad' },
			{ value: 900, timestamp: '2026-12-01 00:00:00', quality: 'Good' }
		];
		expect(dailyAverages(pts, new Set(['2026-11-30']))).toEqual([{ day: '2026-11-30', value: 810 }]);
	});

	it('splits unread days into windows of at most 7 consecutive days', () => {
		const days = lastCompleteDays('2026-12-02', 30);
		expect(days[0]).toBe('2026-11-02');
		expect(days.at(-1)).toBe('2026-12-01');
		const fresh = pressureWindows(days, []);
		expect(fresh.map((w) => w.days.length)).toEqual([7, 7, 7, 7, 2]);
		for (const w of fresh) expect(w.end - w.start).toBeLessThan(7 * 86_400_000);
		// Warm: only yesterday is missing → one one-day request.
		const warm = pressureWindows(days, days.slice(0, -1));
		expect(warm).toEqual([{ days: ['2026-12-01'], start: Date.parse('2026-12-01T00:00:00Z'), end: Date.parse('2026-12-02T00:00:00Z') - 1 }]);
		// A gap in the middle starts a new window.
		expect(pressureWindows(days, ['2026-11-05']).map((w) => w.days.length)).toEqual([3, 7, 7, 7, 5]);
		// Smaller windows for the sync, and never above Amplified's 7-day cap.
		expect(pressureWindows(days, [], 2).map((w) => w.days.length)).toEqual(Array(15).fill(2));
		expect(pressureWindows(days, [], 30).map((w) => w.days.length)).toEqual([7, 7, 7, 7, 2]);
	});

	it('re-reads days marked read that no injector has a value for', () => {
		const read = ['2026-11-30', '2026-12-01'];
		expect(trustedReadDays(read, [[], undefined])).toEqual([]);
		expect(trustedReadDays(read, [[{ day: '2026-12-01', value: 800 }], [{ day: '2026-11-30', value: null }]])).toEqual(['2026-12-01']);
	});

	it('keeps older days and drops days outside the window', () => {
		const keep = new Set(['2026-11-30', '2026-12-01']);
		const merged = mergeDays([{ day: '2026-10-01', value: 1 }, { day: '2026-11-30', value: 700 }], [{ day: '2026-12-01', value: 710 }], keep);
		expect(merged).toEqual([{ day: '2026-11-30', value: 700 }, { day: '2026-12-01', value: 710 }]);
	});

	it('fills the injector day Pressure column in Amplified mode', () => {
		const inj: LiveWell = {
			key: 'AMP-MLM-204-INJ',
			customerAssetId: 'MLM-204-INJ',
			amplifiedId: 5964,
			name: 'Myers Langlie Mattix Unit 204 Injector',
			leaseName: 'Myers Langlie Mattix Unit',
			link: null,
			linkNote: null,
			status: null,
			runtimeYesterday: null,
			tubingPressure: null,
			casingPressure: null,
			injectionPressure: 858.8,
			casingSensor: 'unconfirmed',
			lastConnection: null,
			tickets: [],
			daily: [{ day: '2026-12-01', value: 9000 }],
			pressureDaily: [{ day: '2026-12-01', value: 840.6 }]
		};
		const s: LiveSnapshot = {
			syncedAt: '2026-12-02T15:00:00Z',
			wells: { [inj.key]: inj },
			leases: [{ customerAssetId: 'MLM', name: 'MLM', area: 'mlmu', days: [{ day: '2026-11-30', oil: 1, water: 1 }, { day: '2026-12-01', oil: 1, water: 1 }] }],
			notLinked: {},
			warnings: []
		};
		const asset = opsFromAmplified(s).assets.find((a) => a.key === inj.key)!;
		expect(asset.days.map((d) => d.pressure)).toEqual([null, 840.6]);
	});
});
