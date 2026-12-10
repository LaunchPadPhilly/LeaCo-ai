import { documentBoard } from '$lib/leaco/documents/board';
import { GROUPS, type DocGroup } from '$lib/leaco/documents/library';
import { PROPERTIES, PROPERTY_KEYS } from '$lib/leaco/ops/properties';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };
import { requireScopePage } from '$lib/server/auth/guards';
import { NO_PROPERTY, propertySubject } from '$lib/leaco/documents/topics';
import { wellNotices } from '$lib/leaco/wells/tests';
import { loadLibrary, newestFirst, type LibraryDoc } from '$lib/server/leaco/documentLibrary';
import { describe, storedDescriptions } from '$lib/server/leaco/topicSummaries';
import { loadNotices } from '$lib/server/leaco/violationNotices';
import { testsForWells } from '$lib/server/leaco/wellTests';
import type { PageServerLoad } from './$types';

/**
 * Documents: LeaCo's Dropbox files sorted into groups an owner would look for (violations,
 * pressure tests, workovers, permits…), each file linked to the wells it is about. The landing
 * view is one card per group. Choosing a group shows it like the Issues and Wells pages: a box
 * per property with its wells' newest files and the files about the property as a whole
 * (`documentBoard`). A well, a search or a box's "See all" (`list=1`) lists the files.
 * Needs the documents:read scope, like the MCP document tools: the folder holds contracts and
 * correspondence with other companies.
 */

const PAGE_SIZE = 100;
/** A property key, or "none" for files tied to no property. */
const AREAS = [...PROPERTY_KEYS, 'none'] as const;
type Area = (typeof AREAS)[number];

const wells = (reference as { wells: { key: string; name: string; area: string }[] }).wells;
const wellName = new Map(wells.map((w) => [w.key, w.name]));
const wellInfo = new Map(wells.map((w) => [w.key, { key: w.key, name: w.name, area: w.area }]));
const boxProperties = PROPERTY_KEYS.map((k) => ({ key: k as string, name: PROPERTIES[k].name, land: PROPERTIES[k].kind === 'land' }));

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
	const asList = url.searchParams.get('list') === '1';
	const pageNo = Math.max(1, Math.min(1000, Number(url.searchParams.get('page')) || 1));

	let all: LibraryDoc[];
	try {
		all = await loadLibrary();
	} catch {
		return { problem: 'The document list couldn’t be read just now. Try again in a minute.', groups: [], list: null, filters: { group, area, well, q, list: asList }, board: null, properties: [], wellNames: {} as Record<string, string> };
	}

	const inArea = (d: LibraryDoc) => !area || (area === 'none' ? !d.properties.length : d.properties.includes(area));
	const scoped = all.filter(inArea);

	const groups = GROUPS.map((info) => {
		const docs = scoped.filter((d) => d.group === info.key);
		const newest = docs.reduce<string | null>((m, d) => (d.modifiedAt && (!m || d.modifiedAt > m) ? d.modifiedAt : m), null);
		return { ...info, count: docs.length, newest };
	});

	// Listing: a group, a well or a search was chosen. Search looks at every file name and folder.
	// A group on its own: the board, one box per property (or just the chosen one).
	const board =
		group && !well && !q && !asList
			? documentBoard(
					scoped.filter((d) => d.group === group),
					area && area !== 'none' ? boxProperties.filter((p) => p.key === area) : area === 'none' ? [] : boxProperties,
					wellInfo
				)
			: null;

	// The board shows what the files say, not the files: each well's violations (from the parsed
	// state notices) or last tests (read from the test files), otherwise Claude's description of
	// that well's (or the property's) files in the group (`topicSummaries.ts`).
	const described = board ? await describeBoard(board, group!) : null;

	let list = null;
	if (!board && (group || well || q || asList)) {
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
		filters: { group, area, well, q, list: asList },
		board: described,
		properties: PROPERTY_KEYS.map((key) => ({ key, name: PROPERTIES[key].name })),
		wellNames: Object.fromEntries([...shownWells].map((k) => [k, wellName.get(k) ?? k])) as Record<string, string>
	};
};

type Board = NonNullable<ReturnType<typeof documentBoard>>;

async function describeBoard(board: Board, group: DocGroup) {
	const now = Date.now();
	const wellKeys = board.flatMap((b) => b.wells.map((w) => w.key));
	const [stored, notices, tests] = await Promise.all([
		storedDescriptions({ group }).catch(() => new Map<string, { summary: string; points: string[] }>()),
		group === 'violations' ? loadNotices().catch(() => null) : Promise.resolve(null),
		group === 'tests' ? testsForWells(wellKeys).catch(() => null) : Promise.resolve(null)
	]);
	return board.map((b) => ({
		key: b.key,
		name: b.name,
		land: b.land,
		count: b.count,
		wells: b.wells.map((w) => {
			const listed = notices ? wellNotices(notices.found, notices.answered, w.key, now) : [];
			const t = tests?.get(w.key);
			return {
				key: w.key,
				name: w.name,
				count: w.count,
				notices: listed.length ? listed.map(({ inspection, inspected, answered, violations }) => ({ inspection, inspected, answered, violations })) : null,
				tests: group === 'tests' ? { latest: (t?.tests.latest ?? []).map(({ type, date, result, why }) => ({ type, date, result, why })), unread: t?.unread ?? 0 } : null,
				description: listed.length || group === 'tests' ? null : describe(stored, w.key, group, w.readable)
			};
		}),
		general: { count: b.general.count, description: b.general.count ? describe(stored, b.key ? propertySubject(b.key) : NO_PROPERTY, group, b.general.readable) : null }
	}));
}

