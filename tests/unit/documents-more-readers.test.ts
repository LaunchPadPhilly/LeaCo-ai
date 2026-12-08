import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { decodeXml, extract, kindOf, slideText } from '../../src/lib/server/documents/extract.ts';
import { inScope, isExcluded, parseSyncScope, planChanges } from '../../src/lib/server/documents/plan.ts';
import type { DropboxFile } from '../../src/lib/server/dropbox/client.ts';

describe('kinds for the added readers', () => {
	it('reads .doc as Word, .eml as email, .xls/.xlsb as spreadsheets and .pptx as slides', () => {
		expect(kindOf('C-103 Form.doc')).toBe('DOCX');
		expect(kindOf('Pre Enforcement Notification.EML')).toBe('MSG');
		expect(kindOf('ProductionSummaryReport.xls')).toBe('SPREADSHEET');
		expect(kindOf('Injection.xlsb')).toBe('SPREADSHEET');
		expect(kindOf('Project Status.pptx')).toBe('PRESENTATION');
		expect(kindOf('old deck.ppt')).toBe('OTHER');
		expect(kindOf('IMG_0654.heic')).toBe('OTHER');
	});
});

describe('extract EML', () => {
	const csv = Buffer.from('well,psi\nRYU 9,410\n').toString('base64');
	const eml = [
		'From: "NMOCD Notices" <ocd.notices@example.com>',
		'To: Ops <ops@example.com>, Team: Ann <ann@example.com>, Bob <bob@example.com>;',
		'Cc: field@example.com',
		'Subject: Pre Enforcement Notification for iRZC0000000001',
		'Date: Tue, 14 Oct 2025 15:04:05 -0600',
		'MIME-Version: 1.0',
		'Content-Type: multipart/mixed; boundary="b1"',
		'',
		'--b1',
		'Content-Type: text/plain; charset=utf-8',
		'',
		'A sign is missing at RYU 9. Correct within 30 days.',
		'--b1',
		'Content-Type: text/csv; name="readings.csv"',
		'Content-Disposition: attachment; filename="readings.csv"',
		'Content-Transfer-Encoding: base64',
		'',
		csv,
		'--b1',
		'Content-Type: image/png; name="photo.png"',
		'Content-Disposition: attachment; filename="photo.png"',
		'Content-Transfer-Encoding: base64',
		'',
		'iVBORw0KGgo=',
		'--b1--',
		''
	].join('\r\n');

	it('stores the header, body and attachment names, and returns readable attachments', async () => {
		const result = await extract('MSG', 'notice.eml', strToU8(eml));
		expect(result.status).toBe('OK');
		const page = result.pages[0];
		expect(page).toContain('Subject: Pre Enforcement Notification for iRZC0000000001');
		expect(page).toContain('From: NMOCD Notices <ocd.notices@example.com>');
		expect(page).toContain('To: Ops <ops@example.com>; Ann <ann@example.com>; Bob <bob@example.com>');
		expect(page).toContain('Sent: 2025-10-14T21:04:05.000Z');
		expect(page).toContain('Attachments: readings.csv; photo.png');
		expect(page).toContain('A sign is missing at RYU 9.');
		expect(result.meta?.cc).toEqual(['field@example.com']);
		expect(result.attachments?.map((a) => a.name)).toEqual(['readings.csv']);
		expect(new TextDecoder().decode(result.attachments![0].bytes)).toContain('RYU 9,410');
	});
	it('reports a file that is not an email as NO_TEXT', async () => {
		const result = await extract('MSG', 'empty.eml', strToU8('\r\n'));
		expect(result.status).toBe('NO_TEXT');
	});
});

describe('extract old Excel (.xls)', () => {
	it('reads every sheet with its name, dates as YYYY-MM-DD', async () => {
		const workbook = XLSX.utils.book_new();
		const tests = XLSX.utils.aoa_to_sheet([
			['Well', 'Tested', 'Result'],
			['RYU 9', 0, 'Pass']
		]);
		// A date cell as Excel stores it: a serial day number with a date format (2025-10-08).
		tests.B2 = { t: 'n', v: 45938, z: 'm/d/yy' };
		XLSX.utils.book_append_sheet(workbook, tests, 'BH-MIT');
		XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['note']]), 'Notes');
		const bytes = new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'biff8' }) as ArrayBuffer);
		const result = await extract('SPREADSHEET', 'tests.xls', bytes);
		expect(result.status).toBe('OK');
		expect(result.pages).toHaveLength(2);
		expect(result.pages[0]).toBe('[Sheet: BH-MIT]\nWell | Tested | Result\nRYU 9 | 2025-10-08 | Pass');
		expect(result.pages[1]).toBe('[Sheet: Notes]\nnote');
	});
});

describe('extract PPTX', () => {
	const slide = (body: string) =>
		`<?xml version="1.0"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>${body}</p:spTree></p:cSld></p:sld>`;
	const para = (...runs: string[]) => `<a:p>${runs.map((r) => `<a:r><a:t>${r}</a:t></a:r>`).join('')}</a:p>`;
	const deck = () =>
		zipSync({
			'ppt/presentation.xml': strToU8(
				'<?xml version="1.0"?><p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>'
			),
			'ppt/_rels/presentation.xml.rels': strToU8(
				'<?xml version="1.0"?><Relationships><Relationship Id="rId2" Type="slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="slide" Target="slides/slide2.xml"/></Relationships>'
			),
			// slide2.xml is shown first: presentation order wins over file numbers.
			'ppt/slides/slide2.xml': strToU8(slide(para('Max allowable ', 'injection pressure') + para('MLMU 204: 1,250 psi &amp; rising') + '<a:p><a:fld type="slidenum"><a:t>1</a:t></a:fld></a:p>')),
			'ppt/slides/_rels/slide2.xml.rels': strToU8('<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="../notesSlides/notesSlide7.xml"/></Relationships>'),
			'ppt/notesSlides/notesSlide7.xml': strToU8(slide(para('Confirm with NMOCD before quoting.'))),
			'ppt/slides/slide1.xml': strToU8(slide(para('Next steps'))),
			'ppt/media/image1.png': new Uint8Array(10)
		});

	it('returns one page per slide in presentation order, with speaker notes', async () => {
		const result = await extract('PRESENTATION', 'deck.pptx', deck());
		expect(result.status).toBe('OK');
		expect(result.pages).toEqual([
			'[Slide 1]\nMax allowable injection pressure\nMLMU 204: 1,250 psi & rising\nNotes:\nConfirm with NMOCD before quoting.',
			'[Slide 2]\nNext steps'
		]);
	});
	it('reports a deck of pictures only as NO_TEXT', async () => {
		const result = await extract('PRESENTATION', 'photos.pptx', zipSync({ 'ppt/slides/slide1.xml': strToU8(slide('')) }));
		expect(result.status).toBe('NO_TEXT');
	});
	it('decodes XML entities and drops fields', () => {
		expect(decodeXml('a &lt;b&gt; &amp;amp; &#233; &#x2013;')).toBe('a <b> &amp; é –');
		expect(slideText(slide(para('Slide ') + '<a:p><a:fld type="slidenum"><a:t>4</a:t></a:fld></a:p>'))).toBe('Slide');
	});
});

describe('excluded folders', () => {
	const scope = parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: '["Operations", "!Operations/W-9\'s", "! Operations/Receipts & Invoices/ ", "!HR"]' });
	it('parses "!" entries as exclusions', () => {
		expect(scope.includeFolders).toEqual(['operations']);
		expect(scope.excludeFolders).toEqual(["operations/w-9's", 'operations/receipts & invoices', 'hr']);
	});
	it('never reads an excluded folder, map files included', () => {
		expect(inScope('Operations/RYU/BH-MIT.pdf', scope)).toBe(true);
		expect(inScope("Operations/W-9's/Vendor.pdf", scope)).toBe(false);
		expect(inScope('Operations/Receipts & Invoices/Scans/Ace/r.pdf', scope)).toBe(false);
		expect(inScope('Operations/Receipts & Invoices/route.kmz', scope)).toBe(false);
		expect(inScope('Land/route.kmz', scope)).toBe(true);
		expect(isExcluded('HR/Resumes/a.pdf', scope)).toBe(true);
		expect(isExcluded('Operations/Receipts & Invoices.pdf', scope)).toBe(false);
	});
	it('with only exclusions, reads every other folder', () => {
		const only = parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: '["!HR"]' });
		expect(only.includeFolders).toEqual([]);
		expect(inScope('Engineering/x.pdf', only)).toBe(true);
		expect(inScope('HR/x.pdf', only)).toBe(false);
	});
	it('still rejects an empty list', () => {
		expect(() => parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: '["!", ""]' })).toThrow(/lists no folders/);
	});
	it('reads files stored as OTHER again once their type is read', () => {
		const file = (name: string): DropboxFile => ({ id: `id:${name}`, name, pathDisplay: `/LeaCo/${name}`, pathLower: `/leaco/${name.toLowerCase()}`, size: 1, contentHash: 'h1', serverModified: '' });
		const names = ['a.eml', 'b.doc', 'c.pptx', 'd.xls', 'e.heic'];
		const plan = planChanges(
			{ pathLower: '/leaco' },
			names.map(file),
			names.map((name, i) => ({ id: String(i), sourceFileId: `id:${name}`, path: name, contentHash: 'h1', status: 'ACTIVE' as const, kind: 'OTHER' }))
		);
		expect(plan.updated.map((p) => p.path)).toEqual(['a.eml', 'b.doc', 'c.pptx', 'd.xls']);
		expect(plan.unchanged.map((p) => p.path)).toEqual(['e.heic']);
	});
});
