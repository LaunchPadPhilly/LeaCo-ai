import { prisma } from '$lib/server/prisma';
import { wellMatchers, wellsInText } from '$lib/leaco/documents/library';
import { answeredInspections, parseNotices, type FoundNotice, type Notice } from '$lib/leaco/issues/notices';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import type { PropertyKey } from '$lib/leaco/ops/types';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };

/**
 * State notices of violation, read from the documents the Dropbox sync stores, for the
 * VIOLATION issue kind (`src/lib/leaco/issues/notices.ts`). Kept in memory and re-read every
 * 5 minutes, like the Documents tab's list: read at server start, and once read, a stale copy is
 * served at once while the new one is read in the background (the read searches every stored
 * page's text, which takes seconds), so no page waits on it. The issue check asks to wait for a
 * fresh copy. Logs never carry document text.
 */

type RefWell = { key: string; name: string; area: PropertyKey; stateName?: string | null; api?: string | null };
const wells = (reference as { wells: RefWell[] }).wells;
const byKey = new Map(wells.map((w) => [w.key, w]));
const matchers = wellMatchers(wells.map((w) => ({ key: w.key, stateName: w.stateName ?? null, api: w.api ?? null })));

/**
 * found: notices to LeaCo, for issues. answered: inspection numbers a response names.
 * letters: every file's notices to any operator (the state's well files carry letters to earlier
 * operators too), by file id, for the description under a file's name.
 */
export type NoticeLoad = { found: FoundNotice[]; answered: Set<string>; letters: Map<string, Notice[]> };

/** Any addressee: a letter to an earlier operator is still a violation letter to describe. */
const ANY_OPERATOR = /[\s\S]/;

const TTL_MS = 5 * 60_000;
let cache: { at: number; load: NoticeLoad } | null = null;
let loading: Promise<NoticeLoad> | null = null;

const metaText = (meta: unknown, key: string): string | null => {
	const v = meta && typeof meta === 'object' ? (meta as Record<string, unknown>)[key] : null;
	return typeof v === 'string' ? v : null;
};

async function read(): Promise<NoticeLoad> {
	const pages = await prisma.documentPage.findMany({
		where: { text: { contains: 'Corrective Action Due', mode: 'insensitive' }, document: { status: 'ACTIVE' } },
		orderBy: { pageNumber: 'asc' },
		select: { documentId: true, text: true, document: { select: { name: true, modifiedAt: true } } }
	});

	const letters = new Map<string, Notice[]>();
	for (const p of pages) {
		const list = letters.get(p.documentId) ?? [];
		for (const n of parseNotices(p.text, ANY_OPERATOR)) if (!list.some((x) => x.inspection === n.inspection)) list.push(n);
		if (list.length) letters.set(p.documentId, list);
	}

	// Newest file first, so the issue names the newest copy of a notice stored twice.
	pages.sort((a, b) => (b.document.modifiedAt?.getTime() ?? 0) - (a.document.modifiedAt?.getTime() ?? 0));

	const found: FoundNotice[] = [];
	for (const p of pages) {
		for (const notice of parseNotices(p.text)) {
			const key = wellsInText(`[${notice.api}]`, matchers)[0];
			const w = key ? byKey.get(key) : undefined;
			found.push({ notice, file: p.document.name, well: w ? { key: w.key, name: w.name, property: PROPERTIES[w.area]?.name ?? null } : null });
		}
	}

	const numbers = [...new Set(found.map((f) => f.notice.inspection))];
	if (!numbers.length) return { found, answered: new Set(), letters };
	const mentions = await prisma.documentPage.findMany({
		// Only files that could be responses (isResponse): a name with "respon" in it, or an email.
		where: {
			document: { status: 'ACTIVE', OR: [{ name: { contains: 'respon', mode: 'insensitive' } }, { kind: 'MSG' }] },
			OR: numbers.map((n) => ({ text: { contains: n } }))
		},
		select: { text: true, document: { select: { name: true, kind: true, meta: true } } }
	});
	const answered = answeredInspections(
		mentions.map((m) => ({ name: m.document.name, kind: m.document.kind, subject: metaText(m.document.meta, 'subject'), from: metaText(m.document.meta, 'from'), text: m.text }))
	);
	return { found, answered, letters };
}

/**
 * Throws if the database can't be read and nothing was read before; the caller then leaves
 * VIOLATION issues as they are. `fresh`: wait for a new read when the copy is stale (the issue
 * check, so an answered notice closes on time); pages take the stale copy and don't wait.
 */
export async function loadNotices(opts: { fresh?: boolean } = {}): Promise<NoticeLoad> {
	if (cache && Date.now() - cache.at < TTL_MS) return cache.load;
	const next = (loading ??= read()
		.then((load) => {
			cache = { at: Date.now(), load };
			return load;
		})
		.finally(() => {
			loading = null;
		}));
	if (cache && !opts.fresh) {
		next.catch(() => console.warn('[notices] re-read failed; serving the previous copy'));
		return cache.load;
	}
	return next;
}

/** Read the notices once at server start, so the first page doesn't wait. Never throws. */
export function warmNotices(): void {
	loadNotices().catch(() => console.warn('[notices] not read at start; read on first use'));
}
