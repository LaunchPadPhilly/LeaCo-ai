import { describe, expect, it } from 'vitest';
import { BriefOutput, noticeBrief, noticeKey } from '../../src/lib/leaco/documents/brief';
import type { Notice } from '../../src/lib/leaco/issues/notices';

const sign: Notice = {
	inspection: 'iABC2617738065',
	inspected: '2026-06-26',
	api: '30-025-27379',
	wellName: 'MYERS LANGLIE MATTIX UNIT #029',
	violations: [{ number: 'cABC2617752088', title: '19.15.16.8 Sign on Wells Inaccurate Information', due: '2026-09-24', remark: 'FOOTAGE MISSING ON SIGN' }]
};

const two: Notice = {
	inspection: 'iABC2524637961',
	inspected: '2025-09-03',
	api: '30-025-12108',
	wellName: 'MARY E WILLS A FEDERAL #002',
	violations: [
		{ number: 'cABC1', title: '19.15.16.8 Sign on Wells Absent Well Identification Sign', due: '2025-12-02', remark: 'TOWN SHIP MISSING ON SIGN' },
		{ number: 'cABC2', title: '19.15.29 Releases Surface Leaks/Spills', due: '2025-12-02', remark: null }
	]
};

describe('noticeBrief', () => {
	it('says what was found, when it is due and whether it was answered', () => {
		expect(noticeBrief([sign], new Set(['iABC2617738065']))).toBe(
			'State inspection Jun 26, 2026: Footage missing on sign (Sign on Wells Inaccurate Information). Fix due Sep 24, 2026. Answered.'
		);
		expect(noticeBrief([sign], new Set())).toMatch(/Not answered yet\.$/);
	});

	it('lists every violation and gives one due date when they share it', () => {
		const text = noticeBrief([two], new Set());
		expect(text).toContain('Town ship missing on sign (Sign on Wells Absent Well Identification Sign); Releases Surface Leaks/Spills.');
		expect(text.match(/Fix due/g)).toHaveLength(1);
	});

	it('names the well when a letter covers several', () => {
		const text = noticeBrief([sign, two], new Set());
		expect(text).toContain('of Myers Langlie Mattix Unit #029:');
		expect(text).toContain('of Mary E Wills A Federal #002:');
	});

	it('keeps a long letter short', () => {
		const many = Array.from({ length: 5 }, (_, i) => ({ ...sign, inspection: `iABC000000000${i}` }));
		expect(noticeBrief(many, new Set())).toMatch(/And 2 more inspections\.$/);
	});

	it('matches copies of the same letter in any order', () => {
		expect(noticeKey([sign, two])).toBe(noticeKey([two, sign]));
	});
});

describe('BriefOutput', () => {
	it('takes a description and rejects an empty one', () => {
		expect(BriefOutput.safeParse({ description: ' A payment statement. ' }).data?.description).toBe('A payment statement.');
		expect(BriefOutput.safeParse({ description: ' ' }).success).toBe(false);
	});
});
