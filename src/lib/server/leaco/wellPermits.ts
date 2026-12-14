import Anthropic from '@anthropic-ai/sdk';
import { wellMatchers, wellsInPath, wellsInText } from '$lib/leaco/documents/library';
import { summaryVersion } from '$lib/leaco/documents/summary';
import { LIVE_STALE_MS } from '$lib/leaco/ops/live';
import { currentLimit, PERMIT_SCHEMA, PERMIT_SYSTEM, PermitOutput, permitInput, type FileLimit, type ReadLimit } from '$lib/leaco/wells/permits';
import { loadLibrary } from '$lib/server/leaco/documentLibrary';
import { prisma } from '$lib/server/prisma';
import reference from '$lib/leaco/reference/wells.json' with { type: 'json' };

/**
 * Permitted injection pressure limits. The files the Documents tab files under "Permits and
 * injection limits" are read by Claude in the background, once per file version, and the
 * limits they set are kept in DocumentPermit; identical copies (same content hash) are read
 * once. Pages and the issue check only read what is stored. Key: ANTHROPIC_API_KEY (web only).
 * Logs carry counts and error kinds, never file text or results.
 */
const MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 90_000;
const MAX_READS = 30;
const PARALLEL = 3;

const matchers = wellMatchers(
	(reference as { wells: { key: string; stateName?: string | null; api?: string | null }[] }).wells.map((w) => ({
		key: w.key,
		stateName: w.stateName ?? null,
		api: w.api ?? null
	}))
);
/** The wells a limit's "well" text names: by name and number, or by API number. */
const wellsNamed = (text: string) => [...new Set([...wellsInPath(text, matchers), ...wellsInText(text, matchers)])];

export function permitsConfigured(): boolean {
	return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

type Candidate = { id: string; path: string; version: string; readVersion: string | null };

async function permitDocIds(): Promise<string[]> {
	return (await loadLibrary()).filter((d) => d.group === 'permits' && d.extraction === 'OK').map((d) => d.id);
}

async function candidates(): Promise<Candidate[]> {
	const ids = await permitDocIds();
	if (!ids.length) return [];
	const rows = await prisma.document.findMany({
		where: { id: { in: ids }, status: 'ACTIVE' },
		select: { id: true, path: true, contentHash: true, updatedAt: true, permitRead: { select: { version: true } } }
	});
	return rows.map((r) => ({ id: r.id, path: r.path, version: summaryVersion(r), readVersion: r.permitRead?.version ?? null }));
}

/** Claude's reading of one file, or null to try again on a later run (an API error). */
async function readFile(client: Anthropic, doc: Candidate): Promise<{ limits: ReadLimit[]; model: string } | null> {
	const pages = await prisma.documentPage.findMany({ where: { documentId: doc.id }, orderBy: { pageNumber: 'asc' }, select: { pageNumber: true, text: true } });
	if (!pages.some((p) => p.text.trim())) return { limits: [], model: 'none' };
	let response;
	try {
		response = await client.beta.messages.create({
			model: MODEL,
			max_tokens: 16_000,
			betas: ['server-side-fallback-2026-07-01'],
			fallbacks: 'default',
			// Medium effort: the limit may need working out from a gradient and a depth table.
			output_config: { effort: 'medium', format: { type: 'json_schema', schema: PERMIT_SCHEMA } },
			system: PERMIT_SYSTEM,
			messages: [{ role: 'user', content: permitInput({ path: doc.path }, pages.map((p) => ({ n: p.pageNumber, text: p.text }))) }]
		});
	} catch (e) {
		console.warn(`[well-permits] read failed: ${e instanceof Anthropic.APIError ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'error'}`);
		return null;
	}
	// A refusal or a cut-off answer is stored as "no limits": it would only repeat on this version.
	if (response.stop_reason !== 'end_turn') {
		console.warn(`[well-permits] not used: stop_reason ${response.stop_reason}`);
		return { limits: [], model: response.model.slice(0, 40) };
	}
	const block = response.content.find((b) => b.type === 'text');
	let parsed: ReturnType<typeof PermitOutput.safeParse> | null = null;
	try {
		parsed = block && block.type === 'text' ? PermitOutput.safeParse(JSON.parse(block.text)) : null;
	} catch {
		parsed = null;
	}
	if (!parsed?.success) {
		console.warn('[well-permits] not used: output did not match the schema');
		return { limits: [], model: response.model.slice(0, 40) };
	}
	return { limits: parsed.data.limits, model: response.model.slice(0, 40) };
}

async function store(ids: string[], version: string, read: { limits: ReadLimit[]; model: string }): Promise<void> {
	for (const documentId of ids) {
		const row = { version, limits: read.limits, model: read.model };
		await prisma.documentPermit.upsert({ where: { documentId }, create: { documentId, ...row }, update: { ...row, createdAt: new Date() } });
	}
}

let running = false;

/** Reads the permit files not yet read (or changed since). Never throws; one run at a time. */
export async function readPermits(): Promise<void> {
	if (running || !permitsConfigured()) return;
	running = true;
	try {
		const pending = (await candidates()).filter((c) => c.readVersion !== c.version);
		if (!pending.length) return;

		const byVersion = new Map<string, Candidate[]>();
		for (const c of pending) byVersion.set(c.version, [...(byVersion.get(c.version) ?? []), c]);
		const done = new Map(
			(
				await prisma.documentPermit.findMany({
					where: { version: { in: [...byVersion.keys()] } },
					select: { version: true, limits: true, model: true }
				})
			).map((r) => [r.version, { limits: r.limits as ReadLimit[], model: r.model }])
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
		console.info(`[well-permits] read=${read} copied=${copied} failed=${failed} remaining=${toRead.length - batch.length}`);
	} catch (e) {
		console.warn(`[well-permits] run failed: ${e instanceof Error ? e.name : 'error'}`);
	} finally {
		running = false;
	}
}

let timer: ReturnType<typeof setInterval> | null = null;

/** From the `init` hook: a first run four minutes after start, then every 15 minutes. */
export function startPermitReading(): void {
	if (timer || !permitsConfigured()) return;
	setTimeout(() => void readPermits(), 240_000).unref?.();
	timer = setInterval(() => void readPermits(), LIVE_STALE_MS);
	timer.unref?.();
}

export type PermitLimits = {
	/** Each well's current limit, by well key. */
	byWell: Map<string, FileLimit>;
	/** Permit files not read yet (the background reader is working through them). */
	unread: number;
	/** Permit files on file. */
	files: number;
	/** False when ANTHROPIC_API_KEY isn't set: the files are never read. */
	reading: boolean;
};

/** Every well's current permit limit, from what is stored. Throws if the database can't be read. */
export async function permitLimits(): Promise<PermitLimits> {
	const ids = await permitDocIds();
	const byWell = new Map<string, FileLimit>();
	if (!ids.length) return { byWell, unread: 0, files: 0, reading: permitsConfigured() };
	const rows = await prisma.document.findMany({
		where: { id: { in: ids }, status: 'ACTIVE' },
		select: { id: true, name: true, contentHash: true, updatedAt: true, permitRead: { select: { version: true, limits: true } } }
	});
	const all = new Map<string, FileLimit[]>();
	let unread = 0;
	for (const r of rows) {
		if (!r.permitRead || r.permitRead.version !== summaryVersion(r)) {
			unread++;
			continue;
		}
		for (const l of r.permitRead.limits as ReadLimit[]) {
			const keys = wellsNamed(l.well);
			// A limit that names no well we know, or reads as several, is left out rather than guessed.
			if (keys.length !== 1) continue;
			all.set(keys[0], [...(all.get(keys[0]) ?? []), { ...l, file: { id: r.id, name: r.name } }]);
		}
	}
	for (const [key, list] of all) {
		const cur = currentLimit(list);
		if (cur) byWell.set(key, cur);
	}
	return { byWell, unread, files: rows.length, reading: permitsConfigured() };
}
