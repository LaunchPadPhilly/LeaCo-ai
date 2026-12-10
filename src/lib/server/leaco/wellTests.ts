import Anthropic from '@anthropic-ai/sdk';
import { wellMatchers, wellsInPath } from '$lib/leaco/documents/library';
import { summaryVersion } from '$lib/leaco/documents/summary';
import { TEST_SCHEMA, TEST_SYSTEM, TestOutput, testInput, testIsFor, wellNotices, wellTests, type FileTest, type ReadTest, type WellNotice, type WellTests } from '$lib/leaco/wells/tests';
import { LIVE_STALE_MS } from '$lib/leaco/ops/live';
import { loadLibrary } from '$lib/server/leaco/documentLibrary';
import { loadNotices } from '$lib/server/leaco/violationNotices';
import { prisma } from '$lib/server/prisma';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };

/**
 * The well page's "Tests and state notices" card. Pressure-test files (the Documents tab's
 * "Pressure tests" group, linked to a well) are read by Claude in the background, once per
 * file version, and the tests they record are kept in DocumentTest; identical copies of a file
 * (same content hash) are read once. The page only reads what is stored, so it never waits.
 * Key: ANTHROPIC_API_KEY (web only; without it nothing is read and the card says so). Logs
 * carry counts and error kinds, never file text or results.
 */
const MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 60_000;
/** Claude reads per run, a few at a time: the first runs work through the backlog. */
const MAX_READS = 40;
const PARALLEL = 3;

const matchers = wellMatchers(
	(reference as { wells: { key: string; stateName?: string | null; api?: string | null }[] }).wells.map((w) => ({
		key: w.key,
		stateName: w.stateName ?? null,
		api: w.api ?? null
	}))
);
const names = (text: string) => wellsInPath(text, matchers);

export function testsConfigured(): boolean {
	return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

type Candidate = { id: string; path: string; version: string; readVersion: string | null };

async function candidates(): Promise<Candidate[]> {
	const ids = (await loadLibrary()).filter((d) => d.group === 'tests' && d.extraction === 'OK' && d.wells.length).map((d) => d.id);
	if (!ids.length) return [];
	const rows = await prisma.document.findMany({
		where: { id: { in: ids }, status: 'ACTIVE' },
		select: { id: true, path: true, contentHash: true, updatedAt: true, testRead: { select: { version: true } } }
	});
	return rows.map((r) => ({ id: r.id, path: r.path, version: summaryVersion(r), readVersion: r.testRead?.version ?? null }));
}

/** Claude's reading of one file, or null to try again on a later run (an API error). */
async function readFile(client: Anthropic, doc: Candidate): Promise<{ tests: ReadTest[]; model: string } | null> {
	const pages = await prisma.documentPage.findMany({ where: { documentId: doc.id }, orderBy: { pageNumber: 'asc' }, select: { pageNumber: true, text: true } });
	if (!pages.some((p) => p.text.trim())) return { tests: [], model: 'none' };
	let response;
	try {
		response = await client.beta.messages.create({
			model: MODEL,
			max_tokens: 4_000,
			betas: ['server-side-fallback-2026-07-01'],
			fallbacks: 'default',
			// Thinking stays on (it can't be turned off on this model); low effort keeps it quick.
			output_config: { effort: 'low', format: { type: 'json_schema', schema: TEST_SCHEMA } },
			system: TEST_SYSTEM,
			messages: [{ role: 'user', content: testInput({ path: doc.path }, pages.map((p) => ({ n: p.pageNumber, text: p.text }))) }]
		});
	} catch (e) {
		console.warn(`[well-tests] read failed: ${e instanceof Anthropic.APIError ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'error'}`);
		return null;
	}
	// A refusal or a cut-off answer is stored as "no tests": it would only repeat on this version.
	if (response.stop_reason !== 'end_turn') {
		console.warn(`[well-tests] not used: stop_reason ${response.stop_reason}`);
		return { tests: [], model: response.model.slice(0, 40) };
	}
	const block = response.content.find((b) => b.type === 'text');
	let parsed: ReturnType<typeof TestOutput.safeParse> | null = null;
	try {
		parsed = block && block.type === 'text' ? TestOutput.safeParse(JSON.parse(block.text)) : null;
	} catch {
		parsed = null;
	}
	if (!parsed?.success) {
		console.warn('[well-tests] not used: output did not match the schema');
		return { tests: [], model: response.model.slice(0, 40) };
	}
	return { tests: parsed.data.tests, model: response.model.slice(0, 40) };
}

async function store(ids: string[], version: string, read: { tests: ReadTest[]; model: string }): Promise<void> {
	for (const documentId of ids) {
		const row = { version, tests: read.tests, model: read.model };
		await prisma.documentTest.upsert({ where: { documentId }, create: { documentId, ...row }, update: { ...row, createdAt: new Date() } });
	}
}

let running = false;

/** Reads the test files not yet read (or changed since). Never throws; one run at a time. */
export async function readWellTests(): Promise<void> {
	if (running || !testsConfigured()) return;
	running = true;
	try {
		const all = await candidates();
		const pending = all.filter((c) => c.readVersion !== c.version);
		if (!pending.length) return;

		// Identical copies share a version (the content hash): read one, store for all.
		const byVersion = new Map<string, Candidate[]>();
		for (const c of pending) byVersion.set(c.version, [...(byVersion.get(c.version) ?? []), c]);
		const done = new Map(
			(
				await prisma.documentTest.findMany({
					where: { version: { in: [...byVersion.keys()] } },
					select: { version: true, tests: true, model: true }
				})
			).map((r) => [r.version, { tests: r.tests as ReadTest[], model: r.model }])
		);
		let copied = 0;
		const toRead: Candidate[][] = [];
		for (const [version, group] of byVersion) {
			const have = done.get(version);
			if (have) {
				await store(
					group.map((g) => g.id),
					version,
					have
				);
				copied += group.length;
			} else toRead.push(group);
		}

		const client = new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 });
		const batch = toRead.slice(0, MAX_READS);
		let read = 0;
		let failed = 0;
		for (let i = 0; i < batch.length; i += PARALLEL) {
			await Promise.all(
				batch.slice(i, i + PARALLEL).map(async (group) => {
					const result = await readFile(client, group[0]);
					if (!result) return void failed++;
					await store(
						group.map((g) => g.id),
						group[0].version,
						result
					);
					read++;
				})
			);
		}
		console.info(`[well-tests] read=${read} copied=${copied} failed=${failed} remaining=${toRead.length - batch.length}`);
	} catch (e) {
		console.warn(`[well-tests] run failed: ${e instanceof Error ? e.name : 'error'}`);
	} finally {
		running = false;
	}
}

let timer: ReturnType<typeof setInterval> | null = null;

/** From the `init` hook: a first run two minutes after start, then every 15 minutes. */
export function startWellTestReading(): void {
	if (timer || !testsConfigured()) return;
	setTimeout(() => void readWellTests(), 120_000).unref?.();
	timer = setInterval(() => void readWellTests(), LIVE_STALE_MS);
	timer.unref?.();
}

export type WellCompliance = {
	tests: WellTests;
	/** Test files linked to the well not read yet (the background reader is working through them). */
	unread: number;
	/** Test files linked to the well. */
	files: number;
	/** False when ANTHROPIC_API_KEY isn't set: the files are never read. */
	reading: boolean;
	/** Null when the notices couldn't be read just now. */
	notices: WellNotice[] | null;
};

/** One well's tests and state notices, from what is stored. Never throws. */
export async function complianceForWell(key: string, now: number): Promise<WellCompliance> {
	const [tests, notices] = await Promise.all([
		testsFor(key).catch(() => ({ tests: wellTests([]), unread: 0, files: 0 })),
		loadNotices()
			.then((n) => wellNotices(n.found, n.answered, key, now))
			.catch(() => null)
	]);
	return { ...tests, reading: testsConfigured(), notices };
}

async function testsFor(key: string): Promise<{ tests: WellTests; unread: number; files: number }> {
	return (await testsForWells([key])).get(key) ?? { tests: wellTests([]), unread: 0, files: 0 };
}

/** Several wells' tests from one read of the stored results (the Documents board's pressure-test boxes). */
export async function testsForWells(keys: string[]): Promise<Map<string, { tests: WellTests; unread: number; files: number }>> {
	const wanted = new Set(keys);
	const docs = (await loadLibrary()).filter((d) => d.group === 'tests' && d.extraction === 'OK' && d.wells.some((k) => wanted.has(k)));
	const out = new Map<string, { tests: WellTests; unread: number; files: number }>();
	if (!docs.length) return out;
	const rows = await prisma.document.findMany({
		where: { id: { in: docs.map((d) => d.id) } },
		select: { id: true, name: true, contentHash: true, updatedAt: true, testRead: { select: { version: true, tests: true } } }
	});
	const wellsOf = new Map(docs.map((d) => [d.id, d.wells]));
	const found = new Map<string, FileTest[]>();
	const unread = new Map<string, number>();
	const files = new Map<string, number>();
	for (const r of rows) {
		const mine = (wellsOf.get(r.id) ?? []).filter((k) => wanted.has(k));
		for (const k of mine) files.set(k, (files.get(k) ?? 0) + 1);
		if (!r.testRead || r.testRead.version !== summaryVersion(r)) {
			for (const k of mine) unread.set(k, (unread.get(k) ?? 0) + 1);
			continue;
		}
		for (const t of r.testRead.tests as ReadTest[]) {
			for (const k of mine) {
				if (testIsFor(t, k, wellsOf.get(r.id) ?? [], names)) found.set(k, [...(found.get(k) ?? []), { ...t, file: { id: r.id, name: r.name } }]);
			}
		}
	}
	for (const k of files.keys()) out.set(k, { tests: wellTests(found.get(k) ?? []), unread: unread.get(k) ?? 0, files: files.get(k) ?? 0 });
	return out;
}

