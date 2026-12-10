/**
 * A Documents group (violations, pressure tests…) laid out like the Issues and Wells pages: one
 * box per property, and in each box the property's wells with their newest files, then the
 * files about the property as a whole. Files tied to no property get a box of their own. Pure.
 */

export type BoardDoc = { id: string; name: string; kind: string; modifiedAt: string | null; extraction: string; wells: string[]; properties: string[] };
export type BoardWell = { key: string; name: string; area: string };
export type BoardProperty = { key: string; name: string; land: boolean };

/** Files shown per well and for the property as a whole before "See all". */
export const PER_WELL = 3;
export const PER_PROPERTY = 5;

type Shown = Pick<BoardDoc, 'id' | 'name' | 'kind' | 'modifiedAt' | 'extraction'>;
export type Box = {
	/** Property key, or null for files tied to no property. */
	key: string | null;
	name: string;
	land: boolean;
	/** Files in the box (a file about two of its wells counts once). */
	count: number;
	wells: { key: string; name: string; count: number; readable: boolean; files: Shown[] }[];
	/** Files about the property that name none of its wells. */
	general: { count: number; readable: boolean; files: Shown[] };
};

const readable = (list: BoardDoc[]) => list.some((d) => d.extraction === 'OK');

const newest = (a: BoardDoc, b: BoardDoc) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '');
const shown = ({ id, name, kind, modifiedAt, extraction }: BoardDoc): Shown => ({ id, name, kind, modifiedAt, extraction });
const byWellName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Every box in `properties` order (empty ones too, so a quiet property still shows), then "no property" if any. */
export function documentBoard(docs: BoardDoc[], properties: BoardProperty[], wells: Map<string, BoardWell>): Box[] {
	const boxes: Box[] = properties.map((p) => {
		const here = docs.filter((d) => d.properties.includes(p.key)).sort(newest);
		const byWell = new Map<string, BoardDoc[]>();
		const general: BoardDoc[] = [];
		for (const d of here) {
			const mine = d.wells.filter((k) => wells.get(k)?.area === p.key);
			if (!mine.length) general.push(d);
			for (const k of mine) byWell.set(k, [...(byWell.get(k) ?? []), d]);
		}
		return {
			key: p.key,
			name: p.name,
			land: p.land,
			count: here.length,
			wells: [...byWell.entries()]
				.map(([key, list]) => ({ key, name: wells.get(key)?.name ?? key, count: list.length, readable: readable(list), files: list.slice(0, PER_WELL).map(shown) }))
				.sort((a, b) => byWellName.compare(a.name, b.name)),
			general: { count: general.length, readable: readable(general), files: general.slice(0, PER_PROPERTY).map(shown) }
		};
	});
	const loose = docs.filter((d) => !d.properties.length).sort(newest);
	if (loose.length) boxes.push({ key: null, name: 'Not tied to a property', land: false, count: loose.length, wells: [], general: { count: loose.length, readable: readable(loose), files: loose.slice(0, PER_PROPERTY).map(shown) } });
	return boxes;
}

/** A file's properties: those of the wells it names, and any its path names. */
export function docProperties(wellKeys: string[], pathProperties: string[], wells: Map<string, BoardWell>): string[] {
	const out = new Set(pathProperties);
	for (const k of wellKeys) {
		const area = wells.get(k)?.area;
		if (area) out.add(area);
	}
	return [...out];
}
