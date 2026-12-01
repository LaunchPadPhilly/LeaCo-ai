import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAND_LAYER_IDS, LAYERS, PUBLIC_LAYER_IDS } from '../../src/lib/leaco/ops/layers';
import { isInService, isTxActive, landInfo, landLayerOf, pipeColor, txPipeInfo, type PublicRecords, type TxPipe } from '../../src/lib/leaco/ops/mapFeatures';
import { loadOpsData } from '../../src/lib/server/leaco/opsData';

describe('LeaCo map-file layers', () => {
	it('sorts KMZ placemarks into layers by name, as the reference map does', () => {
		expect(landLayerOf('Road 12', 'ranch')).toBe('road');
		expect(landLayerOf('Flow Line 3', 'ranch')).toBe('flow');
		expect(landLayerOf('Power Line 7', 'ranch')).toBe('power');
		expect(landLayerOf('PW POND #1', 'ranch')).toBe('pond');
		expect(landLayerOf('FW POND #4', 'ranch')).toBe('pond');
		expect(landLayerOf('FW #9', 'ranch')).toBe('fw');
		expect(landLayerOf('SWD 3', 'ranch')).toBe('swd');
		expect(landLayerOf('Existing SWD 1', 'ranch')).toBe('swd');
		expect(landLayerOf('Proposed Oncor 345 kV Transmission Line', 'ranch')).toBe('oncor');
		expect(landLayerOf('345 kV ROW (238 ft)', 'ranch')).toBe('oncor');
		expect(landLayerOf('DH - LS - 476 Route', 'ranch')).toBe('oncor');
		expect(landLayerOf('LeaCo Acquisitions', 'oneok')).toBe('oneok');
		// The boundary is its own layer; unknown placemarks stay off the map.
		expect(landLayerOf('Winkler Ranch (1,929.5 ac)', 'ranch')).toBeNull();
		expect(landLayerOf('Facility / Tie-in', 'ranch')).toBeNull();
	});

	it('every land layer cites LeaCo map files or the XRI agreement', () => {
		for (const id of LAND_LAYER_IDS) expect(LAYERS[id].source, id).toMatch(/LeaCo map files|XRI Water Services Agreement/);
		const feature = { name: 'SWD 3', note: 'Permitted', points: [], lines: [], polygons: [] };
		expect(landInfo('swd', feature).rows).toContainEqual(['Notes', 'Permitted']);
		expect(landInfo('supply', feature).source).toMatch(/Annex IV/);
	});
});

describe('public records', () => {
	it('classifies RRC wells and pipelines', () => {
		expect(isTxActive({ n: '', t: 'Oil Well', x: 0, y: 0 })).toBe(true);
		expect(isTxActive({ n: '', t: 'Permitted Location', x: 0, y: 0 })).toBe(true);
		expect(isTxActive({ n: '', t: 'Plugged Oil Well', x: 0, y: 0 })).toBe(false);
		expect(isTxActive({ n: '', t: 'Dry Hole', x: 0, y: 0 })).toBe(false);
		const pipe: TxPipe = { op: 'X', sys: 'S', c: 'NATURAL GAS', t: 'Natural Gas Gathering', s: 'In Service', dia: null, mi: 1, g: [] };
		expect(isInService(pipe)).toBe(true);
		expect(isInService({ ...pipe, s: 'Abandoned' })).toBe(false);
		expect(pipeColor('NATURAL GAS')).toBe(pipeColor('Natural gas'));
		expect(pipeColor('CRUDE OIL')).not.toBe(pipeColor('NATURAL GAS'));
		// No diameter on file: the row is left out rather than shown blank.
		expect(txPipeInfo(pipe).rows.map((r) => r[0])).not.toContain('Diameter');
	});

	it('the committed file holds only public-record fields', () => {
		const r = JSON.parse(readFileSync('src/lib/leaco/reference/public-records.json', 'utf8')) as PublicRecords;
		const keysOf = (rows: object[]) => [...new Set(rows.flatMap((x) => Object.keys(x)))].sort();
		expect(Object.keys(r).sort()).toEqual(['eia', 'nmw', 'note', 'pipes', 'surveys', 'txw']);
		expect(keysOf(r.nmw)).toEqual(['api', 'n', 'op', 't', 'x', 'y']);
		expect(keysOf(r.txw)).toEqual(['n', 't', 'x', 'y']);
		expect(keysOf(r.pipes)).toEqual(['c', 'dia', 'g', 'mi', 'op', 's', 'sys', 't']);
		expect(keysOf(r.eia)).toEqual(['c', 'g', 'mi', 'nm', 'op', 's']);
		expect(keysOf(r.surveys)).toEqual(['a', 'g', 'n', 'o']);
		expect(r.nmw.length).toBeGreaterThan(0);
		expect(r.txw.length).toBeGreaterThan(0);
		for (const id of PUBLIC_LAYER_IDS) expect(LAYERS[id].source, id).toMatch(/NM Oil Conservation Division|Railroad Commission of Texas|U\.S\. EIA/);
	});
});

describe.skipIf(!existsSync('data/private/combined_data.json'))('LeaCo map-file layers (data/private)', () => {
	it('loads every land layer locally, with the reference map counts', async () => {
		const r = await loadOpsData();
		if (r.status !== 'ok') throw new Error(r.status);
		for (const id of LAND_LAYER_IDS) expect(r.data.landFeatures[id]?.length, id).toBeGreaterThan(0);
		expect(r.data.landFeatures.swd).toHaveLength(27);
		expect(r.data.landFeatures.fw).toHaveLength(42);
		expect(r.data.landFeatures.pond).toHaveLength(8);
	});
});
