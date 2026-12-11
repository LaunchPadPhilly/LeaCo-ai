import { describe, expect, it } from 'vitest';
import { changedSourcesMany } from '../../src/lib/leaco/ops/landDiff';
import { fileLand, groupFiles, NO_FILTER, passes, type ShapeRow } from '../../src/lib/leaco/ops/mapFileLand';

/** Made-up files; folder words follow the rules in landAreas.ts. */
const A = 'Maps/Rhodes land.kmz';
const B = 'Maps/EEU Fee Surface.kmz';
const PINS = 'Field/Pumper stops.kmz';
const MIXED = 'Maps/Master_All_Layers.kmz';

const row = (path: string, kmlFolder: string | null, name: string, geometryType = 'Polygon'): ShapeRow => ({ path, kmlFolder, name, geometryType });

const rows: ShapeRow[] = [
	row(A, 'LeaCo Surface Use Agreements/Rhodes', 'Tract A'),
	row(A, 'LeaCo Surface Use Agreements/Rhodes', 'Tract A', 'Point'), // the same placemark's label point
	row(A, 'LeaCo Surface Use Agreements/Rhodes', 'Tract B'),
	row(A, 'Access/Rhodes', 'Road 1', 'LineString'),
	row(A, 'Wells', 'Rhodes #20', 'Point'), // a pin in a file with outlines: not land
	row(B, null, 'Section 12'), // a single-kind file: its name says the kind
	row(PINS, 'Stops', 'Stop 1', 'Point'),
	row(MIXED, 'Planned/Winkler', 'Pad 3'),
	row(MIXED, 'Heatmap', 'Hex 1')
];

describe('fileLand: kinds and properties a map file holds', () => {
	const land = fileLand(rows);

	it('sorts each placemark by the map’s rules, most shapes first, and counts a placemark once', () => {
		expect(land.get(A)).toEqual({ kinds: ['sua', 'access'], properties: ['rw'] });
	});

	it('takes the kind from a single-kind file’s name', () => {
		expect(land.get(B)).toEqual({ kinds: ['owned'], properties: ['eeu'] });
	});

	it('sorts a file of only pins by its pins', () => {
		expect(land.get(PINS)?.kinds).toEqual(['other']);
	});

	it('reads a many-layer file folder by folder', () => {
		expect(land.get(MIXED)).toEqual({ kinds: ['planned', 'other'], properties: ['winkler'] });
	});
});

describe('passes: the Map screen’s filters', () => {
	const now = Date.parse('2026-12-11T12:00:00Z');
	const f = { path: 'Maps/Rhodes land.kmz', modifiedAt: '2026-12-01T00:00:00Z', land: { kinds: ['sua' as const, 'access' as const], properties: ['rw' as const] } };

	it('matches name and folder text, property and any kind the file holds', () => {
		expect(passes(f, NO_FILTER, now)).toBe(true);
		expect(passes(f, { ...NO_FILTER, text: 'maps/rhodes' }, now)).toBe(true);
		expect(passes(f, { ...NO_FILTER, text: 'eeu' }, now)).toBe(false);
		expect(passes(f, { ...NO_FILTER, property: 'rw', kind: 'access' }, now)).toBe(true);
		expect(passes(f, { ...NO_FILTER, property: 'eeu' }, now)).toBe(false);
		expect(passes(f, { ...NO_FILTER, kind: 'owned' }, now)).toBe(false);
	});

	it('filters by when the file changed; an unknown date matches only "any time"', () => {
		expect(passes(f, { ...NO_FILTER, changed: '7' }, now)).toBe(false);
		expect(passes(f, { ...NO_FILTER, changed: '30' }, now)).toBe(true);
		expect(passes(f, { ...NO_FILTER, changed: 'older' }, now)).toBe(false);
		expect(passes({ ...f, modifiedAt: null }, { ...NO_FILTER, changed: '30' }, now)).toBe(false);
	});
});

describe('groupFiles', () => {
	const files = [
		{ path: 'a', land: { kinds: ['sua' as const], properties: ['rw' as const] } },
		{ path: 'b', land: { kinds: ['owned' as const, 'sua' as const], properties: [] } },
		{ path: 'c', land: { kinds: [], properties: [] } }
	];

	it('groups by main kind in the map’s order, with files the map can’t place last', () => {
		expect(groupFiles(files, 'kind').map((g) => [g.key, g.files.map((f) => f.path)])).toEqual([
			['owned', ['b']],
			['sua', ['a']],
			['none', ['c']]
		]);
	});

	it('groups by main property, or not at all', () => {
		expect(groupFiles(files, 'property').map((g) => [g.key, g.files.length])).toEqual([
			['rw', 1],
			['none', 2]
		]);
		expect(groupFiles(files, 'none')).toHaveLength(1);
		expect(groupFiles([], 'none')).toEqual([]);
	});
});

describe('changedSourcesMany', () => {
	it('adds or removes several paths in one change', () => {
		expect(changedSourcesMany(['Maps/Old.kmz'], ['Maps/New.kmz', '/Field/Extra.kmz/'], 'add')).toEqual(['Maps/Old.kmz', 'Maps/New.kmz', 'Field/Extra.kmz']);
		expect(changedSourcesMany(['Maps'], ['Maps/Inside.kmz'], 'add')).toEqual(['Maps']);
		expect(changedSourcesMany(['A.kmz', 'B.kmz', 'C.kmz'], ['a.kmz', 'C.kmz'], 'remove')).toEqual(['B.kmz']);
	});
});
