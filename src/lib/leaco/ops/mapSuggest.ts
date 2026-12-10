import { z } from 'zod';
import { inSources, landAreasFromPlaces, sameShape, type AreaRow, type LandArea } from './landAreas';
import { acresOf, boundsOfAreas } from './landDiff';

/**
 * Claude's suggestions for Admin → Map: which map files (KMZ) not on the map hold LeaCo land.
 * This part is pure: which files to judge, the facts Claude is given about one file, and the
 * reply it must give. The call itself is `src/lib/server/leaco/mapSuggest.ts`.
 *
 * Claude gets names, KML folder names, descriptions and counts, plus what the map's own code
 * already works out (which property and kind each shape would be filed under, and which shapes
 * the map already draws from another file). It never gets coordinates. An admin decides every
 * file; Claude only suggests.
 */

export const SUGGEST_PER_RUN = 10;
const MAX_PLACEMARKS = 60;
const MAX_FOLDERS = 30;
const MAX_TEXT = 200;
/** About 5 km, in degrees: "near land already on the map". */
const NEAR_DEG = 0.05;

export type Verdict = 'LAND' | 'NOT_LAND' | 'OLDER_COPY' | 'UNSURE';

/** One stored KMZ, as the suggester sees it. */
export type SuggestFile = {
	id: string;
	path: string;
	contentHash: string | null;
	modifiedAt: Date | string | null;
	/** Lines and polygons in the file (a file of only pins holds no land outlines). */
	shapes: number;
};

/** The version a suggestion was made for: the content hash, or the last change time. */
export function fileVersion(f: Pick<SuggestFile, 'contentHash' | 'modifiedAt'>): string {
	const t = f.modifiedAt ? new Date(f.modifiedAt).toISOString() : 'none';
	return (f.contentHash ?? `t:${t}`).slice(0, 120);
}

const time = (d: Date | string | null) => (d ? new Date(d).getTime() : 0);

/**
 * The files to judge this run, newest first: KMZs with at least one line or polygon, not on the
 * map already, with no suggestion for their current version (a changed file is judged again).
 */
export function filesToJudge(files: SuggestFile[], judged: Map<string, string>, sources: string[], limit = SUGGEST_PER_RUN): SuggestFile[] {
	return files
		.filter((f) => f.shapes > 0 && !inSources(f.path, sources) && judged.get(f.id) !== fileVersion(f))
		.sort((a, b) => time(b.modifiedAt) - time(a.modifiedAt) || a.path.localeCompare(b.path))
		.slice(0, limit);
}

const fileName = (path: string) => path.split('/').pop() ?? path;
const folderOf = (path: string) => path.split('/').slice(0, -1).join('/');
const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const clip = (s: string | null | undefined, n = MAX_TEXT) => {
	const t = (s ?? '')
		.replace(/<[^>]*>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/\s+/g, ' ')
		.trim();
	return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const round = (n: number | null) => (n === null ? null : Math.round(n));

export type SuggestFacts = {
	file: { name: string; folder: string; modified: string | null };
	shapeCounts: { polygons: number; lines: number; pins: number };
	kmlFolders: { folder: string; placemarks: number }[];
	placemarks: { name: string; folder: string; type: string; description: string }[];
	placemarksNotListed: number;
	/** How the map's own rules would file this file's shapes if it were added. */
	wouldBeFiledAs: { place: string; kind: string; shapes: number; acres: number | null }[];
	/** This file's shapes against the land the map draws now. */
	comparedWithTheMap: {
		newShapes: number;
		newShapesNearLandOnTheMap: number;
		sameShapesAsFilesOnTheMap: { file: string; modified: string | null; shapes: number; thisFileIsOlder: boolean }[];
	};
	/** The properties and groups the map shows LeaCo land on today. */
	landOnTheMapNow: string[];
};

/**
 * The facts about one file. `rows` are every stored placemark (all map files), `sources` the
 * saved list; `current` may be passed in when judging several files against the same map.
 */
export function suggestFacts(file: SuggestFile, rows: AreaRow[], sources: string[], current = landAreasFromPlaces(rows, sources)): SuggestFacts {
	const mine = rows.filter((r) => r.path === file.path);
	const folders = new Map<string, number>();
	for (const r of mine) folders.set(r.kmlFolder ?? '', (folders.get(r.kmlFolder ?? '') ?? 0) + 1);

	// One entry per placemark (a placemark's parts share name and folder), outlines before pins.
	const seen = new Map<string, { name: string; folder: string; type: string; description: string }>();
	for (const r of [...mine].sort((a, b) => Number(a.geometryType === 'Point') - Number(b.geometryType === 'Point'))) {
		const key = `${r.kmlFolder ?? ''}\u0000${r.name ?? ''}`;
		if (!seen.has(key)) seen.set(key, { name: clip(r.name, 120) || '(no name)', folder: r.kmlFolder ?? '', type: r.geometryType, description: clip(r.description) });
	}
	const placemarks = [...seen.values()];

	const own = landAreasFromPlaces(mine, [file.path]);
	const filed = new Map<string, { place: string; kind: string; areas: LandArea[] }>();
	for (const a of own) {
		const key = `${a.groupTitle}\u0000${a.category}`;
		const g = filed.get(key) ?? { place: a.groupTitle, kind: a.category, areas: [] };
		g.areas.push(a);
		filed.set(key, g);
	}

	const near = current.map((a) => boundsOfAreas([a])).filter((b): b is NonNullable<typeof b> => !!b);
	const isNear = (a: LandArea) => {
		const b = boundsOfAreas([a]);
		return !!b && near.some(([[w, s], [e, n]]) => b[0][0] <= e + NEAR_DEG && b[1][0] >= w - NEAR_DEG && b[0][1] <= n + NEAR_DEG && b[1][1] >= s - NEAR_DEG);
	};
	const modifiedOf = new Map(rows.map((r) => [r.path, r.modifiedAt]));
	const same = new Map<string, number>();
	let fresh = 0;
	let freshNear = 0;
	for (const a of own) {
		const match = current.find((c) => c.file !== file.path && sameShape(c, a));
		if (match) same.set(match.file, (same.get(match.file) ?? 0) + 1);
		else {
			fresh++;
			if (isNear(a)) freshNear++;
		}
	}

	return {
		file: { name: fileName(file.path), folder: folderOf(file.path), modified: day(file.modifiedAt) },
		shapeCounts: {
			polygons: mine.filter((r) => r.geometryType === 'Polygon').length,
			lines: mine.filter((r) => r.geometryType === 'LineString').length,
			pins: mine.filter((r) => r.geometryType === 'Point').length
		},
		kmlFolders: [...folders.entries()]
			.filter(([f]) => f)
			.slice(0, MAX_FOLDERS)
			.map(([folder, n]) => ({ folder: clip(folder, 160), placemarks: n })),
		placemarks: placemarks.slice(0, MAX_PLACEMARKS),
		placemarksNotListed: Math.max(0, placemarks.length - MAX_PLACEMARKS),
		wouldBeFiledAs: [...filed.values()].map((g) => {
			const acres = g.areas.map(acresOf).filter((x): x is number => x !== null);
			return { place: g.place, kind: g.kind, shapes: g.areas.length, acres: acres.length ? round(acres.reduce((s, x) => s + x, 0)) : null };
		}),
		comparedWithTheMap: {
			newShapes: fresh,
			newShapesNearLandOnTheMap: freshNear,
			sameShapesAsFilesOnTheMap: [...same.entries()].map(([path, shapes]) => ({
				file: fileName(path),
				modified: day(modifiedOf.get(path) ?? null),
				shapes,
				thisFileIsOlder: time(file.modifiedAt) < time(modifiedOf.get(path) ?? null)
			}))
		},
		landOnTheMapNow: [...new Set(current.map((a) => `${a.groupTitle} · ${a.category}`))].sort()
	};
}

export const SUGGEST_SYSTEM = `You help the admin of LeaCo, an oil and gas operator in southeast New Mexico, keep its map of land up to date. LeaCo's land comes from map files (KMZ) in its Dropbox: owned fee surface, surface use agreements, oil and gas leases, rights granted to others, access roads and rights-of-way, planned projects and possible acquisitions. Dropbox also holds map files that are not LeaCo land: well locations only, other operators' or partners' data, heat maps, pipelines, survey sketches, and older copies of files already on the map.

You are given facts about one map file that is not on the map yet: its name, folder and date, its KML folders and placemarks, how the map's own rules would file its shapes, and how its shapes compare with the land the map draws now. Decide whether an admin should add it.

Reply with:
- "verdict":
  - "LAND": it describes land LeaCo holds, uses or is planning, and would add something the map doesn't show.
  - "OLDER_COPY": nearly all of its shapes are already on the map from a file that is newer (see comparedWithTheMap), so adding it would change nothing useful or would bring back an older outline.
  - "NOT_LAND": it isn't LeaCo land (pins only, someone else's land or data, pipelines, heat maps, sketches).
  - "UNSURE": the names don't say enough to tell.
- "property": the LeaCo property or area it is about, in a few words (e.g. "East Eumont", "Winkler Ranch"); "Several properties" when it covers more than one; or null.
- "reason": one or two short plain sentences for the admin saying why, naming the folders or placemarks that told you. No jargon.
- "olderCopyOf": for OLDER_COPY, the name of the newer file on the map (exactly as given in comparedWithTheMap); otherwise null.

Rules:
- Use only the facts given. Don't guess what a name means beyond what it says; when it could go either way, say UNSURE.
- A file that would add new shapes near land already on the map, in folders that name a kind of land, is usually LAND.
- Never say the admin must add or remove anything; they decide.`;

export const SUGGEST_SCHEMA = {
	type: 'object',
	properties: {
		verdict: { type: 'string', enum: ['LAND', 'NOT_LAND', 'OLDER_COPY', 'UNSURE'] },
		property: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'The LeaCo property or area, in a few words, or null.' },
		reason: { type: 'string', description: 'One or two short plain sentences for the admin.' },
		olderCopyOf: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'For OLDER_COPY, the newer file name as given; otherwise null.' }
	},
	required: ['verdict', 'property', 'reason', 'olderCopyOf'],
	additionalProperties: false
} as const;

export const SuggestOutput = z.object({
	verdict: z.enum(['LAND', 'NOT_LAND', 'OLDER_COPY', 'UNSURE']),
	property: z
		.string()
		.trim()
		.max(80)
		.nullable()
		.transform((p) => p || null),
	reason: z.string().trim().min(1).max(600),
	olderCopyOf: z
		.string()
		.trim()
		.max(300)
		.nullable()
		.transform((p) => p || null)
});
export type SuggestOutput = z.infer<typeof SuggestOutput>;

/**
 * The reply as stored: an OLDER_COPY must name a file it was compared with, or it is only
 * UNSURE (Claude can't point at a file the facts didn't give it).
 */
export function settleReply(reply: SuggestOutput, facts: SuggestFacts, paths: string[]): { verdict: Verdict; property: string | null; reason: string; olderCopyOfPath: string | null } {
	let olderCopyOfPath: string | null = null;
	let verdict: Verdict = reply.verdict;
	if (verdict === 'OLDER_COPY') {
		const named = facts.comparedWithTheMap.sameShapesAsFilesOnTheMap.find((s) => s.file.toLowerCase() === (reply.olderCopyOf ?? '').toLowerCase());
		olderCopyOfPath = named ? (paths.find((p) => fileName(p) === named.file) ?? null) : null;
		if (!olderCopyOfPath) verdict = 'UNSURE';
	}
	return { verdict, property: reply.property, reason: reply.reason, olderCopyOfPath };
}

/** Which suggestions the Suggested list shows first: land, then unsure. */
export const isSuggested = (v: Verdict) => v === 'LAND' || v === 'UNSURE';
