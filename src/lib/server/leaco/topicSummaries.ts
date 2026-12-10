import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import { GROUPS, mentionsWell, wellMatchers } from '$lib/leaco/documents/library';
import { summaryVersion } from '$lib/leaco/documents/summary';
import { OTHER_GROUP, TOPIC_SCHEMA, TOPIC_SYSTEM, TopicOutput, topicFingerprint, topicInput, topicSubjects, type Subject, type TopicFile } from '$lib/leaco/documents/topics';
import { LIVE_STALE_MS } from '$lib/leaco/ops/live';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import type { PropertyKey } from '$lib/leaco/ops/types';
import { loadLibrary, type LibraryDoc } from '$lib/server/leaco/documentLibrary';
import { loadNotices } from '$lib/server/leaco/violationNotices';
import { prisma } from '$lib/server/prisma';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };

/**
 * Descriptions in place of file lists (see `src/lib/leaco/documents/topics.ts`). Written in the
 * background from `init`, every 15 minutes, at most MAX_WRITES a run, and kept in TopicSummary;
 * pages only read what is stored. Not written where the page has exact data of its own: a
 * well's pressure tests (DocumentTest) and the violations of a well with parsed state notices.
 * Key: ANTHROPIC_API_KEY (web only). Logs carry counts and error kinds, never file text.
 */
const MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 90_000;
const MAX_WRITES = 30;
const PARALLEL = 3;
/** Newest readable files read for one description. */
const MAX_FILES = 12;
const MAX_PAGES = 40;

type RefWell = { key: string; name: string; area: string; stateName?: string | null; api?: string | null };
const refWells = (reference as { wells: RefWell[] }).wells;
const byKey = new Map(refWells.map((w) => [w.key, w]));
const matchers = wellMatchers(refWells.map((w) => ({ key: w.key, stateName: w.stateName ?? null, api: w.api ?? null })));
const areaOf = (k: string) => byKey.get(k)?.area;

export function topicsConfigured(): boolean {
	return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

const groupKey = (d: LibraryDoc) => d.group ?? OTHER_GROUP;
const isWell = (s: Subject) => byKey.has(s);

/** Every subject|group with its files, newest first. */
function topicsOf(docs: LibraryDoc[]): Map<string, { subject: Subject; group: string; docs: LibraryDoc[] }> {
	const out = new Map<string, { subject: Subject; group: string; docs: LibraryDoc[] }>();
	for (const d of docs) {
		for (const subject of topicSubjects(d, areaOf)) {
			const key = `${subject}|${groupKey(d)}`;
			if (!out.has(key)) out.set(key, { subject, group: groupKey(d), docs: [] });
			out.get(key)!.docs.push(d);
		}
	}
	for (const t of out.values()) t.docs.sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''));
	return out;
}

/** Wells whose violations the page lists from the parsed notices instead. */
async function noticeWells(): Promise<Set<string>> {
	const n = await loadNotices().catch(() => null);
	return new Set((n?.found ?? []).map((f) => f.well?.key).filter((k): k is string => Boolean(k)));
}

const needsWriting = (subject: Subject, group: string, notices: Set<string>) =>
	!(isWell(subject) && (group === 'tests' || (group === 'violations' && notices.has(subject))));

function subjectLabel(subject: Subject): string {
	if (subject === 'none') return 'files tied to no particular property';
	if (subject.startsWith('property:')) {
		const p = PROPERTIES[subject.slice(9) as PropertyKey];
		return `the ${p?.name ?? subject.slice(9)} property as a whole`;
	}
	const w = byKey.get(subject);
	return w ? `the well ${w.name}${w.stateName ? ` (state name ${w.stateName}${w.api ? `, API ${w.api}` : ''})` : ''}` : subject;
}
const groupLabel = (g: string) => GROUPS.find((x) => x.key === g)?.title ?? 'Other files';

async function fileText(d: LibraryDoc, subject: Subject): Promise<string> {
	const pages = await prisma.documentPage.findMany({ where: { documentId: d.id }, orderBy: { pageNumber: 'asc' }, take: MAX_PAGES, select: { pageNumber: true, text: true } });
	// A file about several wells: the pages that name this one, when any do.
	let use = pages;
	if (isWell(subject) && d.wells.length > 1) {
		const about = pages.filter((p) => mentionsWell(p.text, subject, matchers));
		if (about.length) use = about;
	}
	return use.map((p) => `[Page ${p.pageNumber}]\n${p.text.trim()}`).join('\n\n');
}

async function write(client: Anthropic, subject: Subject, group: string, docs: LibraryDoc[], version: string): Promise<boolean> {
	const readable = docs.filter((d) => d.extraction === 'OK').slice(0, MAX_FILES);
	const files: TopicFile[] = [];
	for (const d of readable) files.push({ name: d.name, folder: d.folder, modifiedAt: d.modifiedAt, readable: true, text: await fileText(d, subject) });
	for (const d of docs.filter((x) => x.extraction !== 'OK').slice(0, 20)) files.push({ name: d.name, folder: d.folder, modifiedAt: d.modifiedAt, readable: false, text: '' });
	const input = topicInput(subjectLabel(subject), groupLabel(group), files);
	let response;
	try {
		response = await client.beta.messages.create({
			model: MODEL,
			max_tokens: 4_000,
			betas: ['server-side-fallback-2026-07-01'],
			fallbacks: 'default',
			// Thinking stays on (it can't be turned off on this model); low effort keeps it quick.
			output_config: { effort: 'low', format: { type: 'json_schema', schema: TOPIC_SCHEMA } },
			system: TOPIC_SYSTEM,
			messages: [{ role: 'user', content: input.text }]
		});
	} catch (e) {
		console.warn(`[topics] write failed: ${e instanceof Anthropic.APIError ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'error'}`);
		return false;
	}
	let out: TopicOutput | null = null;
	if (response.stop_reason === 'end_turn') {
		const block = response.content.find((b) => b.type === 'text');
		try {
			const parsed = block && block.type === 'text' ? TopicOutput.safeParse(JSON.parse(block.text)) : null;
			out = parsed?.success ? parsed.data : null;
		} catch {
			out = null;
		}
	}
	// A refusal or unusable answer is stored as such: it would only repeat until a file changes.
	const row = {
		version,
		summary: out?.summary ?? '',
		points: out?.points ?? [],
		filesRead: input.filesRead,
		model: response.model.slice(0, 40)
	};
	if (!out) console.warn(`[topics] not used: ${response.stop_reason === 'end_turn' ? 'output did not match the schema' : `stop_reason ${response.stop_reason}`}`);
	await prisma.topicSummary.upsert({ where: { subject_group: { subject, group } }, create: { subject, group, ...row }, update: { ...row, createdAt: new Date() } });
	return true;
}

let running = false;

/** Writes the descriptions that are missing or out of date. Never throws; one run at a time. */
export async function writeTopicSummaries(): Promise<void> {
	if (running || !topicsConfigured()) return;
	running = true;
	try {
		const notices = await noticeWells();
		const topics = [...topicsOf(await loadLibrary()).values()].filter(
			(t) => needsWriting(t.subject, t.group, notices) && t.docs.some((d) => d.extraction === 'OK')
		);
		if (!topics.length) return;
		const ids = [...new Set(topics.flatMap((t) => t.docs.map((d) => d.id)))];
		const versions = new Map(
			(await prisma.document.findMany({ where: { id: { in: ids } }, select: { id: true, contentHash: true, updatedAt: true } })).map((r) => [r.id, summaryVersion(r)])
		);
		const stored = new Map((await prisma.topicSummary.findMany({ select: { subject: true, group: true, version: true } })).map((r) => [`${r.subject}|${r.group}`, r.version]));
		const pending = topics
			.map((t) => ({ ...t, version: createHash('sha256').update(topicFingerprint(t.docs.map((d) => ({ id: d.id, version: versions.get(d.id) ?? '' })))).digest('hex') }))
			.filter((t) => stored.get(`${t.subject}|${t.group}`) !== t.version)
			// Wells first (the well page and the board's rows), then properties.
			.sort((a, b) => Number(isWell(b.subject)) - Number(isWell(a.subject)));

		const client = new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 });
		const batch = pending.slice(0, MAX_WRITES);
		let written = 0;
		for (let i = 0; i < batch.length; i += PARALLEL) {
			const results = await Promise.all(batch.slice(i, i + PARALLEL).map((t) => write(client, t.subject, t.group, t.docs, t.version)));
			written += results.filter(Boolean).length;
		}
		console.info(`[topics] written=${written} failed=${batch.length - written} remaining=${pending.length - batch.length}`);
	} catch (e) {
		console.warn(`[topics] run failed: ${e instanceof Error ? e.name : 'error'}`);
	} finally {
		running = false;
	}
}

let timer: ReturnType<typeof setInterval> | null = null;

/** From the `init` hook: a first run three minutes after start, then every 15 minutes. */
export function startTopicSummaries(): void {
	if (timer || !topicsConfigured()) return;
	setTimeout(() => void writeTopicSummaries(), 180_000).unref?.();
	timer = setInterval(() => void writeTopicSummaries(), LIVE_STALE_MS);
	timer.unref?.();
}

export type Description =
	| { state: 'ok'; summary: string; points: string[] }
	/** Not written yet (the background writer is working through them). */
	| { state: 'pending' }
	/** Every file is a scan, an image or otherwise unreadable here. */
	| { state: 'unreadable' }
	/** ANTHROPIC_API_KEY isn't set, so nothing is written. */
	| { state: 'off' }
	/** Claude couldn't describe these files. */
	| { state: 'failed' };

/** Stored descriptions for some subjects in a group (or every group), keyed "subject|group". */
export async function storedDescriptions(where: { group?: string; subject?: string }): Promise<Map<string, { summary: string; points: string[] }>> {
	const rows = await prisma.topicSummary.findMany({ where, select: { subject: true, group: true, summary: true, points: true } });
	return new Map(rows.map((r) => [`${r.subject}|${r.group}`, { summary: r.summary, points: r.points }]));
}

/** The description to show for one subject's files in one group. */
export function describe(stored: Map<string, { summary: string; points: string[] }>, subject: Subject, group: string, anyReadable: boolean): Description {
	const row = stored.get(`${subject}|${group}`);
	if (row) return row.summary ? { state: 'ok', summary: row.summary, points: row.points } : { state: 'failed' };
	if (!anyReadable) return { state: 'unreadable' };
	return topicsConfigured() ? { state: 'pending' } : { state: 'off' };
}
