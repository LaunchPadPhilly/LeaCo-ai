import { describe, expect, it } from 'vitest';
import { PROSPECTS, isProspect, kindOfLayer, landAreasFromPlaces, landLayerDefault, type AreaRow, type LandLayerKey } from '../../src/lib/leaco/ops/landAreas';
import { effectiveFilter, groupShown, hasProspects, layerGroupsWith, parseHoldingFilter, visibleLayers, viewState } from '../../src/lib/leaco/ops/layers';
import { NO_LAND, withoutProspects } from '../../src/lib/leaco/ops/landPlaces';
import { landDiff } from '../../src/lib/leaco/ops/landDiff';
import { PROPERTIES } from '../../src/lib/leaco/ops/properties';

/** Names only; shapes made up. */
const TARGET = 'Deals/Seller/Water_System.kmz';
const OWNED = 'Land/KMZ files/Owned.kmz';
const square = (x: number, y: number) => [
	[x, y],
	[x + 0.01, y],
	[x + 0.01, y + 0.01],
	[x, y]
];
const row = (path: string, kmlFolder: string, name: string, x: number, geometryType = 'Polygon'): AreaRow => ({
	name,
	description: null,
	kmlFolder,
	geometryType,
	latitude: 32.1,
	longitude: x,
	coordinates: geometryType === 'Point' ? null : square(x, 32.1),
	path,
	modifiedAt: '2026-12-01'
});

const rows: AreaRow[] = [
	// Folders that would otherwise say "planned" and "lease", and one that says nothing.
	row(TARGET, 'System/Planned pipelines', 'Line 1', -103.5, 'LineString'),
	row(TARGET, 'System/Oil & Gas Leases', 'Lease A', -103.6),
	row(TARGET, 'System/Pipes', 'Pipe 7', -103.7, 'LineString'),
	row(OWNED, 'EEU Fee Surface', 'EEU Fee Surface', -103.1)
];
const sources = [TARGET, OWNED];
const holdingOf = (k: keyof typeof PROPERTIES) => PROPERTIES[k].holding;

describe('map prospects', () => {
	it('matches a marked file by its exact path, case and leading slash aside, never by folder', () => {
		expect(isProspect(TARGET, ['/deals/seller/water_system.kmz'])).toBe(true);
		expect(isProspect(TARGET, ['Deals/Seller'])).toBe(false);
		expect(isProspect(TARGET, [])).toBe(false);
	});

	it('draws every shape in a marked file as a possible acquisition, on one layer named for the file', () => {
		const areas = landAreasFromPlaces(rows, sources, [TARGET]);
		const mine = areas.filter((a) => a.file === TARGET);
		expect(mine).toHaveLength(3);
		expect(new Set(mine.map((a) => a.kind))).toEqual(new Set(['possible']));
		expect(new Set(mine.map((a) => a.layer))).toEqual(new Set(['land:x-prospects:possible-water-system']));
		expect(mine.every((a) => a.group === PROSPECTS.key && a.property === null && a.category === 'Water System')).toBe(true);
		// Other files keep their own sorting.
		expect(areas.find((a) => a.file === OWNED)).toMatchObject({ kind: 'owned', property: 'eeu' });
	});

	it('sorts the file by its folders again once it is no longer marked', () => {
		const kinds = landAreasFromPlaces(rows, sources).filter((a) => a.file === TARGET).map((a) => a.kind);
		expect(kinds).not.toContain('possible');
	});

	it('a prospect layer reads as a possible acquisition, on by default', () => {
		const id = 'land:x-prospects:possible-water-system' as LandLayerKey;
		expect(kindOfLayer(id)).toBe('possible');
		expect(landLayerDefault(id)).toBe(true);
	});

	it('puts Prospects in its own card, after the named groups and before the shared ones', () => {
		const groups = layerGroupsWith(landAreasFromPlaces(rows, sources, [TARGET]));
		const at = groups.findIndex((g) => g.key === PROSPECTS.key);
		expect(at).toBeGreaterThan(-1);
		expect(groups[at].layers.map((l) => l.name)).toEqual(['Water System']);
		expect(at).toBeLessThan(groups.findIndex((g) => g.key === 'connections'));
	});

	it('has its own Show filter: Prospects keeps only prospects, Planned no longer includes them', () => {
		const areas = landAreasFromPlaces(rows, sources, [TARGET]);
		const groups = layerGroupsWith(areas);
		const card = groups.find((g) => g.key === PROSPECTS.key)!;
		expect(parseHoldingFilter('prospect')).toBe('prospect');
		expect(groupShown(card, 'prospect', holdingOf)).toBe(true);
		expect(groupShown(card, 'planned', holdingOf)).toBe(false);
		const ids = [...new Set(areas.map((a) => a.layer))];
		const on = visibleLayers(viewState('ops'), 'prospect', holdingOf, ids);
		expect(on['land:x-prospects:possible-water-system' as LandLayerKey]).toBe(true);
		expect(on['land:eeu:owned' as LandLayerKey]).toBe(false);
		expect(on.mlmu_wells).toBe(false);
	});

	it('takes prospects out of what non-admins are sent, folder-found possible acquisitions too', () => {
		const folderFound: AreaRow = row(OWNED, 'Possible acquisitions', 'Ranch next door', -103.9);
		const land = { ...NO_LAND, landAreas: landAreasFromPlaces([...rows, folderFound], sources, [TARGET]) };
		expect(hasProspects(land.landAreas)).toBe(true);
		const shared = withoutProspects(land);
		expect(hasProspects(shared.landAreas)).toBe(false);
		expect(shared.landAreas.map((a) => a.kind)).toEqual(['owned']);
		// Nothing to remove: the same object comes back.
		expect(withoutProspects(shared)).toBe(shared);
	});

	it('a saved Prospects filter means All for someone who is sent no prospects', () => {
		expect(effectiveFilter('prospect', false)).toBe('all');
		expect(effectiveFilter('prospect', true)).toBe('prospect');
		expect(effectiveFilter('owned', false)).toBe('owned');
	});

	it('the Admin → Map preview sorts a marked file as the map will', () => {
		const diff = landDiff(rows, [OWNED], sources, [TARGET]);
		expect(diff.added.every((a) => a.kind === 'possible')).toBe(true);
		expect(diff.added).toHaveLength(3);
	});
});
