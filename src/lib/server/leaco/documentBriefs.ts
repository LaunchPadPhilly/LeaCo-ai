import Anthropic from '@anthropic-ai/sdk';
import { BRIEF_CHARS, BRIEF_NOTES, BRIEF_SCHEMA, BRIEF_SYSTEM, BriefOutput, noticeBrief, noticeKey, type Brief } from '$lib/leaco/documents/brief';
import { GROUPS } from '$lib/leaco/documents/library';
import { summaryInput, summaryVersion } from '$lib/leaco/documents/summary';
import { parseNotices, type Notice } from '$lib/leaco/issues/notices';
import { LIVE_STALE_MS } from '$lib/leaco/ops/live';
import { loadLibrary } from '$lib/server/leaco/documentLibrary';
import { loadNotices } from '$lib/server/leaco/violationNotices';
import { prisma } from '$lib/server/prisma';

/**
 * The description under each file name (see `src/lib/leaco/documents/brief.ts`). Claude's are
 * written in the background from `init`, every 15 minutes, at most MAX_WRITES a run, for the
 * readable files in a document group, violations first and newest first, and kept in
 * DocumentBrief until the file changes. Pages only read what is stored. State notices are
 * described from the letter when the page asks, never by Claude, so "Answered" is always
 * current. Key: ANTHROPIC_API_KEY (web only). Logs carry counts and error kinds, never text.
 */
const MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 60_000;
const MAX_WRITES = 60;
const PARALLEL = 4;
const MAX_PAGES = 20;
/** Any addressee: a letter to an earlier operator is still a violation letter to describe. */
const ANY_OPERATOR = /[\s\S]/;

export function briefsConfigured(): boolean {
	return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/** The state notices in some files (every file when `ids` is left out), by file id. */
async function noticeLetters(ids?: string[]): Promise<Map<string, Notice[]>> {
	const pages = await prisma.documentPage.findMany({
		where: { text: { contains: 'Corrective Action Due', mode: 'insensitive' }, document: { status: 'ACTIVE' }, ...(ids ? { documentId: { in: ids } } : {}) },
		orderBy: { pageNumber: 'asc' },
		select: { documentId: true, text: true }
	});
	const out = new Map<string, Notice[]>();
	for (const p of pages) {
		const list = out.get(p.documentId) ?? [];
		for (const n of parseNotices(p.text, ANY_OPERATOR)) if (!list.some((x) => x.inspection === n.inspection)) list.push(n);
		if (list.length) out.set(p.documentId, list);
	}
	return out;
}

async function writeOne(client: Anthropic, id: string): Promise<boolean> {
	const doc = await prisma.document.findUnique({
		where: { id },
		select: { name: true, folder: true, kind: true, pageCount: true, meta: true, contentHash: true, updatedAt: true }
	});
	if (!doc) return false;
	const pages = await prisma.documentPage.findMany({ where: { documentId: id }, orderBy: { pageNumber: 'asc' }, take: MAX_PAGES, select: { pageNumber: true, text: true } });
	const meta = (doc.meta ?? null) as { subject?: string; from?: string; sentAt?: string } | null;
	const input = summaryInput(
		{
			name: doc.name,
			folder: doc.folder,
			kind: doc.kind,
			pageCount: doc.pageCount ?? pages.length,
			email: meta ? { subject: meta.subject ?? null, from: meta.from ?? null, sentAt: meta.sentAt ?? null } : null
		},
		pages.map((p) => ({ n: p.pageNumber, text: p.text })),
		BRIEF_CHARS
	);
	let response;
	try {
		response = await client.beta.messages.create({
			model: MODEL,
			max_tokens: 2_000,
			betas: ['server-side-fallback-2026-07-01'],
			fallbacks: 'default',
			// Thinking stays on (it can't be turned off on this model); low effort keeps it quick.
			output_config: { effort: 'low', format: { type: 'json_schema', schema: BRIEF_SCHEMA } },
			system: BRIEF_SYSTEM,
			messages: [{ role: 'user', content: input.text }]
		});
	} catch (e) {
		console.warn(`[briefs] write failed: ${e instanceof Anthropic.APIError ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'error'}`);
		return false;
	}
	let text = '';
	if (response.stop_reason === 'end_turn') {
		const block = response.content.find((b) => b.type === 'text');
		try {
			const parsed = block && block.type === 'text' ? BriefOutput.safeParse(JSON.parse(block.text)) : null;
			if (parsed?.success) text = parsed.data.description;
		} catch {
			text = '';
		}
	}
	// A refusal or unusable answer is stored empty ("Couldn't be described"): retrying it would
	// only repeat until the file changes.
	if (!text) console.warn(`[briefs] not used: ${response.stop_reason === 'end_turn' ? 'output did not match the schema' : `stop_reason ${response.stop_reason}`}`);
	const row = { version: summaryVersion(doc), text, model: response.model.slice(0, 40) };
	await prisma.documentBrief.upsert({ where: { documentId: id }, create: { documentId: id, ...row }, update: { ...row, createdAt: new Date() } });
	return true;
}

let running = false;

/** Writes the descriptions that are missing or out of date. Never throws; one run at a time. */
export async function writeDocumentBriefs(): Promise<void> {
	if (running || !briefsConfigured()) return;
	running = true;
	try {
		const want = new Map((await loadLibrary()).filter((d) => d.group && d.extraction === 'OK').map((d) => [d.id, d]));
		if (!want.size) return;
		const letters = await noticeLetters();
		const rows = await prisma.document.findMany({
			where: { status: 'ACTIVE' },
			select: { id: true, contentHash: true, updatedAt: true, brief: { select: { version: true } } }
		});
		const order = new Map<string, number>(GROUPS.map((g, i) => [g.key, i]));
		const pending = rows
			.filter((r) => want.has(r.id) && !letters.has(r.id) && r.brief?.version !== summaryVersion(r))
			.map((r) => want.get(r.id)!)
			.sort((a, b) => (order.get(a.group!) ?? 99) - (order.get(b.group!) ?? 99) || (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''));
		if (!pending.length) return;

		const client = new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 });
		const batch = pending.slice(0, MAX_WRITES);
		let written = 0;
		for (let i = 0; i < batch.length; i += PARALLEL) {
			const results = await Promise.all(batch.slice(i, i + PARALLEL).map((d) => writeOne(client, d.id)));
			written += results.filter(Boolean).length;
		}
		console.info(`[briefs] written=${written} failed=${batch.length - written} remaining=${pending.length - batch.length}`);
	} catch (e) {
		console.warn(`[briefs] run failed: ${e instanceof Error ? e.name : 'error'}`);
	} finally {
		running = false;
	}
}

let timer: ReturnType<typeof setInterval> | null = null;

/** From the `init` hook: a first run three minutes after start, then every 15 minutes. */
export function startDocumentBriefs(): void {
	if (timer || !briefsConfigured()) return;
	setTimeout(() => void writeDocumentBriefs(), 180_000).unref?.();
	timer = setInterval(() => void writeDocumentBriefs(), LIVE_STALE_MS);
	timer.unref?.();
}

type ShownDoc = { id: string; extraction: string; group: string | null };

/**
 * The description to show under each of these files, by id; a file with nothing to show is
 * left out. `lists` are the file lists as the page shows them, newest first: in each, an older
 * copy of a notice already described above it says so instead of repeating it.
 */
export async function briefsFor(docs: ShownDoc[], lists: string[][] = [docs.map((d) => d.id)]): Promise<Record<string, Brief>> {
	if (!docs.length) return {};
	const ids = [...new Set(docs.map((d) => d.id))];
	// The letters come from the notice read kept in memory (no text search per page view); only if
	// that can't be read are the shown files searched directly.
	const [rows, notices] = await Promise.all([
		prisma.documentBrief.findMany({ where: { documentId: { in: ids } }, select: { documentId: true, text: true } }),
		loadNotices().catch(() => null)
	]);
	const letters = notices?.letters ?? (await noticeLetters(ids));
	const answered = notices?.answered ?? new Set<string>();
	const stored = new Map(rows.map((r) => [r.documentId, r.text]));
	const on = briefsConfigured();

	const out: Record<string, Brief> = {};
	for (const d of docs) {
		const found = letters.get(d.id);
		const text = stored.get(d.id);
		if (found) out[d.id] = { text: noticeBrief(found, answered) };
		else if (d.extraction !== 'OK') out[d.id] = { text: BRIEF_NOTES.unreadable, muted: true };
		else if (text) out[d.id] = { text };
		else if (text === '') out[d.id] = { text: BRIEF_NOTES.failed, muted: true };
		else if (on && d.group) out[d.id] = { text: BRIEF_NOTES.pending, muted: true };
	}
	for (const list of lists) {
		const seen = new Set<string>();
		for (const id of list) {
			const found = letters.get(id);
			if (!found) continue;
			const key = noticeKey(found);
			if (seen.has(key)) out[id] = { text: BRIEF_NOTES.copy, muted: true };
			seen.add(key);
		}
	}
	return out;
}
