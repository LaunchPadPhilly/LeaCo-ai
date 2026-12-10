import Anthropic from '@anthropic-ai/sdk';
import { landAreasFromPlaces } from '$lib/leaco/ops/landAreas';
import { SUGGEST_SCHEMA, SUGGEST_SYSTEM, SuggestOutput, fileVersion, filesToJudge, settleReply, suggestFacts, type SuggestFile } from '$lib/leaco/ops/mapSuggest';
import { prisma } from '$lib/server/prisma';
import { mapSources } from '$lib/server/settings';
import { readPlaceRows } from './landLayers';

/**
 * Claude's suggestions for Admin → Map (pure parts in `src/lib/leaco/ops/mapSuggest.ts`). On the
 * web server's timer, every 15 minutes, up to 10 map files not on the map that have no
 * suggestion for their current version are judged, newest first, so a new file is suggested
 * within one Dropbox sync plus one run, and a first backlog of ~200 spreads over a few hours.
 * Each verdict is stored in MapFileSuggestion; an admin decides in Admin → Map. Any failure
 * leaves that file unjudged until the next run; nothing is guessed.
 *
 * Key: ANTHROPIC_API_KEY (optional; without it nothing runs and the screen says so). LeaCo
 * agreed to its map files' names and descriptions going to Claude; coordinates are never sent.
 * Nothing from a file or a reply is logged.
 */
// Sonnet: matched Opus on every test case (Dec 2026) at half the price; Haiku called a mixed master file "not land".
const MODEL = 'claude-sonnet-5-5';
const TIMEOUT_MS = 60_000;
const EVERY_MS = 15 * 60_000;
const FIRST_RUN_AFTER_MS = 2 * 60_000;

export function suggestionsConfigured(): boolean {
	return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

let running: Promise<number> | null = null;

/** Judges the next files. Returns how many were judged. Never throws; never runs twice at once. */
export function suggestMapFiles(): Promise<number> {
	if (!suggestionsConfigured()) return Promise.resolve(0);
	running ??= run()
		.catch((e: unknown) => {
			console.warn(`[map-suggest] run failed: ${e instanceof Error ? e.name : 'error'}`);
			return 0;
		})
		.finally(() => {
			running = null;
		});
	return running;
}

export function startMapSuggestSchedule(): void {
	if (!suggestionsConfigured()) return;
	setTimeout(() => void suggestMapFiles(), FIRST_RUN_AFTER_MS).unref?.();
	setInterval(() => void suggestMapFiles(), EVERY_MS).unref?.();
}

async function run(): Promise<number> {
	const [docs, shapes, judged, sources] = await Promise.all([
		prisma.document.findMany({ where: { kind: 'KMZ', status: 'ACTIVE' }, select: { id: true, path: true, contentHash: true, modifiedAt: true } }),
		prisma.documentPlace.groupBy({ by: ['documentId'], where: { geometryType: { not: 'Point' }, document: { kind: 'KMZ', status: 'ACTIVE' } }, _count: { _all: true } }),
		prisma.mapFileSuggestion.findMany({ select: { documentId: true, contentHash: true } }),
		mapSources()
	]);
	const shapeCount = new Map(shapes.map((s) => [s.documentId, s._count._all]));
	const files: SuggestFile[] = docs.map((d) => ({ ...d, shapes: shapeCount.get(d.id) ?? 0 }));
	const todo = filesToJudge(files, new Map(judged.map((j) => [j.documentId, j.contentHash])), sources);
	if (!todo.length) return 0;

	const rows = await readPlaceRows();
	const current = landAreasFromPlaces(rows, sources);
	const paths = docs.map((d) => d.path);
	const idOf = new Map(docs.map((d) => [d.path, d.id]));
	const client = new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 });

	let done = 0;
	for (const file of todo) {
		const facts = suggestFacts(file, rows, sources, current);
		const reply = await judge(client, facts);
		if (!reply) continue;
		const settled = settleReply(reply.output, facts, paths);
		const row = {
			contentHash: fileVersion(file),
			verdict: settled.verdict,
			property: settled.property,
			reason: settled.reason,
			olderCopyOfId: settled.olderCopyOfPath ? (idOf.get(settled.olderCopyOfPath) ?? null) : null,
			model: reply.model.slice(0, 40),
			// A new version is a new question: the admin decides again.
			decision: 'PENDING' as const,
			decidedById: null,
			decidedAt: null
		};
		await prisma.mapFileSuggestion.upsert({ where: { documentId: file.id }, create: { documentId: file.id, ...row }, update: row });
		done++;
	}
	if (done) {
		await prisma.auditEvent.create({ data: { actorId: null, action: 'map_source_suggested', resource: 'MapFileSuggestion', metadata: { count: done } } });
	}
	return done;
}

export async function judge(client: Anthropic, facts: ReturnType<typeof suggestFacts>): Promise<{ output: SuggestOutput; model: string } | null> {
	try {
		const response = await client.beta.messages.create({
			model: MODEL,
			max_tokens: 4_000,
			betas: ['server-side-fallback-2026-07-01'],
			fallbacks: 'default',
			// Adaptive thinking at low effort, as tested; a mixed file needs a moment's thought.
			output_config: { effort: 'low', format: { type: 'json_schema', schema: SUGGEST_SCHEMA } },
			system: SUGGEST_SYSTEM,
			messages: [{ role: 'user', content: `Facts about the map file (JSON):\n${JSON.stringify(facts, null, 2)}` }]
		});
		if (response.stop_reason !== 'end_turn') {
			console.warn(`[map-suggest] reply not used: stop_reason ${response.stop_reason}`);
			return null;
		}
		const block = response.content.find((b) => b.type === 'text');
		const parsed = block && block.type === 'text' ? SuggestOutput.safeParse(JSON.parse(block.text)) : null;
		if (!parsed?.success) {
			console.warn('[map-suggest] reply not used: output did not match the schema');
			return null;
		}
		return { output: parsed.data, model: response.model };
	} catch (e) {
		console.warn(`[map-suggest] call failed: ${e instanceof Anthropic.APIError ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'error'}`);
		return null;
	}
}
