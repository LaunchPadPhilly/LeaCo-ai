import { describe, expect, it } from 'vitest';
import type { FoundNotice } from '../../src/lib/leaco/issues/notices';
import { TestOutput, testInput, testIsFor, wellNotices, wellTests, type FileTest } from '../../src/lib/leaco/wells/tests';

const file = (id: string) => ({ id, name: `${id}.pdf` });
const t = (over: Partial<FileTest>): FileTest => ({
	type: 'mit',
	date: '2025-09-18',
	result: 'unknown',
	why: 'x',
	readings: null,
	well: null,
	file: file('a'),
	...over
});

describe('wellTests', () => {
	it('takes the newest dated test of each type, bradenhead first', () => {
		const out = wellTests([
			t({ type: 'mit', date: '2024-09-01', result: 'passed', file: file('old') }),
			t({ type: 'mit', date: '2025-09-18', result: 'failed', file: file('new') }),
			t({ type: 'bradenhead', date: '2025-09-18', result: 'passed', file: file('bh') })
		]);
		expect(out.latest.map((x) => [x.type, x.date, x.result])).toEqual([
			['bradenhead', '2025-09-18', 'passed'],
			['mit', '2025-09-18', 'failed']
		]);
		expect(out.history).toHaveLength(3);
	});

	it('merges copies of one test and lists each file once', () => {
		const out = wellTests([
			t({ result: 'failed', file: file('form') }),
			t({ result: 'failed', file: file('copy'), readings: 'Tubing 650 psi' }),
			t({ result: 'failed', file: file('form') })
		]);
		expect(out.history).toHaveLength(1);
		expect(out.history[0].files.map((f) => f.id)).toEqual(['form', 'copy']);
		expect(out.history[0].readings).toBe('Tubing 650 psi');
	});

	it('drops an "unknown" when the same test that day has a result (e.g. the chart beside the form)', () => {
		const out = wellTests([t({ result: 'unknown', file: file('chart') }), t({ result: 'failed', file: file('form') })]);
		expect(out.history.map((x) => x.result)).toEqual(['failed']);
	});

	it('keeps undated tests in the history but never as the latest', () => {
		const out = wellTests([t({ date: null, result: 'passed' })]);
		expect(out.latest).toEqual([]);
		expect(out.history).toHaveLength(1);
	});

	it('lists a failure before a pass on the same day', () => {
		const out = wellTests([t({ result: 'passed', file: file('retest') }), t({ result: 'failed', file: file('first') })]);
		expect(out.history.map((x) => x.result)).toEqual(['failed', 'passed']);
	});
});

describe('testIsFor', () => {
	const names = (text: string) => (/RYU 9|#009/.test(text) ? ['RYU-9'] : /RYU 10/.test(text) ? ['RYU-10'] : []);

	it('keeps every test of a file about one well', () => {
		expect(testIsFor({ well: 'something else' }, 'RYU-9', ['RYU-9'], names)).toBe(true);
	});

	it('keeps a test on the page of the well it names when a file is about several', () => {
		expect(testIsFor({ well: 'Rhodes Yates Unit #009' }, 'RYU-9', ['RYU-9', 'RYU-10'], names)).toBe(true);
		expect(testIsFor({ well: 'Rhodes Yates Unit #009' }, 'RYU-10', ['RYU-9', 'RYU-10'], names)).toBe(false);
	});

	it('drops a test of a several-well file that names no known well', () => {
		expect(testIsFor({ well: 'garbled' }, 'RYU-9', ['RYU-9', 'RYU-10'], names)).toBe(false);
	});
});

describe('TestOutput', () => {
	it('drops a date that is not a real day and blanks empty strings', () => {
		const parsed = TestOutput.parse({
			tests: [{ type: 'bradenhead', date: '9/18/2025', result: 'passed', why: 'BHT-OK', readings: '', well: ' ' }]
		});
		expect(parsed.tests[0]).toMatchObject({ date: null, readings: null, well: null });
	});

	it('rejects an unknown result', () => {
		expect(TestOutput.safeParse({ tests: [{ type: 'mit', date: null, result: 'ok', why: '', readings: null, well: null }] }).success).toBe(false);
	});
});

describe('testInput', () => {
	it('starts with the path, so the folder name can tell the result', () => {
		const text = testInput({ path: 'Tests/Unsuccessful/RYU 9 MIT.pdf' }, [{ n: 1, text: 'Mechanical Integrity Test' }]);
		expect(text.startsWith('File path (folders and name): Tests/Unsuccessful/RYU 9 MIT.pdf')).toBe(true);
		expect(text).toContain('[Page 1]\nMechanical Integrity Test');
	});

	it('stops at the budget but always gives part of the first page', () => {
		const text = testInput({ path: 'p' }, [
			{ n: 1, text: 'a'.repeat(50) },
			{ n: 2, text: 'b'.repeat(50) }
		], 20);
		expect(text).toContain('a'.repeat(20));
		expect(text).not.toContain('b');
	});
});

describe('wellNotices', () => {
	const found = (inspection: string, key: string | null, inspected: string, due: string): FoundNotice => ({
		notice: {
			inspection,
			inspected,
			api: '30-025-12059',
			wellName: 'RHODES YATES UNIT #009',
			violations: [{ number: 'cX0000000001', title: 'Failed MIT', due, remark: 'SHUT IN' }]
		},
		file: `${inspection}.pdf`,
		well: key ? { key, name: 'RYU 9', property: null } : null
	});
	const now = Date.parse('2026-01-15T12:00:00Z');

	it('lists the well’s notices newest first, once each, with answered and overdue', () => {
		const out = wellNotices(
			[
				found('iA0000000001', 'RYU-9', '2025-09-18', '2025-12-17'),
				found('iA0000000002', 'RYU-9', '2025-10-01', '2026-02-01'),
				found('iA0000000001', 'RYU-9', '2025-09-18', '2025-12-17'),
				found('iA0000000003', 'RYU-10', '2025-10-01', '2025-11-01')
			],
			new Set(['iA0000000002']),
			'RYU-9',
			now
		);
		expect(out.map((n) => [n.inspection, n.answered])).toEqual([
			['iA0000000002', true],
			['iA0000000001', false]
		]);
		expect(out[1].violations[0].overdue).toBe(true);
		expect(out[0].violations[0].overdue).toBe(false);
	});

	it('never marks an answered notice overdue', () => {
		const out = wellNotices([found('iA0000000001', 'RYU-9', '2025-09-18', '2025-12-17')], new Set(['iA0000000001']), 'RYU-9', now);
		expect(out[0].violations[0].overdue).toBe(false);
	});
});
