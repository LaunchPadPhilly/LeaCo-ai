import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { inSources, landAreasFromPlaces, type LandArea } from '$lib/leaco/ops/landAreas';
import { acresOf, boundsOfAreas, changedSourcesMany, landDiff, noChange, summarize, type MapPreview, type PreviewShape } from '$lib/leaco/ops/landDiff';
import type { LonLat } from '$lib/leaco/ops/types';
import { requireMapManagerApi } from '$lib/server/auth/guards';
import { readPlaceRows } from '$lib/server/leaco/landLayers';
import { mapProspects, mapSources } from '$lib/server/settings';
import type { RequestHandler } from './$types';

/**
 * Admin → Map preview: what adding files (or folders) to the map's sources, or taking listed
 * entries out, would change on the map, before anything is saved. One `path` or several (the
 * screen's ticked files), all added or all taken out together. Read-only. Computed with the same
 * function the map uses (landDiff → landAreasFromPlaces), against the saved list.
 */
const PREVIEW_MAX = 100;
const Query = z.object({
	paths: z
		.array(
			z
				.string()
				.trim()
				.min(1)
				.max(300)
				.transform((p) => p.replace(/^\/+|\/+$/g, ''))
		)
		.min(1)
		.max(PREVIEW_MAX)
		.transform((ps) => [...new Set(ps)]),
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
	const parsed = Query.safeParse({ paths: url.searchParams.getAll('path'), op: url.searchParams.get('op') ?? '' });
	if (!parsed.success) return json({ message: `Give 1 to ${PREVIEW_MAX} Dropbox paths and add or remove.` }, { status: 400 });
	const { paths, op } = parsed.data;

	const [rows, sources, prospects] = await Promise.all([readPlaceRows(), mapSources(), mapProspects()]);
	const one = paths.length === 1;
	if (op === 'add' && paths.some((path) => !rows.some((r) => inSources(r.path, [path])))) {
		return json({ message: one ? 'No map file with shapes is stored at that path.' : 'One of these files is no longer stored.' }, { status: 404 });
	}
	if (op === 'remove' && paths.some((path) => !sources.some((s) => s.toLowerCase() === path.toLowerCase()))) {
		return json({ message: one ? 'That path isn’t in the map’s list.' : 'One of these isn’t in the map’s list any more.' }, { status: 404 });
	}

	const diff = landDiff(rows, sources, changedSourcesMany(sources, paths, op), prospects);
	const own = noChange(diff) ? landAreasFromPlaces(rows, paths, prospects) : [];
	const bounds = diff.bounds ?? boundsOfAreas(own);
	const near = bounds ? grow(bounds) : null;

	const preview: MapPreview = {
		op,
		paths,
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
