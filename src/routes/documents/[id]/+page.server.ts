import { error } from '@sveltejs/kit';
import { GROUPS } from '$lib/leaco/documents/library';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };
import { requireScopePage } from '$lib/server/auth/guards';
import { summariesConfigured, summaryFor } from '$lib/server/documents/summarize';
import { loadLibrary } from '$lib/server/leaco/documentLibrary';
import { prisma } from '$lib/server/prisma';
import type { PageServerLoad } from './$types';

/**
 * One Dropbox file: what it is, where it is filed, the wells it is about, "What's in this file"
 * (Claude's plain summary, written once per file version: src/lib/server/documents/summarize.ts).
 * The text as the sync read it is shown only where there is no summary (summaries not set up);
 * the web service holds no Dropbox key, so the original file is not served here. Needs documents:read.
 */

const MAX_CHARS = 60_000;
const wellName = new Map((reference as { wells: { key: string; name: string }[] }).wells.map((w) => [w.key, w.name]));

export const load: PageServerLoad = async ({ locals, params, url }) => {
	requireScopePage(locals.user, 'DOCUMENTS_READ', url.pathname + url.search);
	if (!/^[a-z0-9]{10,40}$/.test(params.id)) throw error(404, 'No document with that ID');

	const doc = await prisma.document.findFirst({
		where: { id: params.id, status: 'ACTIVE' },
		select: {
			id: true,
			path: true,
			folder: true,
			name: true,
			kind: true,
			extraction: true,
			extractionNote: true,
			pageCount: true,
			sizeBytes: true,
			modifiedAt: true,
			meta: true,
			parent: { select: { id: true, name: true } },
			attachments: { where: { status: 'ACTIVE' }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }
		}
	});
	if (!doc) throw error(404, 'This file is no longer in the synced Dropbox folder');

	const canSummarize = doc.extraction === 'OK' && summariesConfigured();
	const from = Math.max(1, Math.min(100_000, Number(url.searchParams.get('from')) || 1));
	// With a summary the page shows no text, so none is read.
	const pages = canSummarize ? [] : await prisma.documentPage.findMany({
		where: { documentId: doc.id, pageNumber: { gte: from } },
		orderBy: { pageNumber: 'asc' },
		take: 200,
		select: { pageNumber: true, text: true }
	});
	const shown: { n: number; text: string }[] = [];
	let used = 0;
	let next: number | null = null;
	for (const p of pages) {
		if (used + p.text.length > MAX_CHARS && shown.length) {
			next = p.pageNumber;
			break;
		}
		shown.push({ n: p.pageNumber, text: p.text.length > MAX_CHARS ? `${p.text.slice(0, MAX_CHARS)}\n[… the rest of this page is cut off]` : p.text });
		used += p.text.length;
	}
	if (next === null && pages.length === 200) next = pages[199].pageNumber + 1;

	const entry = (await loadLibrary().catch(() => [])).find((d) => d.id === doc.id);
	const meta = (doc.meta ?? null) as { subject?: string; from?: string; sentAt?: string } | null;

	return {
		doc: {
			id: doc.id,
			name: doc.name,
			folder: doc.folder,
			kind: doc.kind,
			extraction: doc.extraction,
			extractionNote: doc.extractionNote,
			pageCount: doc.pageCount,
			sizeBytes: doc.sizeBytes,
			modifiedAt: doc.modifiedAt?.toISOString() ?? null,
			email: meta ? { subject: meta.subject ?? null, from: meta.from ?? null, sentAt: meta.sentAt ?? null } : null,
			parent: doc.parent,
			attachments: doc.attachments
		},
		group: entry?.group ? (GROUPS.find((g) => g.key === entry.group) ?? null) : null,
		wells: (entry?.wells ?? []).map((k) => ({ key: k, name: wellName.get(k) ?? k })),
		pages: shown,
		from,
		next,
		canSummarize,
		// Not awaited: the page shows at once and the summary streams in (the first time, Claude writes it).
		summary: canSummarize ? summaryFor(doc.id) : null
	};
};
