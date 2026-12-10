import { describe, expect, it } from 'vitest';
import type { AreaRow } from '../../src/lib/leaco/ops/landAreas';
import { SuggestOutput, fileVersion, filesToJudge, settleReply, suggestFacts, type SuggestFile } from '../../src/lib/leaco/ops/mapSuggest';

/** Made-up files and shapes; folder words follow the rules in landAreas.ts. */
const ON_MAP = 'Maps/Land 2026.kmz';
const OLDER = 'Maps/Archive/Land 2024.kmz';
const NEW = 'Maps/New tracts.kmz';
const PINS = 'Wells/Well pins.kmz';
const FAR = 'Partners/Texas heatmap.kmz';

const square = (x: number, y: number, d = 0.01) => [
	[x, y],
	[x + d, y],
	[x + d, y + d],
	[x, y + d],
	[x, y]
];
const poly = (path: string, kmlFolder: string, name: string, at: [number, number], modifiedAt: string, description: string | null = null): AreaRow => ({
	name,
	description,
	kmlFolder,
	geometryType: 'Polygon',
	latitude: at[1],
	longitude: at[0],
	coordinates: square(at[0], at[1]),
	path,
	modifiedAt
});
const pin = (path: string, name: string, at: [number, number], modifiedAt: string): AreaRow => ({
	name,
	description: null,
	kmlFolder: 'Wells',
	geometryType: 'Point',
	latitude: at[1],
	longitude: at[0],
	coordinates: null,
	path,
	modifiedAt
});

const rows: AreaRow[] = [
	poly(ON_MAP, 'LeaCo Surface Use Agreements/Rhodes', 'Tract A', [-103.2, 32.1], '2026-11-01'),
	poly(ON_MAP, 'LeaCo Surface Use Agreements/Rhodes', 'Tract B', [-103.25, 32.1], '2026-11-01'),
	poly(OLDER, 'LeaCo Surface Use Agreements/Rhodes', 'Tract A', [-103.2, 32.1], '2024-05-01'),
	poly(OLDER, 'LeaCo Surface Use Agreements/Rhodes', 'Tract B', [-103.25, 32.1], '2024-05-01'),
	poly(NEW, 'EEU Fee Surface', 'Section 12 tract', [-103.22, 32.12], '2026-12-01', '<b>Bought</b> Nov 2026 &amp; recorded'),
	pin(PINS, 'MLMU 244', [-103.2, 32.1], '2026-10-01'),
	poly(FAR, 'Active wells (hex bins)', 'Hex 1', [-101.0, 31.0], '2026-09-01')
];
const sources = [ON_MAP];
const file = (path: string, over: Partial<SuggestFile> = {}): SuggestFile => ({
	id: path,
	path,
	contentHash: `h-${path}`,
	modifiedAt: rows.find((r) => r.path === path)?.modifiedAt ?? null,
	shapes: rows.filter((r) => r.path === path && r.geometryType !== 'Point').length,
	...over
});

describe('which map files Claude judges', () => {
	const files = [ON_MAP, OLDER, NEW, PINS, FAR].map((p) => file(p));
	it('files with outlines that are not on the map, newest first', () => {
		expect(filesToJudge(files, new Map(), sources).map((f) => f.path)).toEqual([NEW, FAR, OLDER]);
	});
	it('skips a file judged at its current version, and judges it again once it changes', () => {
		const judged = new Map([[NEW, fileVersion(file(NEW))]]);
		expect(filesToJudge(files, judged, sources).map((f) => f.path)).not.toContain(NEW);
		const changed = files.map((f) => (f.path === NEW ? { ...f, contentHash: 'h-new-2' } : f));
		expect(filesToJudge(changed, judged, sources).map((f) => f.path)).toContain(NEW);
	});
	it('at most the run limit', () => {
		expect(filesToJudge(files, new Map(), sources, 2)).toHaveLength(2);
	});
	it('a file inside a listed folder is already on the map', () => {
		expect(filesToJudge(files, new Map(), ['Maps']).map((f) => f.path)).toEqual([FAR]);
	});
});

describe('the facts Claude is given about a file', () => {
	it('a new tract near land on the map: how the map would file it, with no coordinates', () => {
		const facts = suggestFacts(file(NEW), rows, sources);
		expect(facts.file).toEqual({ name: 'New tracts.kmz', folder: 'Maps', modified: '2026-12-01' });
		expect(facts.wouldBeFiledAs).toEqual([expect.objectContaining({ place: 'East Eumont', kind: expect.any(String), shapes: 1 })]);
		expect(facts.comparedWithTheMap).toEqual({ newShapes: 1, newShapesNearLandOnTheMap: 1, sameShapesAsFilesOnTheMap: [] });
		expect(facts.placemarks[0]).toEqual({ name: 'Section 12 tract', folder: 'EEU Fee Surface', type: 'Polygon', description: 'Bought Nov 2026 & recorded' });
		const text = JSON.stringify(facts);
		expect(text).not.toMatch(/-103\.|32\.1/);
	});
	it('an older copy: every shape already drawn from a newer file on the map', () => {
		const facts = suggestFacts(file(OLDER), rows, sources);
		expect(facts.comparedWithTheMap.newShapes).toBe(0);
		expect(facts.comparedWithTheMap.sameShapesAsFilesOnTheMap).toEqual([{ file: 'Land 2026.kmz', modified: '2026-11-01', shapes: 2, thisFileIsOlder: true }]);
	});
	it('a far-off file is new but not near LeaCo land', () => {
		const facts = suggestFacts(file(FAR), rows, sources);
		expect(facts.comparedWithTheMap.newShapes).toBe(1);
		expect(facts.comparedWithTheMap.newShapesNearLandOnTheMap).toBe(0);
		expect(facts.landOnTheMapNow).toEqual([expect.stringContaining('Rhodes')]);
	});
});

describe("Claude's reply", () => {
	const reply = (over: object) => SuggestOutput.parse({ verdict: 'LAND', property: 'East Eumont', reason: 'Fee surface on East Eumont.', olderCopyOf: null, ...over });
	const paths = rows.map((r) => r.path);
	it('parses a valid reply, and empty strings become null', () => {
		expect(reply({ property: '' }).property).toBeNull();
	});
	it('rejects a reply that is not one of the verdicts or has no reason', () => {
		expect(SuggestOutput.safeParse({ verdict: 'MAYBE', property: null, reason: 'x', olderCopyOf: null }).success).toBe(false);
		expect(SuggestOutput.safeParse({ verdict: 'LAND', property: null, reason: ' ', olderCopyOf: null }).success).toBe(false);
	});
	it('an older copy names the newer file it was compared with', () => {
		const facts = suggestFacts(file(OLDER), rows, sources);
		const settled = settleReply(reply({ verdict: 'OLDER_COPY', olderCopyOf: 'Land 2026.kmz' }), facts, paths);
		expect(settled).toMatchObject({ verdict: 'OLDER_COPY', olderCopyOfPath: ON_MAP });
	});
	it('an older copy of a file it was never shown is only "not sure"', () => {
		const facts = suggestFacts(file(OLDER), rows, sources);
		expect(settleReply(reply({ verdict: 'OLDER_COPY', olderCopyOf: 'Something else.kmz' }), facts, paths)).toMatchObject({ verdict: 'UNSURE', olderCopyOfPath: null });
	});
});
