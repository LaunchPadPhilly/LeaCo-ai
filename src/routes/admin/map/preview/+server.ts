import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { inSources, landAreasFromPlaces, type LandArea } from '$lib/leaco/ops/landAreas';
import { acresOf, boundsOfAreas, changedSources, landDiff, noChange, summarize, type MapPreview, type PreviewShape } from '$lib/leaco/ops/landDiff';
import type { LonLat } from '$lib/leaco/ops/types';
import { requireMapManagerApi } from '$lib/server/auth/guards';
import { readPlaceRows } from '$lib/server/leaco/landLayers';
import { mapSources } from '$lib/server/settings';
import type { RequestHandler } from './$types';

/**
 * Admin → Map preview: what adding one file (or folder) to the map's sources, or taking one
 * listed entry out, would change on the map, before anything is saved. Read-only. Computed with
 * the same function the map uses (landDiff → landAreasFromPlaces), against the saved list.
 */
const Query = z.object({
	path: z
		.string()
		.trim()
		.min(1)
		.max(300)
		.transform((p) => p.replace(/^\/+|\/+$/g, '')),
	op: z.enum(['add', 'remove'])
});

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const pt = (p: LonLat): LonLat => [r5(p[0]), r5(p[1])];
const shape = (a: LandArea): PreviewShape => ({
	name: a.name,
	kind: a.kind,
	category: a.category,
	groupTitle: a.groupTitle,
	file: a.file,
	acres: acresOf(a),
	points: a.points.map(pt),
	lines: a.lines.map((l) => l.map(pt)),
	polygons: a.polygons.map((poly) => poly.map((ring) => ring.map(pt)))
});

/** Bounds grown by a share of their size (at least ~1 km), for the land around a change. */
function grow([[w, s], [e, n]]: [LonLat, LonLat], share = 0.6): [LonLat, LonLat] {
	const dx = Math.max((e - w) * share, 0.01);
	const dy = Math.max((n - s) * share, 0.01);
	return [
		[w - dx, s - dy],
		[e + dx, n + dy]
	];
}
const overlaps = (a: LandArea, [[w, s], [e, n]]: [LonLat, LonLat]) => {
	const b = boundsOfAreas([a]);
	return !!b && b[0][0] <= e && b[1][0] >= w && b[0][1] <= n && b[1][1] >= s;
};

export const GET: RequestHandler = async ({ locals, url }) => {
	requireMapManagerApi(locals.user);
	const parsed = Query.safeParse({ path: url.searchParams.get('path') ?? '', op: url.searchParams.get('op') ?? '' });
	if (!parsed.success) return json({ message: 'Give one Dropbox path and add or remove.' }, { status: 400 });
	const { path, op } = parsed.data;

	const [rows, sources] = await Promise.all([readPlaceRows(), mapSources()]);
	if (op === 'add' && !rows.some((r) => inSources(r.path, [path]))) {
		return json({ message: 'No map file with shapes is stored at that path.' }, { status: 404 });
	}
	if (op === 'remove' && !sources.some((s) => s.toLowerCase() === path.toLowerCase())) {
		return json({ message: 'That path isn’t in the map’s list.' }, { status: 404 });
	}

	const diff = landDiff(rows, sources, changedSources(sources, path, op));
	const own = noChange(diff) ? landAreasFromPlaces(rows, [path]) : [];
	const bounds = diff.bounds ?? boundsOfAreas(own);
	const near = bounds ? grow(bounds) : null;

	const preview: MapPreview = {
		op,
		path,
		summary: summarize(diff),
		noChange: noChange(diff),
		added: diff.added.map(shape),
		removed: diff.removed.map(shape),
		replaced: diff.replaced.map((r) => ({ before: shape(r.before), after: shape(r.after) })),
		context: near ? diff.unchanged.filter((a) => overlaps(a, near)).map(shape) : [],
		own: own.map(shape),
		bounds
	};
	return json(preview);
};
