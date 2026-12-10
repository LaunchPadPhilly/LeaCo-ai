import { describe, expect, it } from 'vitest';
import { SummaryOutput, summaryInput, summaryVersion } from '../../src/lib/leaco/documents/summary';

const doc = { name: 'Example notice.eml', folder: 'Example/Notices', kind: 'MSG', pageCount: 3, email: { subject: 'Example subject', from: 'State office', sentAt: '2026-03-10T21:00:00.000Z' } };

describe('summaryInput', () => {
	it('heads the text with the file name, folder, kind and email headers, then every part', () => {
		const r = summaryInput(doc, [
			{ n: 1, text: 'First part.' },
			{ n: 2, text: '  ' },
			{ n: 3, text: 'Third part.' }
		]);
		expect(r.pagesRead).toBe(3);
		expect(r.text).toContain('File name: Example notice.eml');
		expect(r.text).toContain('Folder: Example/Notices');
		expect(r.text).toContain('Kind: email');
		expect(r.text).toContain('Email subject: Example subject');
		expect(r.text).toContain('[Part 1]\nFirst part.');
		expect(r.text).toContain('[Part 3]\nThird part.');
		expect(r.text).not.toContain('[Part 2]');
		expect(r.text).not.toContain('Only the first');
	});

	it('reads a long file from the start and says how much was included', () => {
		const pages = [1, 2, 3, 4].map((n) => ({ n, text: 'x'.repeat(40) }));
		const r = summaryInput({ ...doc, kind: 'PDF', pageCount: 4, email: null }, pages, 100);
		expect(r.pagesRead).toBe(2);
		expect(r.text).toContain('Only the first 2 of 4 parts are included.');
		expect(r.text).not.toContain('Email');
	});

	it('gives part of the first page when even that is over the budget', () => {
		const r = summaryInput({ ...doc, pageCount: 1 }, [{ n: 1, text: 'y'.repeat(500) }], 100);
		expect(r.pagesRead).toBe(1);
		expect(r.text).toContain(`[Part 1]\n${'y'.repeat(100)}`);
		expect(r.text).not.toContain('y'.repeat(101));
	});
});

describe('SummaryOutput', () => {
	it('keeps at most 8 facts and drops empty ones', () => {
		const out = SummaryOutput.parse({ summary: ' A notice. ', facts: ['', ...Array.from({ length: 10 }, (_, i) => `Fact ${i}: v`)] });
		expect(out.summary).toBe('A notice.');
		expect(out.facts).toHaveLength(8);
		expect(out.facts[0]).toBe('Fact 0: v');
	});

	it('rejects an empty summary', () => {
		expect(SummaryOutput.safeParse({ summary: ' ', facts: [] }).success).toBe(false);
	});
});

describe('summaryVersion', () => {
	it('is the content hash, or the last change time when there is none', () => {
		expect(summaryVersion({ contentHash: 'abc', updatedAt: new Date(0) })).toBe('abc');
		expect(summaryVersion({ contentHash: null, updatedAt: new Date('2026-12-10T00:00:00Z') })).toBe('t:2026-12-10T00:00:00.000Z');
	});
});
