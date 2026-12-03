import { describe, expect, it } from 'vitest';
import { landFromPlaces, type PlaceRow } from '../../src/lib/leaco/ops/landPlaces.ts';

const WINKLER = 'Winkler/Winkler Ranch.kmz';
const ring = (x: number, y: number) => [
	[x, y],
	[x + 0.01, y],
	[x + 0.01, y + 0.01],
	[x, y]
];
const row = (p: Partial<PlaceRow> & Pick<PlaceRow, 'name' | 'geometryType'>): PlaceRow => ({
	description: null,
	latitude: 32,
	longitude: -103.2,
	coordinates: null,
	path: WINKLER,
	modifiedAt: '2026-11-01T00:00:00Z',
	...p
});

describe('landFromPlaces', () => {
	it('builds the Winkler boundary and sorts placemarks into the land layers by name', () => {
		const land = landFromPlaces([
			row({ name: 'Winkler Ranch (1,929.5 ac)', geometryType: 'Polygon', coordinates: ring(-103.2, 32) }),
			row({ name: 'SWD #2', geometryType: 'Point', longitude: -103.21, latitude: 31.99 }),
			row({ name: 'Existing SWD Permit S5 1', geometryType: 'Point' }),
			row({ name: 'Flow Line 1', geometryType: 'LineString', coordinates: [[-103.2, 32], [-103.19, 32.01]] }),
			row({ name: 'Power Line 1', geometryType: 'LineString', coordinates: [[-103.2, 32], [-103.19, 32.01]] }),
			row({ name: 'Road 1', geometryType: 'LineString', coordinates: [[-103.2, 32], [-103.19, 32.01]] }),
			row({ name: 'FW #1', geometryType: 'Point' }),
			row({ name: 'PW POND #1', geometryType: 'Polygon', coordinates: ring(-103.18, 32) }),
			row({ name: '345 kV ROW (238 ft)', geometryType: 'Polygon', coordinates: ring(-103.17, 32) }),
			row({ name: 'LeaCo Acquisitions', geometryType: 'LineString', coordinates: [[-103.2, 32], [-103.1, 32]], path: 'OneOk/OneOK_Lizard Loop.kmz' }),
			row({ name: 'Facility / Tie-in', geometryType: 'Point' }),
			row({ name: 'X-1', geometryType: 'Point' })
		]);
		expect(land.winklerBoundaryLabel).toBe('Winkler Ranch (1,929.5 ac)');
		expect(land.winklerBoundary).toHaveLength(1);
		expect(land.winklerBoundary[0][0]).toHaveLength(4);
		const counts = Object.fromEntries(Object.entries(land.landFeatures).map(([k, v]) => [k, v.length]));
		expect(counts).toEqual({ swd: 2, flow: 1, power: 1, road: 1, fw: 1, pond: 1, oncor: 1, oneok: 1 });
		expect(land.landFeatures.swd?.find((f) => f.name === 'SWD #2')?.points).toEqual([[-103.21, 31.99]]);
	});

	it('merges the parts of one placemark (a pad point and its outline) into one feature', () => {
		const land = landFromPlaces([
			row({ name: 'SWD #1', geometryType: 'Point', description: 'Pad 1.00 ac' }),
			row({ name: 'SWD #1', geometryType: 'Polygon', coordinates: ring(-103.21, 31.99), description: 'Pad 1.00 ac' })
		]);
		expect(land.landFeatures.swd).toHaveLength(1);
		expect(land.landFeatures.swd![0]).toMatchObject({ name: 'SWD #1', note: 'Pad 1.00 ac' });
		expect(land.landFeatures.swd![0].points).toHaveLength(1);
		expect(land.landFeatures.swd![0].polygons).toHaveLength(1);
	});

	it('takes a feature from the newest file when two KMZs have it, never drawing it twice', () => {
		const land = landFromPlaces([
			row({ name: 'Winkler Ranch (old)', geometryType: 'Polygon', coordinates: ring(-103.3, 32), path: 'old.kmz', modifiedAt: '2026-01-01T00:00:00Z' }),
			row({ name: 'SWD #1', geometryType: 'Point', longitude: -103.3, path: 'old.kmz', modifiedAt: '2026-01-01T00:00:00Z' }),
			row({ name: 'Winkler Ranch (new)', geometryType: 'Polygon', coordinates: ring(-103.2, 32), path: 'new.kmz', modifiedAt: '2026-12-01T00:00:00Z' }),
			row({ name: 'SWD #1', geometryType: 'Point', longitude: -103.2, path: 'new.kmz', modifiedAt: '2026-12-01T00:00:00Z' })
		]);
		expect(land.winklerBoundaryLabel).toBe('Winkler Ranch (new)');
		expect(land.winklerBoundary).toHaveLength(1);
		expect(land.landFeatures.swd).toHaveLength(1);
		expect(land.landFeatures.swd![0].points).toEqual([[-103.2, 32]]);
	});

	it('ignores unnamed placemarks and malformed or too-short geometry', () => {
		const land = landFromPlaces([
			row({ name: null, geometryType: 'Point' }),
			row({ name: 'Road 2', geometryType: 'LineString', coordinates: [[-103.2, 32]] }),
			row({ name: 'Road 3', geometryType: 'LineString', coordinates: 'not an array' }),
			row({ name: 'Winkler Ranch', geometryType: 'Point' })
		]);
		expect(land.winklerBoundary).toEqual([]);
		expect(land.winklerBoundaryLabel).toBeNull();
		expect(land.landFeatures).toEqual({});
	});
});
