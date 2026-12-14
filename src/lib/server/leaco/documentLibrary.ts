import { prisma } from '$lib/server/prisma';
import { docProperties } from '$lib/leaco/documents/board';
import { groupOf, propertiesInPath, wellMatchers, wellsInPath, wellsInText, type DocGroup } from '$lib/leaco/documents/library';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };

/**
 * The Documents tab's file list: every stored Dropbox file (attachments aside) with its group
 * and the wells it is about, from `src/lib/leaco/documents/library.ts`. Read from the
 * database, kept in memory and re-read every 5 minutes, like the map's land layers, so a file
 * the sync adds shows up within a sync plus 5 minutes. Once read, a stale list is served at
 * once while the new one is read in the background, so no page waits for the re-read (it reads
 * every notice's text, which takes seconds). Callers check DOCUMENTS_READ first.
 */

export type LibraryDoc = {
	id: string;
	name: string;
	folder: string;
	kind: string;
	modifiedAt: string | null;
	/** OK, NO_TEXT (scanned), UNSUPPORTED or FAILED. */
	extraction: string;
	group: DocGroup | null;
	wells: string[];
	/** Property keys: those of its wells, and any its path names ("RYU", "Winkler"). */
	properties: string[];
};

const TTL_MS = 5 * 60_000;
let cache: { at: number; docs: LibraryDoc[] } | null = null;
let loading: Promise<LibraryDoc[]> | null = null;

const refWells = (reference as { wells: { key: string; name: string; area: string; stateName?: string | null; api?: string | null }[] }).wells;
const wellInfo = new Map(refWells.map((w) => [w.key, { key: w.key, name: w.name, area: w.area }]));
const matchers = wellMatchers(
	refWells.map((w) => ({
		key: w.key,
		stateName: w.stateName ?? null,
		api: w.api ?? null
	}))
);

async function read(): Promise<LibraryDoc[]> {
	const rows = await prisma.document.findMany({
		where: { status: 'ACTIVE', parentId: null },
		select: { id: true, path: true, folder: true, name: true, kind: true, modifiedAt: true, extraction: true }
	});
	const docs: LibraryDoc[] = rows.map((r) => ({
		id: r.id,
		name: r.name,
		folder: r.folder,
		kind: r.kind,
		modifiedAt: r.modifiedAt?.toISOString() ?? null,
		extraction: r.extraction,
		group: groupOf(r.path),
		wells: wellsInPath(r.path, matchers),
		properties: propertiesInPath(r.path)
	}));

	// Violation notices and test forms name the well inside the file (its API number), often not in
	// the file name.
	const notices = docs.filter((d) => (d.group === 'violations' || d.group === 'tests') && d.extraction === 'OK');
	if (notices.length) {
		const pages = await prisma.documentPage.findMany({
			where: { documentId: { in: notices.map((d) => d.id) } },
			select: { documentId: true, text: true }
		});
		const byId = new Map(notices.map((d) => [d.id, d]));
		for (const p of pages) {
			const doc = byId.get(p.documentId);
			if (!doc) continue;
			for (const key of wellsInText(p.text, matchers)) if (!doc.wells.includes(key)) doc.wells.push(key);
		}
	}
	for (const d of docs) d.properties = docProperties(d.wells, d.properties, wellInfo);
	return docs;
}

export async function loadLibrary(): Promise<LibraryDoc[]> {
	if (cache && Date.now() - cache.at < TTL_MS) return cache.docs;
	const next = (loading ??= read()
		.then((docs) => {
			cache = { at: Date.now(), docs };
			return docs;
		})
		.finally(() => {
			loading = null;
		}));
	if (cache) {
		// Serve the stale list; a failed re-read keeps it and is tried again on the next call.
		next.catch(() => console.warn('[documents] library re-read failed; serving the previous list'));
		return cache.docs;
	}
	return next;
}

/** Read the list once at server start, so the first visit doesn't wait for it. Never throws. */
export function warmLibrary(): void {
	loadLibrary().catch(() => console.warn('[documents] library not read at start; read on first visit'));
}

const newestFirst = (a: LibraryDoc, b: LibraryDoc) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '');

/** A well's files, newest first. Files that fit no group are kept as "other". */
export async function documentsForWell(key: string): Promise<LibraryDoc[]> {
	return (await loadLibrary()).filter((d) => d.wells.includes(key)).sort(newestFirst);
}

export { newestFirst };
