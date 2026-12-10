import { describe, expect, it } from 'vitest';
import { landAreasFromPlaces, type AreaRow } from '../../src/lib/leaco/ops/landAreas';
import { acresOf, changedSources, landDiff, noChange, summarize } from '../../src/lib/leaco/ops/landDiff';

/** Made-up files and shapes; folder words follow the rules in landAreas.ts. */
const OLD = 'Maps/Land 2024.kmz';
const NEW = 'Maps/Land 2026.kmz';
const OTHER = 'Partners/Heatmap.kmz';

const square = (x: number, y: number, d = 0.01) => [
	[x, y],
	[x + d, y],
	[x + d, y + d],
	[x, y + d],
	[x, y]
];
const row = (path: string, kmlFolder: string, name: string, at: [number, number], modifiedAt: string, d = 0.01): AreaRow => ({
	name,
	description: null,
	kmlFolder,
	geometryType: 'Polygon',
	latitude: at[1],
	longitude: at[0],
	coordinates: square(at[0], at[1], d),
	path,
	modifiedAt
});

const rows: AreaRow[] = [
	row(OLD, 'LeaCo Surface Use Agreements/Rhodes', 'Tract A', [-103.2, 32.1], '2024-05-01'),
	row(OLD, 'LeaCo Surface Use Agreements/Rhodes', 'Tract B', [-103.25, 32.1], '2024-05-01'),
	// The 2026 file redraws Tract A (slightly bigger) and adds Tract C.
	row(NEW, 'LeaCo Surface Use Agreements/Rhodes', 'Tract A', [-103.2, 32.1], '2026-11-01', 0.012),
	row(NEW, 'LeaCo Surface Use Agreements/Rhodes', 'Tract C', [-103.3, 32.1], '2026-11-01'),
	row(OTHER, 'Active wells (hex bins)', 'Hex 1', [-103.4, 32.2], '2026-01-01')
];

describe('land diff for a change to the map sources', () => {
	it('adding a newer file adds its new shapes and replaces the ones it redraws', () => {
		const diff = landDiff(rows, [OLD], [OLD, NEW]);
		expect(diff.added.map((a) => a.name)).toEqual(['Tract C']);
		expect(diff.replaced.map((r) => [r.before.file, r.after.file, r.after.name])).toEqual([[OLD, NEW, 'Tract A']]);
		expect(diff.removed).toEqual([]);
		expect(diff.unchanged.map((a) => a.name)).toEqual(['Tract B']);
		expect(diff.bounds).not.toBeNull();
	});

	it('matches exactly what the map draws after saving', () => {
		const after = landAreasFromPlaces(rows, [OLD, NEW]);
		const diff = landDiff(rows, [OLD], [OLD, NEW]);
		const drawn = [...diff.added, ...diff.unchanged, ...diff.replaced.map((r) => r.after)];
		expect(drawn.map((a) => `${a.file}|${a.name}`).sort()).toEqual(after.map((a) => `${a.file}|${a.name}`).sort());
	});

	it('removing a file takes its shapes off, and says the layer goes away', () => {
		const diff = landDiff(rows, [OLD], []);
		expect(diff.removed.map((a) => a.name).sort()).toEqual(['Tract A', 'Tract B']);
		expect(diff.goneLayers).toHaveLength(1);
		expect(summarize(diff).some((l) => l.startsWith('Removes 2 shapes from Rhodes & Wills'))).toBe(true);
	});

	it('an unrecognised folder becomes a new layer that starts off', () => {
		const diff = landDiff(rows, [OLD], [OLD, OTHER]);
		expect(diff.newLayers).toEqual([expect.objectContaining({ startsOff: true })]);
		expect(summarize(diff).at(-1)).toMatch(/off until someone switches it on$/);
	});

	it('adding an older copy of land already drawn changes nothing', () => {
		const diff = landDiff(rows, [NEW], [NEW, OLD]);
		// Tract B is only in the old file, so that one is new; Tract A stays drawn from the newer file.
		expect(diff.added.map((a) => a.name)).toEqual(['Tract B']);
		expect(diff.replaced).toEqual([]);
		expect(noChange(landDiff(rows, [OLD, NEW], [OLD, NEW]))).toBe(true);
	});

	it('summarizes additions with their acres', () => {
		const lines = summarize(landDiff(rows, [OLD], [OLD, NEW]));
		expect(lines[0]).toMatch(/^Adds 1 shape to Rhodes & Wills · Surface use agreement · [\d.,]+ acres$/);
		expect(lines[1]).toBe('Replaces 1 shape drawn from Land 2024.kmz');
	});

	it('works out acres from a polygon', () => {
		// 0.01° square at 32°N: about 944 m × 1105 m ≈ 258 acres.
		const acres = acresOf({ polygons: [[square(-103.2, 32.1) as [number, number][]]] })!;
		expect(acres).toBeGreaterThan(250);
		expect(acres).toBeLessThan(265);
		expect(acresOf({ polygons: [] })).toBeNull();
	});

	it('changes the source list by one entry', () => {
		expect(changedSources(['Maps'], '/Maps/Land 2026.kmz/', 'add')).toEqual(['Maps']); // already inside a listed folder
		expect(changedSources([OLD], NEW, 'add')).toEqual([OLD, NEW]);
		expect(changedSources([OLD, NEW], 'maps/land 2024.kmz', 'remove')).toEqual([NEW]);
	});
});
