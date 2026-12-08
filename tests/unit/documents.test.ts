import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { cleanText, extract, KML_MAX_BYTES, kindOf, parseKml, stripHtml } from '../../src/lib/server/documents/extract.ts';
import { DEFAULT_MAX_FILE_MB, folderOf, ingestOrder, inScope, parseSyncScope, planChanges, relativePath, toSections, type ExistingDocument } from '../../src/lib/server/documents/plan.ts';
import type { DropboxFile } from '../../src/lib/server/dropbox/client.ts';

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Lease map</name>
    <Folder>
      <name>Wells</name>
      <Placemark>
        <name>MLMU 139</name>
        <description><![CDATA[<b>Producer</b><br/>Spud 1962]]></description>
        <Point><coordinates>-103.123456,32.654321,0</coordinates></Point>
      </Placemark>
      <Folder>
        <name>Injectors</name>
        <Placemark>
          <name>MLMU 204 Injector</name>
          <ExtendedData><Data name="API"><value>30-025-12345</value></Data></ExtendedData>
          <Point><coordinates>-103.2,32.7</coordinates></Point>
        </Placemark>
      </Folder>
    </Folder>
    <Placemark>
      <name>Flowline</name>
      <LineString><coordinates>-103.1,32.6,0 -103.15,32.65,0 -103.2,32.7,0</coordinates></LineString>
    </Placemark>
    <Placemark><name>No geometry</name></Placemark>
  </Document>
</kml>`;

describe('kindOf', () => {
	it('maps the supported extensions, case-insensitively', () => {
		expect(kindOf('Report.PDF')).toBe('PDF');
		expect(kindOf('a.docx')).toBe('DOCX');
		expect(kindOf('mail.msg')).toBe('MSG');
		expect(kindOf('map.kmz')).toBe('KMZ');
		expect(kindOf('map.kml')).toBe('KMZ');
		expect(kindOf('sheet.xlsx')).toBe('SPREADSHEET');
		expect(kindOf('deck.pptx')).toBe('PRESENTATION');
		expect(kindOf('noextension')).toBe('OTHER');
	});
});

describe('text cleaning', () => {
	it('removes NUL characters Postgres cannot store and collapses blank space', () => {
		expect(cleanText('a\u0000b  \t c\r\n\r\n\r\n\r\nd ')).toBe('ab c\n\nd');
	});
	it('strips HTML to text', () => {
		expect(cleanText(stripHtml('<p>Hello&nbsp;<b>world</b></p><script>x()</script>'))).toBe('Hello world');
	});
});

describe('parseKml', () => {
	const places = parseKml(KML);
	const byName = (name: string) => places.find((p) => p.name === name)!;

	it('returns every placemark with coordinates, skipping ones without geometry', () => {
		expect(places.map((p) => p.name).sort()).toEqual(['Flowline', 'MLMU 139', 'MLMU 204 Injector']);
	});
	it('reads latitude and longitude in the right order', () => {
		expect(byName('MLMU 139')).toMatchObject({ latitude: 32.654321, longitude: -103.123456, geometryType: 'Point', coordinates: null });
	});
	it('records the nested KML folder path and strips HTML from descriptions', () => {
		expect(byName('MLMU 139').kmlFolder).toBe('Wells');
		expect(byName('MLMU 139').description).toBe('Producer\nSpud 1962');
		expect(byName('MLMU 204 Injector').kmlFolder).toBe('Wells/Injectors');
		expect(byName('MLMU 204 Injector').description).toBe('API: 30-025-12345');
		expect(byName('Flowline').kmlFolder).toBeNull();
	});
	it('keeps every vertex of a line and uses the first as the representative point', () => {
		expect(byName('Flowline')).toMatchObject({ geometryType: 'LineString', latitude: 32.6, longitude: -103.1 });
		expect(byName('Flowline').coordinates).toHaveLength(3);
	});
	it('keeps every part of a MultiGeometry placemark, one place per part', () => {
		const multi = parseKml(`<kml><Document>
		  <Placemark><name>SWD #1</name><MultiGeometry>
		    <Point><coordinates>-103.21,31.99</coordinates></Point>
		    <Polygon><outerBoundaryIs><LinearRing><coordinates>-103.211,31.989 -103.209,31.989 -103.209,31.991 -103.211,31.989</coordinates></LinearRing></outerBoundaryIs></Polygon>
		  </MultiGeometry></Placemark>
		  <Placemark><name>Route</name><MultiGeometry>
		    <LineString><coordinates>-103.1,32.1 -103.2,32.2</coordinates></LineString>
		    <LineString><coordinates>-103.3,32.3 -103.4,32.4</coordinates></LineString>
		    <LineString><coordinates></coordinates></LineString>
		  </MultiGeometry></Placemark>
		</Document></kml>`);
		expect(multi.map((p) => [p.name, p.geometryType])).toEqual([
			['SWD #1', 'Point'],
			['SWD #1', 'Polygon'],
			['Route', 'LineString'],
			['Route', 'LineString']
		]);
		expect(multi[1].coordinates).toHaveLength(4);
		expect(multi[3]).toMatchObject({ latitude: 32.3, longitude: -103.3 });
	});
});

describe('extract KMZ', () => {
	it('reads doc.kml from inside a KMZ archive and makes the pins searchable text', async () => {
		const kmz = zipSync({ 'files/icon.png': new Uint8Array([1, 2, 3]), 'doc.kml': strToU8(KML) });
		const result = await extract('KMZ', 'Lease map.kmz', kmz);
		expect(result.status).toBe('OK');
		expect(result.places).toHaveLength(3);
		expect(result.pages[0]).toContain('MLMU 204 Injector');
		expect(result.pages[0]).toContain('32.700000, -103.200000');
	});
	it('reports a KMZ with no KML inside as NO_TEXT rather than failing', async () => {
		const result = await extract('KMZ', 'empty.kmz', zipSync({ 'readme.txt': strToU8('hi') }));
		expect(result.status).toBe('NO_TEXT');
	});
	it('records a KMZ whose KML is too large as not read, without inflating it', async () => {
		const huge = new Uint8Array(KML_MAX_BYTES + 1).fill(32); // spaces: compresses to a few KB
		const kmz = zipSync({ 'doc.kml': huge }, { level: 1 });
		expect(kmz.length).toBeLessThan(1_048_576);
		const result = await extract('KMZ', 'County parcels.kmz', kmz);
		expect(result.status).toBe('UNSUPPORTED');
		expect(result.note).toContain('MB of KML');
	});
	it('marks unsupported types without reading them', async () => {
		expect((await extract('OTHER', 'a.ppt', new Uint8Array())).status).toBe('UNSUPPORTED');
	});
});

const root = { pathLower: '/leaco - oncor' };

function file(id: string, pathDisplay: string, contentHash = 'h1'): DropboxFile {
	return { id, name: pathDisplay.split('/').pop()!, pathDisplay, pathLower: pathDisplay.toLowerCase(), size: 10, contentHash, serverModified: '2026-11-20T00:00:00Z' };
}

function doc(sourceFileId: string, path: string, contentHash = 'h1', status: ExistingDocument['status'] = 'ACTIVE'): ExistingDocument {
	return { id: `doc-${sourceFileId}`, sourceFileId, path, contentHash, status };
}

describe('paths', () => {
	it('makes paths relative to the root folder, keeping display case', () => {
		expect(relativePath(root, file('id:1', '/LeaCo - Oncor/Daily Reports/Nov 20.pdf'))).toBe('Daily Reports/Nov 20.pdf');
	});
	it('gives the folder part, empty at the root', () => {
		expect(folderOf('Daily Reports/2026/Nov 20.pdf')).toBe('Daily Reports/2026');
		expect(folderOf('top.pdf')).toBe('');
	});
});

describe('planChanges', () => {
	const files = [
		file('id:new', '/LeaCo - Oncor/XRI/new.pdf'),
		file('id:changed', '/LeaCo - Oncor/Oncor/contract.pdf', 'h2'),
		file('id:moved', '/LeaCo - Oncor/OneOk/renamed.docx'),
		file('id:same', '/LeaCo - Oncor/Daily Reports/a.pdf'),
		file('id:back', '/LeaCo - Oncor/Daily Reports/b.pdf')
	];
	const existing = [
		doc('id:changed', 'Oncor/contract.pdf', 'h1'),
		doc('id:moved', 'OneOk/old name.docx'),
		doc('id:same', 'Daily Reports/a.pdf'),
		doc('id:gone', 'RRR Grazing Lease/lease.pdf'),
		doc('id:back', 'Daily Reports/b.pdf', 'h1', 'REMOVED'),
		doc('id:already-removed', 'x.pdf', 'h1', 'REMOVED')
	];

	it('sorts each file into exactly one bucket', () => {
		const plan = planChanges(root, files, existing);
		expect(plan.added.map((p) => p.file.id)).toEqual(['id:new', 'id:back']);
		expect(plan.updated.map((p) => p.file.id)).toEqual(['id:changed']);
		expect(plan.moved.map((p) => p.path)).toEqual(['OneOk/renamed.docx']);
		expect(plan.unchanged.map((p) => p.file.id)).toEqual(['id:same']);
		expect(plan.removed.map((d) => d.sourceFileId)).toEqual(['id:gone']);
	});
	it('re-reads every present file with force', () => {
		const plan = planChanges(root, files, existing, true);
		expect(plan.updated.map((p) => p.file.id).sort()).toEqual(['id:changed', 'id:moved', 'id:same']);
		expect(plan.unchanged).toHaveLength(0);
	});
});

describe('toSections', () => {
	it('leaves short text as one section', () => {
		expect(toSections('short', 100)).toEqual(['short']);
	});
	it('splits at paragraph boundaries without losing text', () => {
		const paragraphs = Array.from({ length: 10 }, (_, i) => `paragraph ${i} `.repeat(5).trim());
		const sections = toSections(paragraphs.join('\n\n'), 200);
		expect(sections.length).toBeGreaterThan(1);
		expect(sections.every((s) => s.length <= 200)).toBe(true);
		expect(sections.join('\n\n')).toBe(paragraphs.join('\n\n'));
	});
	it('hard-splits a single paragraph longer than the limit', () => {
		expect(toSections('x'.repeat(450), 200).map((s) => s.length)).toEqual([200, 200, 50]);
	});
});

describe('sync scope', () => {
	it('reads every folder with the default size cap when nothing is set', () => {
		const scope = parseSyncScope({});
		expect(scope.includeFolders).toEqual([]);
		expect(scope.maxFileBytes).toBe(DEFAULT_MAX_FILE_MB * 1_048_576);
		expect(inScope('Accounting/2026/invoice.pdf', scope)).toBe(true);
	});

	it('includes only listed folders, matching whole folder names case-insensitively', () => {
		const scope = parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: JSON.stringify(['Engineering', '/Customers Strategic Partners/XRI/', 'Launchpad\\Daily Reports']) });
		expect(scope.includeFolders).toEqual(['engineering', 'customers strategic partners/xri', 'launchpad/daily reports']);
		expect(inScope('Engineering/Injection Wells/MLMU 204.pdf', scope)).toBe(true);
		expect(inScope('engineering/Well Files/a.docx', scope)).toBe(true);
		expect(inScope('Customers Strategic Partners/XRI/Diligence/a.pdf', scope)).toBe(true);
		expect(inScope('Launchpad/Daily Reports/2026-12-01.pdf', scope)).toBe(true);
		// Not a prefix of a different folder name, and not the parent of a listed subfolder.
		expect(inScope('Engineering Archive/a.pdf', scope)).toBe(false);
		expect(inScope('Customers Strategic Partners/EOG/contract.pdf', scope)).toBe(false);
		expect(inScope('Accounting/invoice.pdf', scope)).toBe(false);
		// A file directly in a listed folder's parent is out.
		expect(inScope('Engineering', scope)).toBe(false);
	});

	it('always includes map files, wherever they are', () => {
		const scope = parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: '["Engineering"]' });
		expect(inScope('Customers Strategic Partners/EOG/acreage.kmz', scope)).toBe(true);
		expect(inScope('Acquisitions/Pilot Water/From Pilot/route.KML', scope)).toBe(true);
		expect(inScope('Acquisitions/Pilot Water/From Pilot/route.pdf', scope)).toBe(false);
	});

	it('takes a size cap in megabytes', () => {
		expect(parseSyncScope({ DOCUMENTS_MAX_FILE_MB: '10' }).maxFileBytes).toBe(10 * 1_048_576);
		expect(parseSyncScope({ DOCUMENTS_MAX_FILE_MB: ' 0.5 ' }).maxFileBytes).toBe(524_288);
	});

	it('refuses malformed settings instead of falling back to everything', () => {
		expect(() => parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: 'Engineering,Land' })).toThrow(/JSON array/);
		expect(() => parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: '{"a":1}' })).toThrow(/array of strings/);
		expect(() => parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: '["", "/"]' })).toThrow(/no folders/);
		expect(() => parseSyncScope({ DOCUMENTS_MAX_FILE_MB: 'lots' })).toThrow(/positive number/);
		expect(() => parseSyncScope({ DOCUMENTS_MAX_FILE_MB: '0' })).toThrow(/positive number/);
	});

	it('marks stored files that fall out of scope as removed', () => {
		const root = { pathLower: '/leaco' };
		const file = (id: string, path: string): DropboxFile => ({ id, name: path.split('/').pop()!, pathDisplay: `/LeaCo/${path}`, pathLower: `/leaco/${path.toLowerCase()}`, size: 1, contentHash: 'h', serverModified: '' });
		const listed = [file('id:1', 'Engineering/a.pdf'), file('id:2', 'Accounting/b.pdf')];
		const existing: ExistingDocument[] = [
			{ id: 'd1', sourceFileId: 'id:1', path: 'Engineering/a.pdf', contentHash: 'h', status: 'ACTIVE' },
			{ id: 'd2', sourceFileId: 'id:2', path: 'Accounting/b.pdf', contentHash: 'h', status: 'ACTIVE' }
		];
		const scope = parseSyncScope({ DOCUMENTS_INCLUDE_FOLDERS: '["Engineering"]' });
		const plan = planChanges(root, listed.filter((f) => inScope(relativePath(root, f), scope)), existing);
		expect(plan.unchanged.map((p) => p.path)).toEqual(['Engineering/a.pdf']);
		expect(plan.removed.map((d) => d.id)).toEqual(['d2']);
	});
});

describe('ingest order', () => {
	const item = (path: string, size: number) => ({ path, file: { size } });

	it('reads map files first, then smallest first', () => {
		const order = ingestOrder([
			item('Engineering/big.pdf', 40_000_000),
			item('Engineering/small.docx', 20_000),
			item('Land/Maps/lease.kmz', 900_000),
			item('Operations/mid.pdf', 2_000_000),
			item('Land/KMZ files/pad.KML', 5_000)
		]).map((i) => i.path);
		expect(order).toEqual([
			'Land/KMZ files/pad.KML',
			'Land/Maps/lease.kmz',
			'Engineering/small.docx',
			'Operations/mid.pdf',
			'Engineering/big.pdf'
		]);
	});

	it('is stable for equal sizes and does not change the input', () => {
		const input = [item('b.pdf', 10), item('a.pdf', 10)];
		expect(ingestOrder(input).map((i) => i.path)).toEqual(['a.pdf', 'b.pdf']);
		expect(input.map((i) => i.path)).toEqual(['b.pdf', 'a.pdf']);
	});
});
