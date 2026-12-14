import { inSources, landAreasFromPlaces, sameShape, type AreaRow, type LandArea } from './landAreas';
import type { LonLat, Polygon } from './types';

/**
 * What changing the map's source list (Admin → Map) does to the land on the map, before it is
 * saved. Both sides come from `landAreasFromPlaces`, the function the map itself uses, so the
 * preview can't disagree with what saving draws. Adding a file can do more than add: when it
 * draws the same area as a file already listed and is newer, it replaces that copy. Pure.
 */

export type Replaced = { before: LandArea; after: LandArea };

export type LandDiff = {
	added: LandArea[];
	removed: LandArea[];
	replaced: Replaced[];
	/** Areas on the map before and after, untouched: drawn faintly around the change. */
	unchanged: LandArea[];
	/** Layers that exist only after the change (`other` ones start switched off). */
	newLayers: { layer: string; category: string; groupTitle: string; startsOff: boolean }[];
	/** Layers that disappear with the change. */
	goneLayers: { layer: string; category: string; groupTitle: string }[];
	/** South-west and north-east corners of everything that changes; null when nothing does. */
	bounds: [LonLat, LonLat] | null;
};

const geometryOf = (a: LandArea) => JSON.stringify([a.points, a.lines, a.polygons]);

/** Same area, same layer, same file, same outline. */
const identical = (a: LandArea, b: LandArea) => a.file === b.file && a.layer === b.layer && geometryOf(a) === geometryOf(b);

export function diffAreas(before: LandArea[], after: LandArea[]): LandDiff {
	const added: LandArea[] = [];
	const replaced: Replaced[] = [];
	const unchanged: LandArea[] = [];
	const matched = new Set<LandArea>();

	for (const a of after) {
		const b = before.find((x) => !matched.has(x) && identical(x, a)) ?? before.find((x) => !matched.has(x) && sameShape(x, a));
		if (!b) {
			added.push(a);
			continue;
		}
		matched.add(b);
		if (identical(b, a)) unchanged.push(a);
		else replaced.push({ before: b, after: a });
	}
	const removed = before.filter((b) => !matched.has(b));

	const layersOf = (areas: LandArea[]) => new Map(areas.map((a) => [a.layer, a]));
	const beforeLayers = layersOf(before);
	const afterLayers = layersOf(after);
	const newLayers = [...afterLayers.values()]
		.filter((a) => !beforeLayers.has(a.layer))
		.map((a) => ({ layer: a.layer, category: a.category, groupTitle: a.groupTitle, startsOff: a.kind === 'other' }));
	const goneLayers = [...beforeLayers.values()]
		.filter((a) => !afterLayers.has(a.layer))
		.map((a) => ({ layer: a.layer, category: a.category, groupTitle: a.groupTitle }));

	const changed = [...added, ...removed, ...replaced.flatMap((r) => [r.before, r.after])];
	return { added, removed, replaced, unchanged, newLayers, goneLayers, bounds: boundsOfAreas(changed) };
}

/** The diff for one source list against another, from the stored placemarks. */
export function landDiff(rows: AreaRow[], sourcesBefore: string[], sourcesAfter: string[], prospects: string[] = []): LandDiff {
	return diffAreas(landAreasFromPlaces(rows, sourcesBefore, prospects), landAreasFromPlaces(rows, sourcesAfter, prospects));
}

/** The source list with one path added, or with one listed entry taken out. */
export function changedSources(sources: string[], path: string, op: 'add' | 'remove'): string[] {
	const clean = path.replace(/^\/+|\/+$/g, '');
	if (op === 'add') return inSources(clean, sources) ? sources : [...sources, clean];
	return sources.filter((s) => s.replace(/^\/+|\/+$/g, '').toLowerCase() !== clean.toLowerCase());
}

/** The source list with several paths added, or several listed entries taken out (Admin → Map's selection). */
export function changedSourcesMany(sources: string[], paths: string[], op: 'add' | 'remove'): string[] {
	return paths.reduce((list, path) => changedSources(list, path, op), sources);
}

export function boundsOfAreas(areas: LandArea[]): [LonLat, LonLat] | null {
	const pts = areas.flatMap((a) => [...a.points, ...a.lines.flat(), ...a.polygons.flat(2)]);
	if (!pts.length) return null;
	const xs = pts.map((p) => p[0]);
	const ys = pts.map((p) => p[1]);
	return [
		[Math.min(...xs), Math.min(...ys)],
		[Math.max(...xs), Math.max(...ys)]
	];
}

const SQ_M_PER_ACRE = 4046.8564224;

/** Area of one ring in square metres (flat-earth at the ring's latitude: fine at lease scale). */
function ringSqM(ring: LonLat[]): number {
	if (ring.length < 3) return 0;
	const lat0 = (ring.reduce((s, p) => s + p[1], 0) / ring.length) * (Math.PI / 180);
	const mx = 111_320 * Math.cos(lat0);
	const my = 110_540;
	let sum = 0;
	for (let i = 0; i < ring.length; i++) {
		const [x1, y1] = ring[i];
		const [x2, y2] = ring[(i + 1) % ring.length];
		sum += x1 * mx * (y2 * my) - x2 * mx * (y1 * my);
	}
	return Math.abs(sum) / 2;
}

const polygonSqM = (p: Polygon) => ringSqM(p[0] ?? []) - p.slice(1).reduce((s, hole) => s + ringSqM(hole), 0);

/** Acres an area's polygons cover; null when it has none (lines and pins have no area). */
export function acresOf(area: Pick<LandArea, 'polygons'>): number | null {
	if (!area.polygons.length) return null;
	return Math.max(0, area.polygons.reduce((s, p) => s + polygonSqM(p), 0)) / SQ_M_PER_ACRE;
}

const fileName = (path: string) => path.split('/').pop() ?? path;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const acresText = (areas: LandArea[]) => {
	const acres = areas.map(acresOf).filter((a): a is number => a !== null);
	if (!acres.length) return '';
	const total = acres.reduce((s, a) => s + a, 0);
	return ` · ${total >= 10 ? Math.round(total).toLocaleString('en-US') : total.toFixed(1)} acres`;
};

/** Areas by where they go: property (or group) and kind. */
function byPlace(areas: LandArea[]) {
	const groups = new Map<string, LandArea[]>();
	for (const a of areas) {
		const key = `${a.groupTitle}\u0000${a.category}`;
		groups.set(key, [...(groups.get(key) ?? []), a]);
	}
	return [...groups.values()];
}

/** Plain lines for the admin: what saving would change, largest effects first. */
export function summarize(diff: LandDiff): string[] {
	const out: string[] = [];
	for (const g of byPlace(diff.added)) out.push(`Adds ${plural(g.length, 'shape')} to ${g[0].groupTitle} · ${g[0].category}${acresText(g)}`);
	const byFile = new Map<string, Replaced[]>();
	for (const r of diff.replaced) byFile.set(r.before.file, [...(byFile.get(r.before.file) ?? []), r]);
	for (const [file, rs] of byFile) {
		const moved = rs.filter((r) => r.before.layer !== r.after.layer).length;
		const fromOther = rs[0].after.file !== file;
		const what = fromOther ? `drawn from ${fileName(file)}` : `in ${fileName(file)}`;
		out.push(`Replaces ${plural(rs.length, 'shape')} ${what}${moved ? ` (${moved} move to another layer)` : ''}`);
	}
	for (const g of byPlace(diff.removed)) out.push(`Removes ${plural(g.length, 'shape')} from ${g[0].groupTitle} · ${g[0].category}${acresText(g)}`);
	for (const l of diff.newLayers) out.push(`New layer “${l.category}” under ${l.groupTitle}${l.startsOff ? ', off until someone switches it on' : ''}`);
	for (const l of diff.goneLayers) out.push(`The “${l.category}” layer under ${l.groupTitle} goes away`);
	return out;
}

export const noChange = (diff: LandDiff) => !diff.added.length && !diff.removed.length && !diff.replaced.length;

/** A shape as the preview map draws it, coordinates rounded to ~1 m to keep the reply small. */
export type PreviewShape = {
	name: string;
	kind: LandArea['kind'];
	category: string;
	groupTitle: string;
	file: string;
	acres: number | null;
	points: LonLat[];
	lines: LonLat[][];
	polygons: LonLat[][][];
};

export type MapPreview = {
	op: 'add' | 'remove';
	paths: string[];
	summary: string[];
	noChange: boolean;
	added: PreviewShape[];
	removed: PreviewShape[];
	replaced: { before: PreviewShape; after: PreviewShape }[];
	/** Land already on the map near the change, drawn faintly. */
	context: PreviewShape[];
	/** When nothing changes: the file's own shapes, so the admin sees what it holds. */
	own: PreviewShape[];
	bounds: [LonLat, LonLat] | null;
};
