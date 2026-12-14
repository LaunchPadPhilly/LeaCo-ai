import { landLayerOf } from './mapFeatures';
import { LAND_KIND, type LandKind } from './mapStyle';
import type { LonLat, Polygon, PropertyKey } from './types';

/**
 * LeaCo's land as its own map files describe it: owned fee surface, surface use agreements,
 * oil & gas leases, rights granted to others, access roads and rights-of-way, planned projects
 * and possible acquisitions. Read from the KMZ files an admin names as the map's sources
 * (Admin → Map), so adding a shape in Dropbox adds it to the map; nothing here is invented.
 *
 * Each shape is sorted by the KML folder it sits in, deepest folder first: a folder whose name
 * says what the land is ("LeaCo Surface Use Agreements", "EEU Fee Surface", "PRODUCING ASSETS")
 * sets the kind, and the names below it (or the folder itself, or the shape) say which property
 * it belongs to. A shape whose folders say nothing known is kept as `other`, under the folder's
 * own name, and starts switched off. Pure, so it is unit-testable.
 *
 * A file an admin marks as a prospect (Admin → Map, `map.prospects`) is a place LeaCo is looking
 * at buying, not land it holds: every shape in it is a possible acquisition, whatever its folders
 * say, on a layer named for the file in one "Prospects" group. Possible acquisitions, marked or
 * found by folder name, are shown to admins only (`withoutProspects`, landPlaces.ts).
 */

/** The map layer one kind of land on one property (or new group) is drawn on. */
export type LandLayerKey = `land:${string}`;

export type LandArea = {
	layer: LandLayerKey;
	kind: LandKind;
	/** Layer name in the panel: the kind's label, or for `other` the folder it came from. */
	category: string;
	/** Panel group: a property's key, or `x-…` for land on no known property. */
	group: string;
	groupTitle: string;
	property: PropertyKey | null;
	name: string;
	/** The placemark's description, tags removed. */
	note: string;
	/** Dropbox path of the KMZ, and the KML folder inside it. */
	file: string;
	folder: string;
	points: LonLat[];
	lines: LonLat[][];
	polygons: Polygon[];
};

/** One stored placemark part (DocumentPlace) with its file. */
export type AreaRow = {
	name: string | null;
	description: string | null;
	/** KML folder path inside the file; missing in rows stored before folders were read. */
	kmlFolder?: string | null;
	geometryType: string;
	latitude: number;
	longitude: number;
	coordinates: unknown;
	path: string;
	modifiedAt: Date | string | null;
};

/** Folder words for each kind, checked in this order (so "possible acquisition" isn't read as owned). */
const KIND_RULES: [Exclude<LandKind, 'other'>, RegExp][] = [
	['possible', /\b(possible|prospective|potential)\b|acquisition targets?/i],
	['sua', /surface use|\bSUAs?\b|surface leases?/i],
	['rights', /rights? granted|granted to/i],
	// "LeaCo Freshwater Surface": a named tract of LeaCo's surface (not "LeaCo Surface" alone, the whole file).
	['owned', /fee surface|surface land|\bowned\b|\bleaco(\s+(?!surface\b)[\w&'-]+)+\s+surface\s*$/i],
	['lease', /producing (assets|properties)|\blease (areas?|outlines?)\b|\b(oil|o)\s*(&|and)\s*(gas|g) leases?|mineral leases?/i],
	['access', /\baccess\b|rights?[- ]of[- ]way|\bROW\b|easements?/i],
	['planned', /\b(planned|proposed|future)\b/i]
];

/** Names that mean one of LeaCo's properties. */
const PROPERTY_NAMES: [PropertyKey, RegExp][] = [
	['mlmu', /\bMLMU?\b|\bmyers\b|\blanglie\b/i],
	['eeu', /\bEEU\b|east eumont/i],
	['rw', /\brhodes\b|\bwills\b/i],
	// "Winkler County" is the whole county (e.g. a county-wide easement file), not the ranch.
	['winkler', /\bwinkler\b(?!\s+(county|co\b\.?))/i],
	['crawford', /\bcrawford\b/i]
];
export const PROPERTY_TITLES: Record<PropertyKey, string> = {
	mlmu: 'Myers Langlie Mattix',
	eeu: 'East Eumont',
	rw: 'Rhodes & Wills',
	winkler: 'Winkler Ranch',
	crawford: 'Crawford Ranch'
};

/** Kept in step with landPlaces.ts: the Winkler boundary is its own layer. */
export const isWinklerBoundaryName = (name: string) => name.startsWith('Winkler Ranch');

/** KML folder path → folder names. extract.ts joins with "/", but a name may itself hold " / ". */
export const folderSegments = (folder: string | null | undefined) =>
	(folder ?? '')
		.split(/(?<! )\/(?! )/)
		.map((s) => s.trim())
		.filter(Boolean);

/** The kind a folder path says, deepest folder first, with the index of the folder that said it. */
export function kindOf(segments: string[]): { kind: Exclude<LandKind, 'other'>; at: number } | null {
	for (let i = segments.length - 1; i >= 0; i--) {
		for (const [kind, re] of KIND_RULES) if (re.test(segments[i])) return { kind, at: i };
	}
	return null;
}

/** A file or folder about all of Winkler County: there, only "Winkler Ranch" means the ranch. */
const WINKLER_COUNTY = /\bwinkler\s+(county|co\b\.?)/i;
const WINKLER_RANCH = /\bwinkler\s+ranch\b/i;

/** The property a name means. `countyWide`: the shape sits in a Winkler County file (see `isCountyWide`). */
export function propertyOf(text: string, countyWide = false): PropertyKey | null {
	for (const [key, re] of PROPERTY_NAMES) {
		if (key === 'winkler' && countyWide) {
			if (WINKLER_RANCH.test(text)) return key;
		} else if (re.test(text)) return key;
	}
	return null;
}

/** Whether a file name or KML folder says the file covers all of Winkler County. */
export const isCountyWide = (texts: string[]) => texts.some((t) => WINKLER_COUNTY.test(t));

const COLOR_SUFFIX = /\s*[-–]\s*(white|yellow|green|blue|red|orange|purple|pink|gr[ae]y|black|brown)\s*$/i;
const LEGAL = [/\bT\s*\d+\s*[NS]\s*R\s*\d+\s*[EW]\b/gi, /\b([NSEW]{1,2}\d*(\/\d+)?\s+)?sec(tion)?\.?\s*\d+\b/gi, /\b[TR]\s*\d+\s*[NSEW]\b/gi];
const KIND_WORDS = /\b(leaco|suas?|surface use agreements?|surface leases?|fee surface|surface land|surface|producing (assets|properties)|leases?|kmz|outlines?|boundary|layers?)\b/gi;

/** A group title from a folder or shape name, without legal descriptions, kind words or colour tags; '' when nothing is left. */
export function titleOf(text: string): string {
	let t = text.replace(COLOR_SUFFIX, '');
	for (const re of LEGAL) t = t.replace(re, ' ');
	t = t.replace(KIND_WORDS, ' ').replace(/[_]+/g, ' ').replace(/\s*[-–,&/]\s*$/g, '').replace(/^\s*[-–,&/]\s*/g, '');
	t = t.replace(/\s+/g, ' ').trim();
	return /[a-z]{2}/i.test(t) ? t : '';
}

export const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40) || 'x';

export const OTHER_LAND = { key: 'x-other-land', title: 'Other LeaCo land' };
export const MORE_LAYERS = { key: 'x-more', title: 'More in LeaCo’s map files' };
export const PROSPECTS = { key: 'x-prospects', title: 'Prospects' };

/** True when the file is one an admin marked as a prospect (its exact path, case aside). */
export const isProspect = (path: string, prospects: string[]) => {
	const p = path.replace(/^\/+/, '').toLowerCase();
	return prospects.some((s) => s.replace(/^\/+/, '').toLowerCase() === p);
};

/** Which layer kind a land layer key holds. */
export function kindOfLayer(id: LandLayerKey): LandKind {
	const k = id.split(':')[2] ?? '';
	if (k.startsWith('possible-')) return 'possible';
	return k.startsWith('other') ? 'other' : k in LAND_KIND ? (k as LandKind) : 'other';
}

export const isLandLayer = (id: string): id is LandLayerKey => /^land:[a-z0-9-]+:[a-z0-9-]+$/.test(id);

/** `other` layers are listed but start off: a map file may hold heatmaps or competitors' sites. */
export const landLayerDefault = (id: LandLayerKey) => kindOfLayer(id) !== 'other';

/** True when the path is one of the sources, or inside one (a source may be a file or a folder). */
export function inSources(path: string, sources: string[]): boolean {
	const p = path.replace(/^\/+/, '').toLowerCase();
	return sources.some((s) => {
		const src = s.replace(/^\/+|\/+$/g, '').toLowerCase();
		return !!src && (p === src || p.startsWith(`${src}/`));
	});
}

const isLonLat = (v: unknown): v is LonLat => Array.isArray(v) && v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]);
const vertices = (v: unknown): LonLat[] => (Array.isArray(v) ? v.filter(isLonLat).map(([x, y]) => [x, y] as LonLat) : []);
const fileName = (path: string) => path.split('/').pop() ?? path;
const fileStem = (path: string) => fileName(path).replace(/\.km[lz]$/i, '');
const plain = (html: string | null) =>
	(html ?? '')
		.replace(/<[^>]*>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 400);

/**
 * A file named for one kind of land ("Chevron SUAs.kmz", "Rhodes Yates Producing Properties.kmz")
 * says the kind when its folders don't. A file of many layers ("…Master_All_Layers…") doesn't:
 * its name says nothing about any one shape in it.
 */
const MULTI_LAYER_FILE = /master|layers/i;

/**
 * Where a shape goes: its kind, layer name and group. The file name counts as the outermost
 * folder. When neither says a kind, the Dropbox folder the file sits in may ("Maps/LeaCo
 * SUAs/E2 Section 26 T26SR37E.kmz"), except for a many-layer file. A prospect file's shapes all go
 * on one layer named for the file, in the Prospects group.
 */
export function placeOf(folderNames: string[], name: string, path: string, prospect = false) {
	const stem = fileStem(path);
	if (prospect) {
		const category = stem.replace(/_+/g, ' ').trim() || 'Prospect';
		return { kind: 'possible' as const, category, layer: `land:${PROSPECTS.key}:possible-${slug(category)}` as LandLayerKey, property: null, group: PROSPECTS };
	}
	const multi = MULTI_LAYER_FILE.test(stem);
	let segments = multi ? folderNames : [stem, ...folderNames];
	let found = kindOf(segments);
	const dropboxFolder = path.split('/').slice(-2, -1)[0]?.trim();
	if (!found && !multi && dropboxFolder) {
		const outer = kindOf([dropboxFolder]);
		if (outer) {
			segments = [dropboxFolder, ...segments];
			found = outer;
		}
	}
	if (!found) {
		const county = isCountyWide([stem, ...folderNames]);
		const prop = [...folderNames, name, stem].map((t) => propertyOf(t, county)).find(Boolean) ?? null;
		const category = titleOf(folderNames.at(-1) ?? '') || folderNames.at(-1) || stem;
		const group = prop ? { key: prop, title: PROPERTY_TITLES[prop] } : MORE_LAYERS;
		return { kind: 'other' as const, category, layer: `land:${group.key}:other-${slug(category)}` as LandLayerKey, property: prop, group };
	}
	const near = [...segments.slice(found.at + 1), segments[found.at], name];
	const county = isCountyWide([stem, ...folderNames]);
	const prop = [...near, stem, ...segments.slice(0, found.at)].map((t) => propertyOf(t, county)).find(Boolean) ?? null;
	let group = prop ? { key: prop as string, title: PROPERTY_TITLES[prop] } : null;
	if (!group) {
		const title = near.map(titleOf).find(Boolean);
		group = title ? { key: `x-${slug(title)}`, title } : OTHER_LAND;
	}
	return { kind: found.kind, category: LAND_KIND[found.kind].label, layer: `land:${group.key}:${found.kind}` as LandLayerKey, property: prop, group };
}

/** Same placemark in two files: same kind, same name (spacing and case aside), first vertex within ~1 km. */
export const sameShape = (a: LandArea, b: LandArea) => {
	if (a.kind !== b.kind || a.name.replace(/\s+/g, '').toLowerCase() !== b.name.replace(/\s+/g, '').toLowerCase()) return false;
	const p = a.polygons[0]?.[0]?.[0] ?? a.lines[0]?.[0] ?? a.points[0];
	const q = b.polygons[0]?.[0]?.[0] ?? b.lines[0]?.[0] ?? b.points[0];
	return !!p && !!q && Math.abs(p[0] - q[0]) < 0.01 && Math.abs(p[1] - q[1]) < 0.01;
};

/** How well a copy says where it belongs: a property beats a named group beats "Other LeaCo land". */
const rank = (a: LandArea) => (a.property ? 2 : a.group === OTHER_LAND.key || a.group === MORE_LAYERS.key ? 0 : 1);

/**
 * Builds the land areas from the source files' placemarks. Parts of one placemark (a point
 * and its outline) merge into one area; when a polygon or line exists, its label point is
 * dropped. A shape found in several files is drawn once: the copy that best says where it
 * belongs, then the newest file. Shapes the fixed Winkler layers already draw (the boundary,
 * planned roads, lines, pads, Oncor) are skipped. `prospects`: the files an admin marked as prospects.
 */
export function landAreasFromPlaces(rows: AreaRow[], sources: string[], prospects: string[] = []): LandArea[] {
	const time = (r: AreaRow) => (r.modifiedAt ? new Date(r.modifiedAt).getTime() : 0);
	const byFile = new Map<string, number>();
	const parts = new Map<string, LandArea>();

	for (const r of rows) {
		if (!inSources(r.path, sources)) continue;
		const segments = folderSegments(r.kmlFolder);
		const name = r.name?.trim() || segments.at(-1) || 'Unnamed';
		if (isWinklerBoundaryName(name) || landLayerOf(name, undefined)) continue;
		byFile.set(r.path, time(r));
		const key = `${r.path}\u0000${r.kmlFolder ?? ''}\u0000${name}`;
		let area = parts.get(key);
		if (!area) {
			const at = placeOf(segments, name, r.path, isProspect(r.path, prospects));
			area = {
				layer: at.layer,
				kind: at.kind,
				category: at.category,
				group: at.group.key,
				groupTitle: at.group.title,
				property: at.property,
				name,
				note: plain(r.description),
				file: r.path,
				folder: segments.join(' / '),
				points: [],
				lines: [],
				polygons: []
			};
			parts.set(key, area);
		}
		const coords = vertices(r.coordinates);
		if (r.geometryType === 'Point') area.points.push([r.longitude, r.latitude]);
		else if (r.geometryType === 'LineString' && coords.length >= 2) area.lines.push(coords);
		else if (r.geometryType === 'Polygon' && coords.length >= 3) area.polygons.push([coords]);
	}

	const merged = [...parts.values()]
		.map((a) => (a.polygons.length || a.lines.length ? { ...a, points: [] } : a))
		.filter((a) => a.points.length || a.lines.length || a.polygons.length)
		.sort((a, b) => rank(b) - rank(a) || (byFile.get(b.file) ?? 0) - (byFile.get(a.file) ?? 0) || a.file.localeCompare(b.file));

	const kept: LandArea[] = [];
	for (const a of merged) if (!kept.some((k) => sameShape(k, a))) kept.push(a);
	return kept.sort((a, b) => a.layer.localeCompare(b.layer) || a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** The bounding box of some areas, for "Go to". */
export function areaBounds(areas: LandArea[]): [LonLat, LonLat] | null {
	const pts = areas.flatMap((a) => [...a.points, ...a.lines.flat(), ...a.polygons.flat(2)]);
	if (!pts.length) return null;
	const xs = pts.map((p) => p[0]);
	const ys = pts.map((p) => p[1]);
	return [
		[Math.min(...xs), Math.min(...ys)],
		[Math.max(...xs), Math.max(...ys)]
	];
}
