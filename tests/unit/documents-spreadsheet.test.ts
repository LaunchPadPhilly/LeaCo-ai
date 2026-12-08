import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { columnIndex, excelDate, extract, isDateFormat, kindOf, sheetPages, sheetRows } from '../../src/lib/server/documents/extract.ts';
import { planChanges } from '../../src/lib/server/documents/plan.ts';
import type { DropboxFile } from '../../src/lib/server/dropbox/client.ts';

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const WORKBOOK = `<?xml version="1.0"?><workbook ${NS}><sheets>
	<sheet name="C-115 Oct" sheetId="1" r:id="rId1"/>
	<sheet name="Lookup" sheetId="2" state="hidden" r:id="rId2"/>
</sheets></workbook>`;
const RELS = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
	<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
	<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
	<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
const SHARED = `<?xml version="1.0"?><sst ${NS}><si><t>Well</t></si><si><t xml:space="preserve">Oil (bbl) </t></si><si><r><t>MLMU </t></r><r><t>204</t></r></si></sst>`;
// Style 0: general; style 1: built-in date (14); style 2: custom "yyyy-mm"; style 3: custom time "h:mm".
const STYLES = `<?xml version="1.0"?><styleSheet ${NS}>
	<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm"/><numFmt numFmtId="165" formatCode="h:mm"/></numFmts>
	<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>
</styleSheet>`;
const SHEET1 = `<?xml version="1.0"?><worksheet ${NS}><sheetData>
	<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Date</t></is></c></row>
	<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>51.6</v></c><c r="C2" s="1"><v>46351</v></c><c r="D2" t="b"><v>1</v></c></row>
	<row r="3"></row>
	<row r="4"><c r="A4" s="3"><v>0.5</v></c><c r="XFD4" t="inlineStr"><is><t>far right</t></is></c></row>
</sheetData></worksheet>`;
const SHEET2 = `<?xml version="1.0"?><worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hidden value</t></is></c></row></sheetData></worksheet>`;

const workbook = () =>
	zipSync({
		'xl/workbook.xml': strToU8(WORKBOOK),
		'xl/_rels/workbook.xml.rels': strToU8(RELS),
		'xl/sharedStrings.xml': strToU8(SHARED),
		'xl/styles.xml': strToU8(STYLES),
		'xl/worksheets/sheet1.xml': strToU8(SHEET1),
		'xl/worksheets/sheet2.xml': strToU8(SHEET2)
	});

describe('spreadsheet kind', () => {
	it('reads .xlsx, .xlsm and .csv as spreadsheets; old .xls and slides stay unsupported', () => {
		expect(kindOf('C-115 2026.10.xlsx')).toBe('SPREADSHEET');
		expect(kindOf('macro.XLSM')).toBe('SPREADSHEET');
		expect(kindOf('export.csv')).toBe('SPREADSHEET');
		expect(kindOf('old.xls')).toBe('OTHER');
		expect(kindOf('deck.pptx')).toBe('OTHER');
	});
});

describe('extract XLSX', () => {
	it('returns one page per sheet with the sheet name, shared, rich and inline strings, dates and booleans', async () => {
		const result = await extract('SPREADSHEET', 'C-115.xlsx', workbook());
		expect(result.status).toBe('OK');
		expect(result.pages).toHaveLength(2);
		const [first, second] = result.pages;
		expect(first.split('\n')[0]).toBe('[Sheet: C-115 Oct]');
		expect(first).toContain('Well | Oil (bbl) | Date');
		expect(first).toContain('MLMU 204 | 51.6 | 2026-11-25 | TRUE');
		expect(second).toBe('[Sheet: Lookup (hidden)]\nhidden value');
	});
	it('keeps a time-formatted number as a number and squeezes a far-right column', () => {
		const lines = sheetRows(SHEET1, ['Well', 'Oil (bbl)', 'MLMU 204'], new Set([1]));
		// Column XFD (16384) is squeezed to 20 empty cells after A.
		expect(lines[2]).toBe(['0.5', ...Array(20).fill(''), 'far right'].join(' | '));
		expect(lines).toHaveLength(3);
	});
	it('reports a zip that is not a workbook as NO_TEXT', async () => {
		const result = await extract('SPREADSHEET', 'x.xlsx', zipSync({ 'readme.txt': strToU8('hi') }));
		expect(result.status).toBe('NO_TEXT');
	});
	it('reads a CSV', async () => {
		const result = await extract('SPREADSHEET', 'export.csv', strToU8('\uFEFFwell,oil\r\nRYU 5,12\r\n\r\n'));
		expect(result.pages).toEqual(['[Sheet: CSV]\nwell,oil\nRYU 5,12']);
	});
});

describe('spreadsheet helpers', () => {
	it('turns cell references into column indexes', () => {
		expect(columnIndex('A1')).toBe(0);
		expect(columnIndex('Z9')).toBe(25);
		expect(columnIndex('AA10')).toBe(26);
		expect(columnIndex('XFD1')).toBe(16383);
	});
	it('recognises date formats and leaves numbers, money and times alone', () => {
		expect(isDateFormat('yyyy\\-mm')).toBe(true);
		expect(isDateFormat('m/d/yy')).toBe(true);
		expect(isDateFormat('[$-409]mmmm d, yyyy')).toBe(true);
		expect(isDateFormat('#,##0.00')).toBe(false);
		expect(isDateFormat('$#,##0_);[Red]($#,##0)')).toBe(false);
		expect(isDateFormat('h:mm')).toBe(false);
		expect(isDateFormat('mm:ss')).toBe(false);
		expect(isDateFormat('"Days" 0')).toBe(false);
	});
	it('converts Excel serial dates', () => {
		expect(excelDate(46351)).toBe('2026-11-25');
		expect(excelDate(46351.75)).toBe('2026-11-25 18:00');
		expect(excelDate(-1)).toBeNull();
	});
	it('splits a long sheet into pages that name the rows they hold', () => {
		const lines = Array.from({ length: 10 }, (_, i) => `row ${i + 1} ${'x'.repeat(20)}`);
		const pages = sheetPages('Big', lines, 80);
		expect(pages.length).toBeGreaterThan(1);
		expect(pages[0].split('\n')[0]).toBe('[Sheet: Big, rows 1–2]');
		expect(pages.at(-1)!.split('\n')[0]).toMatch(/^\[Sheet: Big, rows \d+–10\]$/);
		expect(pages.join('\n').match(/^row /gm)).toHaveLength(10);
	});
});

describe('planChanges and newly readable kinds', () => {
	const root = { pathLower: '/leaco' };
	const file = (name: string): DropboxFile => ({ id: `id:${name}`, name, pathDisplay: `/LeaCo/${name}`, pathLower: `/leaco/${name.toLowerCase()}`, size: 1, contentHash: 'h1', serverModified: '' });
	it('reads a stored spreadsheet again when it was stored as OTHER, even with the same content', () => {
		const plan = planChanges(root, [file('a.xlsx'), file('b.pptx'), file('c.xlsx')], [
			{ id: '1', sourceFileId: 'id:a.xlsx', path: 'a.xlsx', contentHash: 'h1', status: 'ACTIVE', kind: 'OTHER' },
			{ id: '2', sourceFileId: 'id:b.pptx', path: 'b.pptx', contentHash: 'h1', status: 'ACTIVE', kind: 'OTHER' },
			{ id: '3', sourceFileId: 'id:c.xlsx', path: 'c.xlsx', contentHash: 'h1', status: 'ACTIVE', kind: 'SPREADSHEET' }
		]);
		expect(plan.updated.map((p) => p.path)).toEqual(['a.xlsx']);
		expect(plan.unchanged.map((p) => p.path)).toEqual(['b.pptx', 'c.xlsx']);
	});
});
