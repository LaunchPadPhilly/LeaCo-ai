import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prisma } from '$lib/server/prisma';
import { Prisma } from '../../../../prisma/generated/prisma/client.ts';
import { downloadToFile, getRoot, listAllFiles, type DropboxFile } from '$lib/server/dropbox/client';
import { cleanText, kindOf, type DocumentKindName, type Extracted } from './extract.ts';
import { OCR_NOTE, ocrConfig, ocrPdf, type OcrConfig } from './ocr.ts';
import { extractIsolated } from './isolated.ts';
import { folderOf, ingestOrder, inScope, parseSyncScope, planChanges, relativePath, toSections, type ExistingDocument, type FilePlan, type SyncScope } from './plan.ts';

export { folderOf, ingestOrder, inScope, parseSyncScope, planChanges, relativePath, toSections, type ChangePlan, type ExistingDocument, type FilePlan, type SyncScope } from './plan.ts';

/**
 * Incremental sync from the Dropbox root folder into the Document tables.
 *
 * - Only files in scope are considered: DOCUMENTS_INCLUDE_FOLDERS (JSON array of folders under
 *   the root; unset = every folder), with KMZ/KML map files always included. A stored file that
 *   falls out of scope is marked REMOVED like a deleted one.
 * - New files and files whose content hash changed are downloaded and read, unless larger than
 *   DOCUMENTS_MAX_FILE_MB (default 50): those are recorded as UNSUPPORTED without a download.
 * - Renamed or moved files (same Dropbox id, same content) only get their path updated.
 * - Files gone from Dropbox are marked REMOVED, never deleted, so history and citations
 *   keep resolving.
 * - A run that fails on one file records that file as FAILED and carries on.
 * - Renames, moves and removals are applied first (database only, seconds), so they never wait
 *   on a long download queue.
 * - A run reads new and changed files for at most RUN_BUDGET_MS, map files first and then
 *   smallest first, and leaves the rest to the next scheduled run. A large backlog (a new root
 *   folder) is worked through over several runs, each of which finishes and is recorded.
 * - Each file is marked FAILED ("the sync stopped while reading it") before it is read, and
 *   overwritten when reading finishes. If the process dies on a file (out of memory), the next
 *   run skips that file instead of dying on it again; it is retried when it changes or on --force.
 * - Only one run at a time (a partial unique index on the RUNNING row).
 *
 * Logging goes through the `log` callback the caller passes. Without --verbose it receives
 * counts only; with --verbose it also receives relative paths (never file contents).
 */

const SOURCE = 'dropbox';
/** Postgres tsvector input is limited to 1 MB; stay well under it per page. */
const MAX_PAGE_CHARS = 400_000;
const EXTRACT_TIMEOUT_MS = 5 * 60_000;
/**
 * How long a run keeps starting new files. Under the hourly schedule, so runs never overlap; one
 * file already started may still take up to EXTRACT_TIMEOUT_MS after the budget is spent.
 */
const RUN_BUDGET_MS = 45 * 60_000;
/** Progress line (counts only) every this many files. */
const PROGRESS_EVERY = 100;
/**
 * A RUNNING row older than this is a crashed run; it is closed as FAILED so a new run can start.
 * A live run ends within RUN_BUDGET_MS plus one file, so 90 minutes means a crashed run costs the
 * hourly schedule one skipped run, not three.
 */
const STALE_RUN_MS = 90 * 60_000;
const CRASH_NOTE = 'The sync stopped while reading this file (it may be too large to read). It is skipped until it changes, or on a --force run.';

// --- Running -----------------------------------------------------------------------

export type IngestOptions = { dryRun?: boolean; force?: boolean; verbose?: boolean; log?: (line: string) => void };

export type IngestCounts = {
	listed: number;
	added: number;
	updated: number;
	moved: number;
	removed: number;
	unchanged: number;
	failed: number;
	noText: number;
	attachments: number;
	largestFileBytes: number;
	/** New or changed files left for the next run because this run's time budget was spent. */
	remaining: number;
	/** Scanned PDFs read by OCR in this run. */
	ocr: number;
	/** Stored files deleted, text and all, because their folder is excluded ("!" in the folder list). */
	purged: number;
};

export type IngestResult =
	| { status: 'ok'; dryRun: boolean; counts: IngestCounts; rootPath: string; changes?: { added: string[]; updated: string[]; moved: string[]; removed: string[] } }
	| { status: 'already_running'; runningSince: string }
	| { status: 'failed'; reason: string };

class AlreadyRunning extends Error {
	constructor(readonly since: Date) {
		super('ALREADY_RUNNING');
	}
}

async function loadExisting(): Promise<ExistingDocument[]> {
	return prisma.document.findMany({
		where: { source: SOURCE, parentId: null },
		select: { id: true, sourceFileId: true, path: true, contentHash: true, status: true, kind: true, extraction: true, ocrAt: true }
	});
}

/** Lists Dropbox and compares; writes nothing. Shared by --dry-run and the MCP tool. */
export async function previewChanges(force = false) {
	const scope = syncScope();
	const [root, listed, existing] = await Promise.all([getRoot(), listAllFiles(), loadExisting()]);
	const files = listed.filter((file) => inScope(relativePath(root, file), scope));
	return { root, files, scope, outOfScope: listed.length - files.length, plan: planChanges(root, files, existing, force, { retryScanned: ocrConfig() !== null }) };
}

/** Deletes every stored document (any status) in an excluded folder; returns their ids. */
async function purgeExcluded(scope: SyncScope): Promise<Set<string>> {
	if (!scope.excludeFolders.length) return new Set();
	const where = { source: SOURCE, parentId: null, OR: scope.excludeFolders.map((folder) => ({ path: { startsWith: `${folder}/`, mode: 'insensitive' as const } })) };
	const docs = await prisma.document.findMany({ where, select: { id: true } });
	if (docs.length) await prisma.document.deleteMany({ where: { id: { in: docs.map((d) => d.id) } } });
	return new Set(docs.map((d) => d.id));
}

/** Read from the process environment on each call, so a changed secret applies on the next task. */
export function syncScope(): SyncScope {
	return parseSyncScope(process.env);
}

export async function runIngest(options: IngestOptions = {}): Promise<IngestResult> {
	const log = options.log ?? (() => {});
	const counts: IngestCounts = { listed: 0, added: 0, updated: 0, moved: 0, removed: 0, unchanged: 0, failed: 0, noText: 0, attachments: 0, largestFileBytes: 0, remaining: 0, ocr: 0, purged: 0 };

	if (options.dryRun) {
		const { root, files, plan } = await previewChanges(options.force);
		Object.assign(counts, {
			listed: files.length,
			added: plan.added.length,
			updated: plan.updated.length,
			moved: plan.moved.length,
			removed: plan.removed.length,
			unchanged: plan.unchanged.length,
			largestFileBytes: Math.max(0, ...files.map((f) => f.size))
		});
		return {
			status: 'ok',
			dryRun: true,
			counts,
			rootPath: root.pathDisplay,
			changes: options.verbose
				? {
						added: plan.added.map((p) => p.path),
						updated: plan.updated.map((p) => p.path),
						moved: plan.moved.map((p) => `${p.existing?.path} → ${p.path}`),
						removed: plan.removed.map((d) => d.path)
					}
				: undefined
		};
	}

	let runId: string;
	try {
		runId = await startRun(Boolean(options.force));
	} catch (error) {
		if (error instanceof AlreadyRunning) return { status: 'already_running', runningSince: error.since.toISOString() };
		throw error;
	}

	try {
		const { root, files, scope, outOfScope, plan } = await previewChanges(options.force);
		counts.listed = files.length;
		counts.unchanged = plan.unchanged.length;
		counts.largestFileBytes = Math.max(0, ...files.map((f) => f.size));
		log(`root=${root.pathDisplay} listed=${files.length} outOfScope=${outOfScope} includeFolders=${scope.includeFolders.length || 'all'} excludeFolders=${scope.excludeFolders.length} maxFileMB=${Math.round(scope.maxFileBytes / 1_048_576)} added=${plan.added.length} updated=${plan.updated.length} moved=${plan.moved.length} removed=${plan.removed.length}`);

		// Database-only changes first: they take seconds and must not wait on the download queue.
		// Excluded folders hold sensitive files: delete what is stored from them, pages and
		// attachments included (cascade), rather than keep it as REMOVED.
		const purged = await purgeExcluded(scope);
		counts.purged = purged.size;
		if (purged.size) log(`purged=${purged.size} (excluded folders)`);

		for (const item of plan.moved) {
			await prisma.document.update({
				where: { id: item.existing!.id },
				data: { path: item.path, folder: folderOf(item.path), name: item.file.name, modifiedAt: parseDate(item.file.serverModified) }
			});
			counts.moved++;
			if (options.verbose) log(`moved ${item.existing!.path} → ${item.path}`);
		}

		const removedAt = new Date();
		for (const doc of plan.removed) {
			if (purged.has(doc.id)) continue;
			await prisma.document.updateMany({ where: { OR: [{ id: doc.id }, { parentId: doc.id }] }, data: { status: 'REMOVED', removedAt } });
			counts.removed++;
			if (options.verbose) log(`removed ${doc.path}`);
		}
		if (plan.moved.length || plan.removed.length) log(`applied moved=${counts.moved} removed=${counts.removed}`);

		// Then new and changed files, map files first and smallest first, within the time budget.
		const queue = ingestOrder([
			...plan.added.map((item) => ({ ...item, label: 'added' as const })),
			...plan.updated.map((item) => ({ ...item, label: 'updated' as const }))
		]);
		const deadline = Date.now() + RUN_BUDGET_MS;
		const ocr = ocrConfig();
		const workDir = await mkdtemp(join(tmpdir(), 'documents-ingest-'));
		try {
			for (const [index, item] of queue.entries()) {
				if (Date.now() > deadline) {
					counts.remaining = queue.length - index;
					log(`budget reached after ${index} of ${queue.length} files; ${counts.remaining} left for the next run`);
					break;
				}
				const outcome = await ingestFile(item, workDir, scope.maxFileBytes, ocr);
				if (outcome.ocr) counts.ocr++;
				counts[item.label]++;
				counts.attachments += outcome.attachments;
				if (outcome.extraction === 'FAILED') counts.failed++;
				if (outcome.extraction === 'NO_TEXT') counts.noText++;
				if (options.verbose) log(`${item.label} ${outcome.extraction} ${formatBytes(item.file.size)} ${item.path}`);
				if ((index + 1) % PROGRESS_EVERY === 0) log(`progress ${index + 1}/${queue.length} failed=${counts.failed} noText=${counts.noText} ocr=${counts.ocr} rssMB=${Math.round(process.memoryUsage.rss() / 1_048_576)}`);
			}
		} finally {
			await rm(workDir, { recursive: true, force: true });
		}

		await prisma.documentIngestRun.update({ where: { id: runId }, data: { status: 'SUCCEEDED', finishedAt: new Date(), counts } });
		return { status: 'ok', dryRun: false, counts, rootPath: root.pathDisplay };
	} catch (error) {
		const reason = error instanceof Error ? error.message.slice(0, 300) : 'Ingest failed.';
		await prisma.documentIngestRun.update({ where: { id: runId }, data: { status: 'FAILED', finishedAt: new Date(), counts, error: reason } });
		return { status: 'failed', reason };
	}
}

async function startRun(force: boolean): Promise<string> {
	await prisma.documentIngestRun.updateMany({
		where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - STALE_RUN_MS) } },
		data: { status: 'FAILED', finishedAt: new Date(), error: 'Closed as stale: the run did not finish.' }
	});
	try {
		const run = await prisma.documentIngestRun.create({ data: { force } });
		return run.id;
	} catch (error) {
		if ((error as { code?: string }).code === 'P2002') {
			const running = await prisma.documentIngestRun.findFirst({ where: { status: 'RUNNING' }, select: { startedAt: true } });
			throw new AlreadyRunning(running?.startedAt ?? new Date());
		}
		throw error;
	}
}

function parseDate(value: string | null | undefined): Date | null {
	if (!value) return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

function formatBytes(bytes: number) {
	if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)}MB`;
	return `${Math.round(bytes / 1024)}KB`;
}

function safeReason(error: unknown) {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/\s+/g, ' ').slice(0, 200) || 'Unknown error.';
}

/** Page texts ready to store: sections for single-page kinds, capped per page. */
function pagesFor(kind: DocumentKindName, extracted: Extracted): string[] {
	// PDF pages, spreadsheet pages (a sheet, or a run of its rows) and slides are stored as made; other kinds are one long text, split here.
	const pages = kind === 'PDF' || kind === 'SPREADSHEET' || kind === 'PRESENTATION' ? extracted.pages : extracted.pages.flatMap((page) => toSections(page));
	return pages.map((page) => (page.length > MAX_PAGE_CHARS ? page.slice(0, MAX_PAGE_CHARS) : page));
}

/**
 * A PDF with no text layer goes to OCR. Returns the extraction to store and whether the attempt is
 * final (ocrAt is set): a result, no text found, or over the page cap. An error is not final, so
 * the next run tries again.
 */
async function readScanned(bytes: Uint8Array, extracted: Extracted, ocr: OcrConfig): Promise<{ extracted: Extracted; final: boolean; read: boolean }> {
	const pageCount = extracted.pages.length;
	if (pageCount > ocr.maxPages) {
		return { extracted: { ...extracted, note: `Scanned PDF of ${pageCount} pages; OCR reads at most ${ocr.maxPages} pages per file.` }, final: true, read: false };
	}
	try {
		const { pages, partial } = await ocrPdf(bytes, pageCount, ocr);
		const text = pages.map(cleanText);
		if (text.every((page) => page === '')) return { extracted: { status: 'NO_TEXT', pages: text, note: 'Scanned PDF; OCR found no text.' }, final: true, read: true };
		return { extracted: { status: 'OK', pages: text, note: partial ? `${OCR_NOTE} Some pages could not be read.` : OCR_NOTE }, final: true, read: true };
	} catch (error) {
		return { extracted: { ...extracted, note: `Scanned PDF; OCR failed (${safeReason(error)}). Tried again on the next run.` }, final: false, read: false };
	}
}

async function ingestFile(item: FilePlan, workDir: string, maxFileBytes: number, ocr: OcrConfig | null = null): Promise<{ extraction: 'OK' | 'NO_TEXT' | 'UNSUPPORTED' | 'FAILED'; attachments: number; ocr: boolean }> {
	const { file, path } = item;
	const kind = kindOf(file.name);
	const base = {
		source: SOURCE,
		sourceFileId: file.id,
		path,
		folder: folderOf(path),
		name: file.name,
		kind,
		sizeBytes: file.size,
		contentHash: file.contentHash,
		modifiedAt: parseDate(file.serverModified),
		status: 'ACTIVE' as const,
		removedAt: null
	};

	let extracted: Extracted | null = null;
	let failure: string | null = null;
	let ocrAt: Date | null = null;
	let ocrRead = false;
	if (kind === 'OTHER') {
		extracted = { status: 'UNSUPPORTED', pages: [], note: 'File type is not read.' };
	} else if (file.size > maxFileBytes) {
		extracted = { status: 'UNSUPPORTED', pages: [], note: `Larger than ${Math.round(maxFileBytes / 1_048_576)} MB; not downloaded.` };
	} else {
		// Crash guard: if the process dies while reading (out of memory), this row stays, with the
		// new content hash, so the next run sees the file as unchanged and moves past it. A file
		// that is read normally overwrites it below. Existing pages are left alone until then.
		await prisma.document.upsert({
			where: { source_sourceFileId: { source: SOURCE, sourceFileId: file.id } },
			create: { ...base, extraction: 'FAILED', extractionNote: CRASH_NOTE, pageCount: 0 },
			update: { contentHash: file.contentHash, extraction: 'FAILED', extractionNote: CRASH_NOTE }
		});
		const tmp = join(workDir, 'file');
		try {
			await downloadToFile(file.id, tmp);
			const bytes = new Uint8Array(await readFile(tmp));
			extracted = await extractIsolated(kind, file.name, bytes, EXTRACT_TIMEOUT_MS);
			if (ocr && kind === 'PDF' && extracted.status === 'NO_TEXT') {
				const scanned = await readScanned(bytes, extracted, ocr);
				extracted = scanned.extracted;
				ocrRead = scanned.read;
				if (scanned.final) ocrAt = new Date();
			}
		} catch (error) {
			failure = safeReason(error);
		} finally {
			await rm(tmp, { force: true });
		}
	}

	const pages = extracted ? pagesFor(kind, extracted) : [];
	const extraction: 'OK' | 'NO_TEXT' | 'UNSUPPORTED' | 'FAILED' = failure ? 'FAILED' : extracted!.status;
	const data = {
		...base,
		extraction,
		extractionNote: failure ?? extracted?.note ?? null,
		pageCount: pages.length,
		ocrAt,
		meta: (extracted?.meta as Prisma.InputJsonValue | undefined) ?? undefined
	};

	const document = await prisma.$transaction(async (tx) => {
		const doc = await tx.document.upsert({
			where: { source_sourceFileId: { source: SOURCE, sourceFileId: file.id } },
			create: data,
			update: { ...data, meta: (extracted?.meta as Prisma.InputJsonValue | undefined) ?? Prisma.DbNull }
		});
		await tx.documentPage.deleteMany({ where: { documentId: doc.id } });
		await tx.documentPlace.deleteMany({ where: { documentId: doc.id } });
		await tx.document.deleteMany({ where: { parentId: doc.id } });
		if (pages.length) {
			await tx.documentPage.createMany({ data: pages.map((text, i) => ({ documentId: doc.id, pageNumber: i + 1, text })) });
		}
		if (extracted?.places?.length) {
			await tx.documentPlace.createMany({
				data: extracted.places.map((p) => ({ documentId: doc.id, ...p, coordinates: p.coordinates ?? undefined }))
			});
		}
		return doc;
	}, { timeout: 120_000 });

	let attachmentCount = 0;
	for (const [index, attachment] of (extracted?.attachments ?? []).entries()) {
		await ingestAttachment(document.id, file, path, index, attachment);
		attachmentCount++;
	}
	return { extraction, attachments: attachmentCount, ocr: ocrRead };
}

async function ingestAttachment(parentId: string, file: DropboxFile, parentPath: string, index: number, attachment: { name: string; bytes: Uint8Array }) {
	const kind = kindOf(attachment.name);
	let extracted: Extracted | null = null;
	let failure: string | null = null;
	try {
		extracted = await extractIsolated(kind, attachment.name, attachment.bytes, EXTRACT_TIMEOUT_MS);
	} catch (error) {
		failure = safeReason(error);
	}
	const pages = extracted ? pagesFor(kind, extracted) : [];
	const path = `${parentPath} › ${attachment.name}`;
	await prisma.document.create({
		data: {
			source: SOURCE,
			sourceFileId: `${file.id}#${index}`,
			parentId,
			path,
			folder: folderOf(parentPath),
			name: attachment.name,
			kind,
			sizeBytes: attachment.bytes.byteLength,
			contentHash: file.contentHash,
			modifiedAt: parseDate(file.serverModified),
			extraction: failure ? 'FAILED' : extracted!.status,
			extractionNote: failure ?? extracted?.note ?? null,
			pageCount: pages.length,
			meta: (extracted?.meta as Prisma.InputJsonValue | undefined) ?? undefined,
			pages: pages.length ? { create: pages.map((text, i) => ({ pageNumber: i + 1, text })) } : undefined,
			places: extracted?.places?.length
				? { create: extracted.places.map((p) => ({ ...p, coordinates: p.coordinates ?? undefined })) }
				: undefined
		}
	});
}
