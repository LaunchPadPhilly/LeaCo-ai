import { describe, expect, it } from 'vitest';
import { mitDue, wellTests, type FileTest } from '../../src/lib/leaco/wells/tests';
import { currentLimit, overLimit, PermitOutput, permitInput, type FileLimit } from '../../src/lib/leaco/wells/permits';
import { mitConditions, permitConditions } from '../../src/lib/leaco/issues/stateTests';
import { planReconcile } from '../../src/lib/leaco/issues/reconcile';
import { defaultRules } from '../../src/lib/leaco/issues/rules';

const NOW = Date.parse('2026-12-11T15:00:00Z');
const file = { id: 'f1', name: 'MIT chart.pdf' };
const mit = (date: string | null, result: FileTest['result'] = 'passed'): FileTest => ({ type: 'mit', date, result, why: '', readings: null, well: null, file });

describe('mitDue', () => {
	it('is five years after the newest MIT', () => {
		const d = mitDue(wellTests([mit('2023-03-01'), mit('2018-02-01')]), NOW);
		expect(d).toMatchObject({ state: 'ok', last: '2023-03-01', due: '2028-03-01' });
	});
	it('flags one due within the window, and one past due', () => {
		expect(mitDue(wellTests([mit('2021-12-31')]), NOW)).toMatchObject({ state: 'soon', due: '2026-12-31', days: 20 });
		expect(mitDue(wellTests([mit('2021-12-31')]), NOW, 10)).toMatchObject({ state: 'ok' });
		expect(mitDue(wellTests([mit('2021-12-01')]), NOW)).toMatchObject({ state: 'overdue', due: '2026-12-01', days: -10 });
	});
	it('says a failed latest MIT needs a retest rather than giving a date', () => {
		expect(mitDue(wellTests([mit('2025-11-20', 'failed'), mit('2020-05-01')]), NOW)).toMatchObject({ state: 'failed', last: '2025-11-20' });
	});
	it('counts a test whose result is not in the file, and ignores bradenhead tests and undated MITs', () => {
		expect(mitDue(wellTests([mit('2022-06-01', 'unknown')]), NOW)).toMatchObject({ state: 'ok', result: 'unknown', due: '2027-06-01' });
		const bht: FileTest = { ...mit('2026-01-01'), type: 'bradenhead' };
		expect(mitDue(wellTests([bht, mit(null)]), NOW)).toEqual({ state: 'none' });
	});
	it('keeps Feb 29 in February', () => {
		expect(mitDue(wellTests([mit('2024-02-29')]), NOW)).toMatchObject({ due: '2029-02-28' });
	});
});

describe('MIT issues', () => {
	const w = { key: 'MLM-204', name: 'MLMU 204', property: 'Myers Langlie Mattix' };
	it('opens for soon, overdue and failed; not for on-schedule or none', () => {
		const due = new Map([
			['A', mitDue(wellTests([mit('2021-12-31')]), NOW)],
			['B', mitDue(wellTests([mit('2020-01-01')]), NOW)],
			['C', mitDue(wellTests([mit('2026-01-01', 'failed')]), NOW)],
			['D', mitDue(wellTests([mit('2025-01-01')]), NOW)],
			['E', mitDue(wellTests([]), NOW)]
		]);
		const out = mitConditions(['A', 'B', 'C', 'D', 'E'].map((key) => ({ ...w, key })), due, 30);
		expect(out.map((c) => c.assetKey)).toEqual(['A', 'B', 'C']);
		expect(out[0].detail).toBe('5-year MIT due Dec 31, 2026, in 20 days; last tested Dec 31, 2021');
		expect(out[1].detail).toMatch(/^5-year MIT was due Jan 1, 2025, overdue by \d+ days/);
		expect(out[2].detail).toMatch(/^Last MIT failed on Jan 1, 2026/);
		expect(out.every((c) => c.kind === 'MIT_DUE')).toBe(true);
	});
	it('stays open when the injector goes dormant, as state notices do', () => {
		const existing = [{ id: 'i1', assetKey: 'A', kind: 'MIT_DUE' as const, status: 'OPEN' as const, firstSeenAt: new Date(NOW - 86_400_000), returnOn: null }];
		const plan = planReconcile(existing, { conditions: [], observed: ['MIT_DUE'], dormant: [{ assetKey: 'A', days: 30 }] }, defaultRules(), NOW);
		expect(plan.retire).toEqual([]);
	});
});

const limit = (maxPsi: number, date: string | null, order: string | null = null): FileLimit => ({ well: 'MLMU #204', maxPsi, basis: null, order, date, file: null });

describe('permit limits', () => {
	it('takes the newest dated order, and the lowest undated one only when none is dated', () => {
		expect(currentLimit([limit(700, '2001-05-01'), limit(900, '2015-08-20', 'IPI-400'), limit(500, null)])).toMatchObject({ maxPsi: 900, order: 'IPI-400' });
		expect(currentLimit([limit(800, null), limit(650, null)])).toMatchObject({ maxPsi: 650 });
		expect(currentLimit([])).toBeNull();
	});
	it('compares the latest daily average, falling back to the current reading', () => {
		const w = { injectionPressure: 1200, pressureDaily: [{ day: '2026-12-09', value: 600 }, { day: '2026-12-10', value: 870 }, { day: '2026-12-11', value: null }] };
		expect(overLimit(w, { maxPsi: 900, order: 'WFX-12' })).toMatchObject({ psi: 870, share: 97, day: '2026-12-10' });
		expect(overLimit(w, { maxPsi: 900, order: 'WFX-12' })?.detail).toBe('averaged 870 psi on Dec 10, 97% of its permitted 900 psi (WFX-12)');
		expect(overLimit(w, { maxPsi: 1000, order: null })).toBeNull();
		expect(overLimit({ injectionPressure: 950 }, { maxPsi: 900, order: null })?.detail).toBe('reads 950 psi, above its permitted 900 psi');
		expect(overLimit({ injectionPressure: null }, { maxPsi: 900, order: null })).toBeNull();
	});
	it('opens an issue only for injectors with a limit on file', () => {
		const ref = { name: 'MLMU 204', property: null };
		const out = permitConditions(
			[
				{ key: 'A', ...ref, injectionPressure: 890 },
				{ key: 'B', ...ref, injectionPressure: 2000 }
			],
			new Map([['A', limit(900, '2015-08-20')]]),
			95
		);
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ assetKey: 'A', kind: 'OVER_PERMIT' });
	});
	it('checks what Claude returns', () => {
		const ok = PermitOutput.safeParse({ limits: [{ well: ' MLMU #204 ', maxPsi: 724, basis: '0.2 psi/ft to 3,620 ft', order: 'WFX-1', date: '2015-08-20' }] });
		expect(ok.success && ok.data.limits[0]).toMatchObject({ well: 'MLMU #204', maxPsi: 724 });
		expect(PermitOutput.safeParse({ limits: [{ well: 'X', maxPsi: -5, basis: null, order: null, date: null }] }).success).toBe(false);
		const badDate = PermitOutput.parse({ limits: [{ well: 'X', maxPsi: 700, basis: '', order: '', date: 'Aug 2015' }] });
		expect(badDate.limits[0]).toMatchObject({ basis: null, order: null, date: null });
	});
	it('cuts a long file at the budget', () => {
		const input = permitInput({ path: 'a/b.pdf' }, [{ n: 1, text: 'x'.repeat(30) }, { n: 2, text: 'y'.repeat(30) }], 40);
		expect(input).toContain('[Page 2]\n' + 'y'.repeat(10));
		expect(input).not.toContain('y'.repeat(11));
	});
});
