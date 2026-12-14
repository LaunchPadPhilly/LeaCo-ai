import { folderSegments, placeOf, PROPERTY_TITLES } from './landAreas';
import { LAND_KIND, type LandKind } from './mapStyle';
import type { PropertyKey } from './types';

/**
 * Admin → Map's categories: which kinds of land, and which properties, each map file holds, by
 * the same rules the map uses to sort land (`placeOf` in landAreas.ts), so a file's tags match the
 * layers it would draw. Names and KML folders only; no coordinates are needed. Pure.
 */

/** One stored placemark part, without coordinates. */
export type ShapeRow = { path: string; name: string | null; kmlFolder: string | null; geometryType: string };

/** Most shapes first. Empty when the file holds nothing the rules can place. */
export type FileLand = { kinds: LandKind[]; properties: PropertyKey[] };

export const KIND_ORDER: LandKind[] = ['owned', 'sua', 'lease', 'rights', 'access', 'planned', 'possible', 'other'];
export const PROPERTY_ORDER: PropertyKey[] = ['mlmu', 'eeu', 'rw', 'winkler', 'crawford'];

/** Short names for the screen; `other` is land the rules couldn't sort. */
export const KIND_LABEL: Record<LandKind, string> = {
	owned: 'Owned land',
	sua: 'Surface use agreement',
	lease: 'Oil & gas lease',
	rights: 'Rights granted',
	access: 'Access or right-of-way',
	planned: 'Planned',
	possible: 'Possible acquisition',
	other: 'Not sorted'
};
export const PROPERTY_LABEL: Record<PropertyKey, string> = PROPERTY_TITLES;
/** A small key for a kind, in the map's own colours (a pattern fill has no CSS form, so it shows clear). */
export function kindSwatch(k: LandKind): { color: string; fill: string; dashed: boolean } {
	const s = LAND_KIND[k];
	const fill = !s.fill || s.fill === 'none' || !s.fill.startsWith('rgb') ? 'transparent' : s.fill;
	return { color: s.color, fill, dashed: !!s.dash };
}

function ranked<K extends string>(counts: Map<K, number>, order: K[]): K[] {
	return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || order.indexOf(a) - order.indexOf(b));
}

/**
 * Each file's kinds and properties. A placemark counts once however many parts it has. A file
 * with any outline or line is sorted by those alone: its pins are labels and wells, not land.
 */
export function fileLand(rows: ShapeRow[]): Map<string, FileLand> {
	const byFile = new Map<string, Map<string, { segments: string[]; name: string; outline: boolean }>>();
	for (const r of rows) {
		const marks = byFile.get(r.path) ?? new Map();
		byFile.set(r.path, marks);
		const segments = folderSegments(r.kmlFolder);
		const name = r.name?.trim() || segments.at(-1) || 'Unnamed';
		const key = `${r.kmlFolder ?? ''}\u0000${name}`;
		const m = marks.get(key) ?? { segments, name, outline: false };
		if (r.geometryType !== 'Point') m.outline = true;
		marks.set(key, m);
	}
	const out = new Map<string, FileLand>();
	for (const [path, marks] of byFile) {
		const all = [...marks.values()];
		const counted = all.some((m) => m.outline) ? all.filter((m) => m.outline) : all;
		const kinds = new Map<LandKind, number>();
		const props = new Map<PropertyKey, number>();
		for (const m of counted) {
			const at = placeOf(m.segments, m.name, path);
			kinds.set(at.kind, (kinds.get(at.kind) ?? 0) + 1);
			if (at.property) props.set(at.property, (props.get(at.property) ?? 0) + 1);
		}
		out.set(path, { kinds: ranked(kinds, KIND_ORDER), properties: ranked(props, PROPERTY_ORDER) });
	}
	return out;
}

export type ChangedWithin = '' | '7' | '30' | 'older';
export type MapFileFilter = { text: string; property: PropertyKey | ''; kind: LandKind | ''; changed: ChangedWithin };
export const NO_FILTER: MapFileFilter = { text: '', property: '', kind: '', changed: '' };

const DAY = 86_400_000;

/** Whether a file passes the Map screen's filters. `now` is passed in so this stays pure. */
export function passes(f: { path: string; modifiedAt: string | null; land: FileLand }, filter: MapFileFilter, now: number): boolean {
	const text = filter.text.trim().toLowerCase();
	if (text && !f.path.toLowerCase().includes(text)) return false;
	if (filter.property && !f.land.properties.includes(filter.property)) return false;
	if (filter.kind && !f.land.kinds.includes(filter.kind)) return false;
	if (filter.changed) {
		const at = f.modifiedAt ? Date.parse(f.modifiedAt) : NaN;
		if (Number.isNaN(at)) return false;
		const days = (now - at) / DAY;
		if (filter.changed === 'older' ? days <= 30 : days > Number(filter.changed)) return false;
	}
	return true;
}

export type GroupBy = 'kind' | 'property' | 'none';
export type FileGroup<F> = { key: string; label: string; kind: LandKind | null; files: F[] };

/**
 * Files in groups for the list: by their main kind of land (the kind most of their shapes are),
 * by their main property, or one untitled group. Groups keep the given file order; empty groups
 * are left out.
 */
export function groupFiles<F extends { land: FileLand }>(files: F[], by: GroupBy): FileGroup<F>[] {
	if (by === 'none') return files.length ? [{ key: 'all', label: '', kind: null, files }] : [];
	if (by === 'kind') {
		const groups = [...KIND_ORDER, null].map((k) => ({
			key: k ?? 'none',
			label: k ? KIND_LABEL[k] : 'Nothing the map can place',
			kind: k,
			files: files.filter((f) => (f.land.kinds[0] ?? null) === k)
		}));
		return groups.filter((g) => g.files.length);
	}
	const groups = [...PROPERTY_ORDER, null].map((p) => ({
		key: p ?? 'none',
		label: p ? PROPERTY_LABEL[p] : 'No property named',
		kind: null,
		files: files.filter((f) => (f.land.properties[0] ?? null) === p)
	}));
	return groups.filter((g) => g.files.length);
}
