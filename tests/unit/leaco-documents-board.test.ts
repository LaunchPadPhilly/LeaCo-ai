import { describe, expect, it } from 'vitest';
import { docProperties, documentBoard, PER_PROPERTY, PER_WELL, type BoardDoc } from '../../src/lib/leaco/documents/board';
import { propertiesInPath } from '../../src/lib/leaco/documents/library';

const wells = new Map([
	['MLM-204', { key: 'MLM-204', name: 'MLMU 204', area: 'mlmu' }],
	['MLM-38', { key: 'MLM-38', name: 'MLMU 38', area: 'mlmu' }],
	['RYU-6', { key: 'RYU-6', name: 'Rhodes Yates Unit 6', area: 'rw' }]
]);
const props = [
	{ key: 'mlmu', name: 'Myers Langlie Mattix', land: false },
	{ key: 'rw', name: 'Rhodes & Wills', land: false },
	{ key: 'winkler', name: 'Winkler Ranch', land: true }
];
let n = 0;
const doc = (over: Partial<BoardDoc>): BoardDoc => ({ id: `d${++n}`, name: `f${n}.pdf`, kind: 'PDF', modifiedAt: '2025-01-01T00:00:00Z', extraction: 'OK', wells: [], properties: [], ...over });

describe('propertiesInPath', () => {
	it('reads property names and the short names files use', () => {
		expect(propertiesInPath('Operations/MLMU/notice.pdf')).toEqual(['mlmu']);
		expect(propertiesInPath('Ops/East Eumont/x.pdf')).toEqual(['eeu']);
		expect(propertiesInPath('Operations/RYU/BH tests/a.pdf')).toEqual(['rw']);
		expect(propertiesInPath('Land/Winkler Ranch/deed.pdf')).toEqual(['winkler']);
	});

	it('does not read short names inside other words', () => {
		expect(propertiesInPath('Admin/Eeutopia/mlmux.pdf')).toEqual([]);
		expect(propertiesInPath('Admin/willsmith.pdf')).toEqual([]);
	});
});

describe('docProperties', () => {
	it('joins the wells’ properties to the ones the path names', () => {
		expect(docProperties(['RYU-6'], ['mlmu'], wells).sort()).toEqual(['mlmu', 'rw']);
	});
});

describe('documentBoard', () => {
	it('puts each file under its wells, and property-wide files apart', () => {
		const a = doc({ wells: ['MLM-38'], properties: ['mlmu'], modifiedAt: '2025-03-01T00:00:00Z' });
		const b = doc({ wells: ['MLM-204', 'MLM-38'], properties: ['mlmu'], modifiedAt: '2025-04-01T00:00:00Z' });
		const c = doc({ properties: ['mlmu'] });
		const box = documentBoard([a, b, c], props, wells)[0];
		expect(box.count).toBe(3);
		// Wells in name order (numbers as numbers), files newest first.
		expect(box.wells.map((w) => [w.name, w.files.map((f) => f.id)])).toEqual([
			['MLMU 38', [b.id, a.id]],
			['MLMU 204', [b.id]]
		]);
		expect(box.general.files.map((f) => f.id)).toEqual([c.id]);
	});

	it('keeps quiet properties as empty boxes and adds a box for files tied to no property', () => {
		const loose = doc({});
		const boxes = documentBoard([loose], props, wells);
		expect(boxes.map((b) => [b.key, b.count])).toEqual([
			['mlmu', 0],
			['rw', 0],
			['winkler', 0],
			[null, 1]
		]);
	});

	it('shows only the newest few per well and per property', () => {
		const many = Array.from({ length: 9 }, (_, i) => doc({ wells: ['RYU-6'], properties: ['rw'], modifiedAt: `2025-01-0${i + 1}T00:00:00Z` }));
		const general = Array.from({ length: 9 }, () => doc({ properties: ['rw'] }));
		const box = documentBoard([...many, ...general], props, wells)[1];
		expect(box.wells[0].count).toBe(9);
		expect(box.wells[0].files).toHaveLength(PER_WELL);
		expect(box.general.files).toHaveLength(PER_PROPERTY);
	});

	it('files a well under its own property only, even when the file names two properties', () => {
		const d = doc({ wells: ['RYU-6'], properties: ['mlmu', 'rw'] });
		const [mlmu, rw] = documentBoard([d], props, wells);
		expect(mlmu.wells).toEqual([]);
		expect(mlmu.general.count).toBe(1);
		expect(rw.wells.map((w) => w.key)).toEqual(['RYU-6']);
	});
});
