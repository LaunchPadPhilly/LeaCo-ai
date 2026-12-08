import { describe, expect, it } from 'vitest';
import { DEFAULT_OCR_MAX_PAGES, linesToPages, ocrConfig } from '../../src/lib/server/documents/ocr.ts';
import { planChanges } from '../../src/lib/server/documents/plan.ts';
import type { DropboxFile } from '../../src/lib/server/dropbox/client.ts';

describe('ocrConfig', () => {
	it('is off without OCR_BUCKET', () => {
		expect(ocrConfig({})).toBeNull();
		expect(ocrConfig({ OCR_BUCKET: '  ' })).toBeNull();
	});
	it('reads the bucket, page cap and region', () => {
		expect(ocrConfig({ OCR_BUCKET: 'b', OCR_MAX_PAGES: '50', AWS_REGION: 'us-east-1' })).toEqual({ bucket: 'b', maxPages: 50, region: 'us-east-1' });
	});
	it('falls back to the default page cap for a missing or invalid value', () => {
		expect(ocrConfig({ OCR_BUCKET: 'b' })?.maxPages).toBe(DEFAULT_OCR_MAX_PAGES);
		expect(ocrConfig({ OCR_BUCKET: 'b', OCR_MAX_PAGES: '-3' })?.maxPages).toBe(DEFAULT_OCR_MAX_PAGES);
		expect(ocrConfig({ OCR_BUCKET: 'b', OCR_MAX_PAGES: 'lots' })?.maxPages).toBe(DEFAULT_OCR_MAX_PAGES);
	});
});

describe('linesToPages', () => {
	it('groups LINE blocks by page in order and ignores other blocks', () => {
		const pages = linesToPages(
			[
				{ BlockType: 'PAGE', Page: 1 },
				{ BlockType: 'LINE', Page: 1, Text: 'SALT WATER DISPOSAL AGREEMENT' },
				{ BlockType: 'WORD', Page: 1, Text: 'SALT' },
				{ BlockType: 'LINE', Page: 1, Text: 'Section 1' },
				{ BlockType: 'LINE', Page: 3, Text: 'Signed' }
			],
			3
		);
		expect(pages).toEqual(['SALT WATER DISPOSAL AGREEMENT\nSection 1', '', 'Signed']);
	});
	it('grows past the stated page count when Textract reports more pages', () => {
		expect(linesToPages([{ BlockType: 'LINE', Page: 2, Text: 'x' }], 1)).toEqual(['', 'x']);
	});
});

describe('planChanges and OCR', () => {
	const root = { pathLower: '/leaco' };
	const file = (name: string): DropboxFile => ({ id: `id:${name}`, name, pathDisplay: `/LeaCo/${name}`, pathLower: `/leaco/${name.toLowerCase()}`, size: 1, contentHash: 'h1', serverModified: '' });
	const files = [file('scan.pdf'), file('done.pdf'), file('text.pdf')];
	const existing = [
		{ id: '1', sourceFileId: 'id:scan.pdf', path: 'scan.pdf', contentHash: 'h1', status: 'ACTIVE' as const, kind: 'PDF', extraction: 'NO_TEXT', ocrAt: null },
		{ id: '2', sourceFileId: 'id:done.pdf', path: 'done.pdf', contentHash: 'h1', status: 'ACTIVE' as const, kind: 'PDF', extraction: 'NO_TEXT', ocrAt: new Date('2026-12-08') },
		{ id: '3', sourceFileId: 'id:text.pdf', path: 'text.pdf', contentHash: 'h1', status: 'ACTIVE' as const, kind: 'PDF', extraction: 'OK', ocrAt: null }
	];
	it('reads a scanned PDF again once OCR is available, but only one never put through OCR', () => {
		const plan = planChanges(root, files, existing, false, { retryScanned: true });
		expect(plan.updated.map((p) => p.path)).toEqual(['scan.pdf']);
		expect(plan.unchanged.map((p) => p.path)).toEqual(['done.pdf', 'text.pdf']);
	});
	it('leaves scanned PDFs alone without OCR', () => {
		const plan = planChanges(root, files, existing);
		expect(plan.updated).toEqual([]);
	});
});
