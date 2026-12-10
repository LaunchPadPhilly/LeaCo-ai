import { GROUPS, type DocGroup } from '$lib/leaco/documents/library';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };
import { requireScopePage } from '$lib/server/auth/guards';
import { loadLibrary, newestFirst, type LibraryDoc } from '$lib/server/leaco/documentLibrary';
import type { PageServerLoad } from './$types';

/**
 * Documents: LeaCo's Dropbox files sorted into groups an owner would look for (violations,
 * pressure tests, workovers, permits…), each file linked to the wells it is about. The landing
 * view is one card per group; choosing a group, a property, a well or a search lists the files.
 * Needs the documents:read scope, like the MCP document tools: the folder holds contracts and
 * correspondence with other companies.
 */

const PAGE_SIZE = 100;
const AREAS = ['mlmu', 'eeu', 'rw'] as const;
type Area = (typeof AREAS)[number];

const wells = (reference as { wells: { key: string; name: string; area: string }[] }).wells;
const wellName = new Map(wells.map((w) => [w.key, w.name]));
const wellArea = new Map(wells.map((w) => [w.key, w.area]));

const isGroup = (v: string | null): v is DocGroup => GROUPS.some((g) => g.key === v);
const isArea = (v: string | null): v is Area => AREAS.includes(v as Area);

export const load: PageServerLoad = async ({ locals, url }) => {
	requireScopePage(locals.user, 'DOCUMENTS_READ', url.pathname + url.search);

	const g = url.searchParams.get('g');
	const loc = url.searchParams.get('loc');
	const wellParam = url.searchParams.get('well');
	const group = isGroup(g) ? g : null;
	const area = isArea(loc) ? loc : null;
	const well = wellParam && wellName.has(wellParam) ? wellParam : null;
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const pageNo = Math.max(1, Math.min(1000, Number(url.searchParams.get('page')) || 1));

	let all: LibraryDoc[];
	try {
		all = await loadLibrary();
	} catch {
		return { problem: 'The document list couldn’t be read just now. Try again in a minute.', groups: [], list: null, filters: { group, area, well, q }, properties: [], wellNames: {} as Record<string, string> };
	}

	const inArea = (d: LibraryDoc) => !area || d.wells.some((k) => wellArea.get(k) === area);
	const scoped = all.filter(inArea);

	const groups = GROUPS.map((info) => {
		const docs = scoped.filter((d) => d.group === info.key);
		const newest = docs.reduce<string | null>((m, d) => (d.modifiedAt && (!m || d.modifiedAt > m) ? d.modifiedAt : m), null);
		return { ...info, count: docs.length, newest };
	});

	// Listing: a group, a well or a search was chosen. Search looks at every file name and folder.
	let list = null;
	if (group || well || q) {
		const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
		const matches = scoped
			.filter((d) => (!group || d.group === group) && (!well || d.wells.includes(well)))
			.filter((d) => terms.every((t) => `${d.folder}/${d.name}`.toLowerCase().includes(t)))
			.sort(newestFirst);
		const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
		const at = Math.min(pageNo, pages);
		list = {
			total: matches.length,
			page: at,
			pages,
			docs: matches.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE).map(({ id, name, folder, kind, modifiedAt, extraction, group: dg, wells: ws }) => ({
				id,
				name,
				folder,
				kind,
				modifiedAt,
				extraction,
				group: dg,
				wells: ws.slice(0, 4),
				moreWells: Math.max(0, ws.length - 4)
			}))
		};
	}

	const shownWells = new Set(list?.docs.flatMap((d) => d.wells) ?? []);
	if (well) shownWells.add(well);
	return {
		problem: null,
		groups,
		list,
		filters: { group, area, well, q },
		properties: AREAS.map((key) => ({ key, name: PROPERTIES[key].name })),
		wellNames: Object.fromEntries([...shownWells].map((k) => [k, wellName.get(k) ?? k])) as Record<string, string>
	};
};
