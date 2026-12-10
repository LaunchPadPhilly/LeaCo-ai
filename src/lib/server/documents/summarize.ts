import Anthropic from '@anthropic-ai/sdk';
import { SUMMARY_SCHEMA, SUMMARY_SYSTEM, SummaryOutput, summaryInput, summaryVersion, type SummaryDoc } from '$lib/leaco/documents/summary';
import { prisma } from '$lib/server/prisma';

/**
 * "What's in this file" for the Documents file page. Claude writes it the first time someone
 * opens a file and it is kept in DocumentSummary; it is written again only when the file
 * changes, so each version of a file is summarized once. Key: ANTHROPIC_API_KEY (optional; without
 * it the page shows the text only). Nothing from the file or the summary is logged.
 */
const MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 60_000;

export type FileSummary =
	| { state: 'ok'; summary: string; facts: string[]; pagesRead: number; pageCount: number }
	| { state: 'unavailable'; reason: 'not_set_up' | 'no_text' | 'failed' };

const inFlight = new Map<string, Promise<FileSummary>>();

export function summariesConfigured(): boolean {
	return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/** Never throws. */
export function summaryFor(documentId: string): Promise<FileSummary> {
	const running = inFlight.get(documentId);
	if (running) return running;
	const p = load(documentId)
		.catch((e): FileSummary => {
			console.warn(`[documents] summary failed: ${e instanceof Anthropic.APIError ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'error'}`);
			return { state: 'unavailable', reason: 'failed' };
		})
		.finally(() => inFlight.delete(documentId));
	inFlight.set(documentId, p);
	return p;
}

async function load(documentId: string): Promise<FileSummary> {
	const doc = await prisma.document.findUnique({
		where: { id: documentId },
		select: { name: true, folder: true, kind: true, pageCount: true, meta: true, extraction: true, contentHash: true, updatedAt: true, summary: true }
	});
	if (!doc || doc.extraction !== 'OK') return { state: 'unavailable', reason: 'no_text' };
	const version = summaryVersion(doc);
	if (doc.summary && doc.summary.version === version) {
		return { state: 'ok', summary: doc.summary.summary, facts: doc.summary.facts, pagesRead: doc.summary.pagesRead, pageCount: doc.pageCount };
	}
	if (!summariesConfigured()) return { state: 'unavailable', reason: 'not_set_up' };

	const pages = await prisma.documentPage.findMany({ where: { documentId }, orderBy: { pageNumber: 'asc' }, select: { pageNumber: true, text: true } });
	if (!pages.some((p) => p.text.trim())) return { state: 'unavailable', reason: 'no_text' };
	const meta = (doc.meta ?? null) as { subject?: string; from?: string; sentAt?: string } | null;
	const forClaude: SummaryDoc = {
		name: doc.name,
		folder: doc.folder,
		kind: doc.kind,
		pageCount: doc.pageCount,
		email: meta ? { subject: meta.subject ?? null, from: meta.from ?? null, sentAt: meta.sentAt ?? null } : null
	};
	const input = summaryInput(forClaude, pages.map((p) => ({ n: p.pageNumber, text: p.text })));

	const client = new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 });
	const response = await client.beta.messages.create({
		model: MODEL,
		max_tokens: 4_000,
		betas: ['server-side-fallback-2026-07-01'],
		fallbacks: 'default',
		// Thinking stays on (it can't be turned off on this model); low effort keeps it quick.
		output_config: { effort: 'low', format: { type: 'json_schema', schema: SUMMARY_SCHEMA } },
		system: SUMMARY_SYSTEM,
		messages: [{ role: 'user', content: `The file's text, as the Dropbox sync read it:\n\n${input.text}` }]
	});
	if (response.stop_reason !== 'end_turn') {
		console.warn(`[documents] summary not used: stop_reason ${response.stop_reason}`);
		return { state: 'unavailable', reason: 'failed' };
	}
	const block = response.content.find((b) => b.type === 'text');
	const parsed = block && block.type === 'text' ? SummaryOutput.safeParse(JSON.parse(block.text)) : null;
	if (!parsed?.success) {
		console.warn('[documents] summary not used: output did not match the schema');
		return { state: 'unavailable', reason: 'failed' };
	}
	const row = { version, summary: parsed.data.summary, facts: parsed.data.facts, pagesRead: input.pagesRead, model: response.model.slice(0, 40) };
	await prisma.documentSummary.upsert({ where: { documentId }, create: { documentId, ...row }, update: { ...row, createdAt: new Date() } });
	return { state: 'ok', summary: row.summary, facts: row.facts, pagesRead: row.pagesRead, pageCount: doc.pageCount };
}
