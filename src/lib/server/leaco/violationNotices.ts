import { prisma } from '$lib/server/prisma';
import { wellMatchers, wellsInText } from '$lib/leaco/documents/library';
import { answeredInspections, parseNotices, type FoundNotice } from '$lib/leaco/issues/notices';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import type { PropertyKey } from '$lib/leaco/ops/types';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };

/**
 * State notices of violation, read from the documents the Dropbox sync stores, for the
 * VIOLATION issue kind (`src/lib/leaco/issues/notices.ts`). Kept in memory and re-read every
 * 5 minutes, like the Documents tab's list. Logs never carry document text.
 */

type RefWell = { key: string; name: string; area: PropertyKey; stateName?: string | null; api?: string | null };
const wells = (reference as { wells: RefWell[] }).wells;
const byKey = new Map(wells.map((w) => [w.key, w]));
const matchers = wellMatchers(wells.map((w) => ({ key: w.key, stateName: w.stateName ?? null, api: w.api ?? null })));

export type NoticeLoad = { found: FoundNotice[]; answered: Set<string> };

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
		select: { text: true, document: { select: { name: true, modifiedAt: true } } }
	});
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
	if (!numbers.length) return { found, answered: new Set() };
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
	return { found, answered };
}

/** Throws if the database can't be read; the caller then leaves VIOLATION issues as they are. */
export async function loadNotices(): Promise<NoticeLoad> {
	if (cache && Date.now() - cache.at < TTL_MS) return cache.load;
	if (!loading) {
		loading = read()
			.then((load) => {
				cache = { at: Date.now(), load };
				return load;
			})
			.finally(() => {
				loading = null;
			});
	}
	return loading;
}
