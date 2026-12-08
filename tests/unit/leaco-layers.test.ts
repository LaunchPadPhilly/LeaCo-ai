import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	LAYERS,
	LAYER_GROUPS,
	LAYER_IDS,
	LAYER_PROPERTY,
	allLayers,
	parseHoldingFilter,
	parseLayerState,
	viewsOf,
	viewState,
	visibleLayers
} from '../../src/lib/leaco/ops/layers';
import { PROPERTIES, PROPERTY_KEYS } from '../../src/lib/leaco/ops/properties';
import { loadOpsData } from '../../src/lib/server/leaco/opsData';

const holdingOf = (k: keyof typeof PROPERTIES) => PROPERTIES[k].holding;

describe('layers', () => {
	it('every layer cites a source (brief §4 rule 3)', () => {
		for (const id of LAYER_IDS) expect(LAYERS[id].source.length, id).toBeGreaterThan(0);
	});
	it('every layer is in exactly one group, and every property has its own group', () => {
		const ids = LAYER_GROUPS.flatMap((g) => g.layers.map((l) => l.id));
		expect([...ids].sort()).toEqual([...LAYER_IDS].sort());
		expect(LAYER_GROUPS.filter((g) => g.property).map((g) => g.property).sort()).toEqual([...PROPERTY_KEYS].sort());
	});
	it('each operated lease has its own area, wells and injectors', () => {
		expect(LAYER_PROPERTY.mlmu_wells).toBe('mlmu');
		expect(LAYER_PROPERTY.eeu_inj).toBe('eeu');
		expect(LAYER_PROPERTY.road).toBe('winkler');
		expect(LAYER_PROPERTY.routes).toBeUndefined();
	});
	it('the Show filter hides only properties held another way', () => {
		const all = allLayers(true);
		const owned = visibleLayers(all, 'owned', holdingOf);
		expect(owned.winkler && owned.road && owned.oncor).toBe(true);
		expect(owned.crawford || owned.mlmu_wells || owned.rw_area).toBe(false);
		expect(owned.routes && owned.state && owned.pipes).toBe(true);
		expect(visibleLayers(all, 'all', holdingOf)).toEqual(all);
		expect(visibleLayers(all, 'operated', holdingOf).winkler).toBe(false);
		expect(parseHoldingFilter('planned')).toBe('planned');
		expect(parseHoldingFilter('nonsense')).toBeNull();
	});
	it('approximate or unconfirmed layers say so (rule 2)', () => {
		expect(LAYERS.mlmu_area.confidence).toMatch(/approximate/i);
		expect(LAYERS.routes.confidence).toMatch(/not confirmed with LeaCo/);
		expect(LAYERS.crawford.confidence).toMatch(/unconfirmed/i);
	});
	it('recognises every quick set a selection matches, and nothing for a custom one', () => {
		expect(viewsOf(viewState('land'))).toEqual(['land']);
		expect(viewsOf(allLayers(true))).toContain('all');
		expect(viewsOf(viewState('ops'))).toContain('ops');
		expect(viewsOf({ ...viewState('ops'), routes: false })).toEqual([]);
	});
	it('restores a saved choice and ignores junk', () => {
		expect(parseLayerState(JSON.stringify({ routes: false, nonsense: true }))).toEqual({ ...viewState('ops'), routes: false });
		expect(parseLayerState(JSON.stringify({ routes: 'yes' }))).toEqual(viewState('ops'));
		expect(parseLayerState('not json')).toBeNull();
		expect(parseLayerState(null)).toBeNull();
	});
	it('reads a selection saved before layers were split by property', () => {
		const s = parseLayerState(JSON.stringify({ wells: false, injectors: true, areas: false }))!;
		expect(s.mlmu_wells || s.eeu_wells || s.rw_wells).toBe(false);
		expect(s.mlmu_inj && s.eeu_inj && s.rw_inj).toBe(true);
		expect(s.mlmu_area || s.rw_area).toBe(false);
		expect(parseLayerState(JSON.stringify({ wells: false, mlmu_wells: true }))!.mlmu_wells).toBe(true);
	});
});

const present = existsSync('data/private/combined_data.json');

describe.skipIf(!present)('routes (data/private)', () => {
	it('has the 4 routes and the 1.12 mi Winkler gap', async () => {
		const r = await loadOpsData();
		if (r.status !== 'ok') throw new Error(r.status);
		expect(r.data.routes.map((x) => x.miles)).toEqual([5.4, 20.9, 8.6, 35]);
		expect(r.data.roadGaps).toEqual([expect.objectContaining({ area: 'Winkler Ranch', miles: 1.12 })]);
	});
});
