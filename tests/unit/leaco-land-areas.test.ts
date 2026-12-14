import { describe, expect, it } from 'vitest';
import { folderSegments, inSources, kindOf, landAreasFromPlaces, placeOf, propertyOf, titleOf, type AreaRow } from '../../src/lib/leaco/ops/landAreas';
import { groupShown, landLayerIds, layerGroupsWith, layerOn, parseLayerState, viewState, visibleLayers } from '../../src/lib/leaco/ops/layers';
import { withLand, NO_LAND } from '../../src/lib/leaco/ops/landPlaces';
import { PROPERTIES } from '../../src/lib/leaco/ops/properties';
import type { OpsData } from '../../src/lib/leaco/ops/types';

/** Folder layout as in LeaCo's master KMZ and its Chevron SUAs file (names only; shapes made up). */
const MASTER = 'Deliverables/04 KMZ Maps/LeaCo Master/Master.kmz';
const CHEVRON = 'Partners/Forty Acres/LeaCo KMZ files/Chevron SUAs.kmz';
const LAND = 'Original LeaCo Master Land / Lease / Competitor Layers/LeaCo Waste Disposal Master';
const square = (x: number, y: number) => [
	[x, y],
	[x + 0.01, y],
	[x + 0.01, y + 0.01],
	[x, y]
];
let n = 0;
const row = (path: string, kmlFolder: string, name: string, geometryType = 'Polygon', at = [-103.2 - n++ * 0.05, 32.1], modifiedAt = '2026-07-14'): AreaRow => ({
	name,
	description: '<b>Note</b> for ' + name,
	kmlFolder,
	geometryType,
	latitude: at[1],
	longitude: at[0],
	coordinates: geometryType === 'Point' ? null : square(at[0], at[1]),
	path,
	modifiedAt
});

const rows: AreaRow[] = [
	row(MASTER, `${LAND}/LeaCo Surface Land - White/EEU Fee Surface`, 'EEU Fee Surface'),
	row(MASTER, `${LAND}/LeaCo Surface Land - White/Freshwater Fee Surface SW4 Section 9 T26SR37E`, 'Freshwater Fee Surface SW4 Section 9 T26SR37E'),
	row(MASTER, `${LAND}/LeaCo Surface Land - White/Winkler Ranch Fee Surface`, 'Winkler Ranch Fee Surface'),
	row(MASTER, `${LAND}/LeaCo Surface Use Agreements - Yellow/Crawford Ranch`, 'Tract 1', 'Point', [-103.28, 32.26]),
	row(MASTER, `${LAND}/LeaCo Surface Use Agreements - Yellow/Crawford Ranch`, 'Tract 1', 'Polygon', [-103.28, 32.26]),
	row(MASTER, `${LAND}/LeaCo Surface Use Agreements - Yellow/Section 22 T26SR37E`, 'Section 22 T26SR37E', 'Polygon', [-103.1, 32.05]),
	row(MASTER, 'PRODUCING ASSETS - GREEN/MLMU', 'MLMU 1'),
	row(MASTER, 'PRODUCING ASSETS - GREEN/Rhodes Yates Producing Properties', 'Rhodes Yates'),
	row(MASTER, 'Actual Heatmap - Lea County Active Oil Wells (2-mile hex bins)/Low density (1-20 wells / hex)', 'Hex 1'),
	row(CHEVRON, 'Chevron SUAs', 'Section 22 T26S R37E', 'Polygon', [-103.1005, 32.0502], '2025-03-01'),
	row('Partners/Somewhere else/Copy of LeaCo Surface.kmz', 'LeaCo Surface Land', 'Elsewhere'),
	row(MASTER, 'Planned', 'Road 1', 'LineString'),
	row('Partners/Forty Acres/LeaCo KMZ files/Rhodes Yates Producing Properties.kmz', '', 'Rhodes Yates Producing Properties', 'Polygon', [-103.1336, 32.0005]),
	row('Partners/Forty Acres/LeaCo KMZ files/MLMU.kmz', 'MLMU', 'T23R37 S28')
];
const areas = landAreasFromPlaces(rows, [MASTER, 'Partners/Forty Acres/LeaCo KMZ files']);
const find = (name: string) => areas.find((a) => a.name === name);

describe('land areas from LeaCo map files', () => {
	it('splits KML folders without breaking names that hold " / "', () => {
		expect(folderSegments(`${LAND}/X`)).toEqual(['Original LeaCo Master Land / Lease / Competitor Layers', 'LeaCo Waste Disposal Master', 'X']);
	});
	it('reads the kind from the deepest folder that says one', () => {
		expect(kindOf(['LeaCo Surface Use Agreements - Yellow', 'Crawford Ranch'])?.kind).toBe('sua');
		expect(kindOf(['LeaCo Surface Land - White', 'EEU Fee Surface'])).toEqual({ kind: 'owned', at: 1 });
		expect(kindOf(['PRODUCING ASSETS - GREEN', 'MLMU'])?.kind).toBe('lease');
		expect(kindOf(['Possible acquisitions'])?.kind).toBe('possible');
		expect(kindOf(['Rights granted to XRI (disposal & supply)'])?.kind).toBe('rights');
		expect(kindOf(['Access roads & rights-of-way (LeaCo)'])?.kind).toBe('access');
		expect(kindOf(['Original LeaCo Master Land ', ' Lease ', ' Competitor Layers', 'Waste Disposal Competitors'])).toBeNull();
		expect(kindOf(['LeaCo Freshwater Surface'])?.kind).toBe('owned');
		expect(kindOf(['LeaCo Surface', 'LeaCo Freshwater Surface'])).toEqual({ kind: 'owned', at: 1 });
		expect(kindOf(['LeaCo Surface', 'Chevron SUAs'])?.kind).toBe('sua');
		expect(kindOf(['LeaCo Surface'])).toBeNull();
		expect(kindOf(['Additional LeaCo Surface'])).toBeNull();
	});
	it('names a new group without legal descriptions, kind words or colour tags', () => {
		expect(titleOf('Chevron SUAs')).toBe('Chevron');
		expect(titleOf('LeaCo Chevron Surface Leases')).toBe('Chevron');
		expect(titleOf('Freshwater Fee Surface SW4 Section 9 T26SR37E')).toBe('Freshwater');
		expect(titleOf('E2 Section 26 T26SR37E')).toBe('');
		expect(titleOf('LeaCo Surface Use Agreements - Yellow')).toBe('');
	});
	it('reads only the source files and folders', () => {
		expect(inSources(MASTER, [MASTER])).toBe(true);
		expect(inSources(CHEVRON, ['/partners/forty acres/'])).toBe(true);
		expect(inSources('Partners/Forty Acres Other/x.kmz', ['Partners/Forty Acres'])).toBe(false);
		expect(find('Elsewhere')).toBeUndefined();
	});
	it('files each shape under its property', () => {
		expect(find('EEU Fee Surface')).toMatchObject({ kind: 'owned', property: 'eeu', layer: 'land:eeu:owned' });
		expect(find('Tract 1')).toMatchObject({ kind: 'sua', property: 'crawford', layer: 'land:crawford:sua' });
		expect(find('MLMU 1')).toMatchObject({ kind: 'lease', property: 'mlmu' });
		expect(find('Rhodes Yates')).toMatchObject({ kind: 'lease', property: 'rw' });
		expect(find('Freshwater Fee Surface SW4 Section 9 T26SR37E')).toMatchObject({ property: null, group: 'x-freshwater', groupTitle: 'Freshwater' });
	});
	it('reads the kind from the file name when no folder says it, but not from a many-layer file’s name', () => {
		expect(find('Rhodes Yates Producing Properties')).toMatchObject({ kind: 'lease', property: 'rw' });
		expect(find('T23R37 S28')).toMatchObject({ kind: 'other', property: 'mlmu', group: 'mlmu' });
		expect(find('Hex 1')!.kind).toBe('other');
	});
	it('reads the kind from the Dropbox folder when the file and its folders don’t say one', () => {
		expect(placeOf([], 'E2 Section 26 T26SR37E', 'Maps/LeaCo SUAs/E2 Section 26 T26SR37E.kmz').kind).toBe('sua');
		expect(placeOf([], 'Tract', 'Maps/Fee Surface/Freshwater Fee Surface SW4 Section 9 T26SR37E.kmz')).toMatchObject({ kind: 'owned', group: { key: 'x-freshwater' } });
		// A folder inside the file still wins over the Dropbox folder.
		expect(placeOf(['Planned'], 'Road', 'Maps/LeaCo SUAs/Roads.kmz').kind).toBe('planned');
		// A many-layer file's shapes are not all one kind because of where the file is kept.
		expect(placeOf(['Heatmap'], 'Hex', 'Maps/LeaCo SUAs/Master_All_Layers.kmz').kind).toBe('other');
		expect(placeOf(['Heatmap'], 'Hex', 'Maps/Heatmaps/Trend.kmz').kind).toBe('other');
	});
	it('reads a "LeaCo … Surface" folder as owned surface', () => {
		expect(placeOf(['LeaCo Freshwater Surface'], 'SW/4 Section 9 T26SR37E', 'Maps/Additional LeaCo Surface.kmz')).toMatchObject({ kind: 'owned', group: { key: 'x-freshwater' } });
	});
	it('merges a placemark’s parts, keeping the outline and dropping its label point', () => {
		expect(find('Tract 1')).toMatchObject({ points: [], polygons: [expect.any(Array)] });
		expect(find('Tract 1')!.note).toBe('Note for Tract 1');
	});
	it('draws a shape found in two files once, from the copy that says whose it is', () => {
		const s22 = areas.filter((a) => a.name.replace(/\s/g, '').toLowerCase() === 'section22t26sr37e');
		expect(s22).toHaveLength(1);
		expect(s22[0]).toMatchObject({ group: 'x-chevron', groupTitle: 'Chevron', file: CHEVRON });
	});
	it('keeps unknown folders as their own layer, off by default, and leaves Winkler’s named features to their layers', () => {
		expect(find('Hex 1')).toMatchObject({ kind: 'other', group: 'x-more', category: 'Low density (1-20 wells / hex)' });
		expect(layerOn(viewState('ops'), find('Hex 1')!.layer)).toBe(false);
		expect(layerOn(viewState('ops'), 'land:eeu:owned')).toBe(true);
		expect(find('Winkler Ranch Fee Surface')).toBeUndefined();
		expect(find('Road 1')).toBeUndefined();
	});
	it('gives nothing when no source is set', () => {
		expect(landAreasFromPlaces(rows, [])).toEqual([]);
	});
	it('does not read Winkler County as Winkler Ranch', () => {
		expect(propertyOf('Winkler Ranch Access Road')).toBe('winkler');
		expect(propertyOf('Winkler County ROWEasements - RRC Survey Based')).toBeNull();
		expect(propertyOf('Winkler Co. easements')).toBeNull();
		const county = 'Easements and ROW/Winkler County/Winkler County ROWEasements - RRC Survey Based.kmz';
		const at = placeOf(['Winkler Survey-Based ROW', 'Easement Areas (291)'], 'A46897 - EASEMENT tract 1.1', county);
		expect(at).toMatchObject({ kind: 'access', property: null });
		expect(at.group.key).not.toBe('winkler');
		const ranch = placeOf(['Winkler Survey-Based ROW', 'Easement Areas (291)'], 'Winkler Ranch access road', county);
		expect(ranch).toMatchObject({ kind: 'access', property: 'winkler' });
	});
});

describe('layers with map-file land', () => {
	const holdingOf = (k: keyof typeof PROPERTIES) => PROPERTIES[k].holding;
	const groups = layerGroupsWith(areas);
	const ids = landLayerIds(areas);
	it('adds land to its property’s card and new cards before the shared ones', () => {
		expect(groups.find((g) => g.key === 'crawford')!.layers.map((l) => l.id)).toContain('land:crawford:sua');
		const keys = groups.map((g) => g.key);
		expect(keys.indexOf('x-chevron')).toBeGreaterThan(keys.indexOf('rw'));
		expect(keys.indexOf('x-chevron')).toBeLessThan(keys.indexOf('connections'));
		expect(keys.at(-1)).toBe('x-more');
		expect(groups.find((g) => g.key === 'x-chevron')!.bounds).toBeTruthy();
	});
	it('the Show filter goes by each land layer’s own kind', () => {
		const sua = visibleLayers(viewState('all', ids), 'sua', holdingOf, ids);
		expect(sua['land:x-chevron:sua'] && sua['land:crawford:sua'] && sua.crawford).toBe(true);
		expect(sua['land:eeu:owned'] || sua.winkler || sua.mlmu_wells).toBe(false);
		expect(groupShown(groups.find((g) => g.key === 'eeu')!, 'owned', holdingOf)).toBe(true);
		expect(groupShown(groups.find((g) => g.key === 'mlmu')!, 'owned', holdingOf)).toBe(false);
		expect(groupShown(groups.find((g) => g.key === 'connections')!, 'owned', holdingOf)).toBe(true);
	});
	it('remembers a switched land layer', () => {
		const s = parseLayerState(JSON.stringify({ 'land:x-chevron:sua': false, 'land:bad key': true }))!;
		expect(s['land:x-chevron:sua']).toBe(false);
		expect(Object.keys(s)).not.toContain('land:bad key');
	});
	it('swaps in fresher land: all of it in Amplified mode, only the areas in report mode', () => {
		const base = { mode: 'reports', landAreas: [], winklerBoundary: [[[[0, 0]]]], landFeatures: { road: [] } } as unknown as OpsData;
		const fresh = { ...NO_LAND, landAreas: areas };
		expect(withLand(base, fresh).winklerBoundary).toBe(base.winklerBoundary);
		expect(withLand(base, fresh).landAreas).toBe(areas);
		expect(withLand({ ...base, mode: 'amplified' }, fresh).winklerBoundary).toEqual([]);
		expect(withLand(base, null)).toBe(base);
	});
	it('keeps the committed XRI supply area when Amplified-mode land is swapped in (no KMZ holds it)', () => {
		const supply = [{ name: 'XRI dedicated supply area', note: '', points: [], lines: [], polygons: [] }];
		const base = { mode: 'amplified', landAreas: [], winklerBoundary: [], landFeatures: { supply, road: [] } } as unknown as OpsData;
		const road = [{ name: 'Road 1', note: '', points: [], lines: [], polygons: [] }];
		const next = withLand(base, { ...NO_LAND, landFeatures: { road } });
		expect(next.landFeatures.supply).toBe(supply);
		expect(next.landFeatures.road).toBe(road);
	});
});
