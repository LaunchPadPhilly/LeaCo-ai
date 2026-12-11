import Anthropic from '@anthropic-ai/sdk';
import { wellMatchers, wellsInPath } from '$lib/leaco/documents/library';
import { summaryVersion } from '$lib/leaco/documents/summary';
import { mitDue, TEST_SCHEMA, TEST_SYSTEM, TestOutput, testInput, testIsFor, wellNotices, wellTests, type FileTest, type MitDue, type ReadTest, type WellNotice, type WellTests } from '$lib/leaco/wells/tests';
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
	const { tests, unread, files } = await storedTests((d) => d.wells.includes(key));
	return { tests: wellTests(tests.get(key) ?? []), unread: unread.get(key) ?? 0, files: files.get(key) ?? 0 };
}

/**
 * The tests stored for the test files `pick` keeps, by well key, with how many files each well
 * has and how many are not read yet. Throws if the database can't be read.
 */
async function storedTests(pick: (d: { wells: string[] }) => boolean): Promise<{ tests: Map<string, FileTest[]>; unread: Map<string, number>; files: Map<string, number> }> {
	const docs = (await loadLibrary()).filter((d) => d.group === 'tests' && d.extraction === 'OK' && d.wells.length && pick(d));
	const tests = new Map<string, FileTest[]>();
	const unread = new Map<string, number>();
	const files = new Map<string, number>();
	if (!docs.length) return { tests, unread, files };
	const rows = await prisma.document.findMany({
		where: { id: { in: docs.map((d) => d.id) } },
		select: { id: true, name: true, contentHash: true, updatedAt: true, testRead: { select: { version: true, tests: true } } }
	});
	const wellsOf = new Map(docs.map((d) => [d.id, d.wells]));
	const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
	for (const r of rows) {
		const wells = wellsOf.get(r.id) ?? [];
		for (const k of wells) bump(files, k);
		if (!r.testRead || r.testRead.version !== summaryVersion(r)) {
			for (const k of wells) bump(unread, k);
			continue;
		}
		for (const t of r.testRead.tests as ReadTest[]) {
			for (const k of wells) {
				if (testIsFor(t, k, wells, names)) tests.set(k, [...(tests.get(k) ?? []), { ...t, file: { id: r.id, name: r.name } }]);
			}
		}
	}
	return { tests, unread, files };
}

/** Every well's next MIT, from the stored tests (MitDue in `src/lib/leaco/wells/tests.ts`). Throws if the database can't be read. */
export async function mitDueAll(now: number, soonDays?: number): Promise<Map<string, MitDue>> {
	const { tests } = await storedTests(() => true);
	const out = new Map<string, MitDue>();
	for (const [key, list] of tests) out.set(key, mitDue(wellTests(list), now, soonDays));
	return out;
}

