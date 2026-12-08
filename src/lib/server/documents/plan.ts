import type { DropboxFile, DropboxRoot } from '../dropbox/client.ts';
import { kindOf } from './extract.ts';

/**
 * Pure planning helpers for the document sync: no database, no network, so unit tests can
 * import them without a DATABASE_URL.
 */

/** Non-PDF text is split into sections of about this size so search snippets stay focused. */
const SECTION_CHARS = 20_000;

export type ExistingDocument = {
	id: string;
	sourceFileId: string;
	path: string;
	contentHash: string | null;
	status: 'ACTIVE' | 'REMOVED';
	/** Kind recorded when the file was read. Optional so older callers and tests need not set it. */
	kind?: string;
	/** How the file was read, and when OCR last finished for it (scanned PDFs). */
	extraction?: string;
	ocrAt?: Date | null;
};

export type PlanOptions = {
	/** OCR is available: scanned PDFs never put through it are read again (once). */
	retryScanned?: boolean;
};

export type FilePlan = { file: DropboxFile; path: string; existing?: ExistingDocument };

export type ChangePlan = {
	added: FilePlan[];
	updated: FilePlan[];
	moved: FilePlan[];
	unchanged: FilePlan[];
	removed: ExistingDocument[];
};

/** Path relative to the root folder, in Dropbox's display case. */
export function relativePath(root: Pick<DropboxRoot, 'pathLower'>, file: Pick<DropboxFile, 'pathLower' | 'pathDisplay'>): string {
	const prefix = root.pathLower.endsWith('/') ? root.pathLower : `${root.pathLower}/`;
	if (root.pathLower && file.pathLower.startsWith(prefix)) return file.pathDisplay.slice(prefix.length);
	return file.pathDisplay.replace(/^\//, '');
}

export function folderOf(path: string): string {
	const index = path.lastIndexOf('/');
	return index === -1 ? '' : path.slice(0, index);
}

// --- Sync scope ------------------------------------------------------------------------

/**
 * Which files under the root the sync reads. The folder list is configuration, not code: it
 * names the client's folders, and this repository is public. It comes from the environment
 * secret as DOCUMENTS_INCLUDE_FOLDERS (a JSON array of folder paths relative to the root).
 * An entry starting with "!" excludes that folder instead, wherever it sits, map files included:
 * ["Operations", "!Operations/Timesheets"]. Only exclusions means every folder but those. Files
 * already stored from an excluded folder are deleted, text and all, on the next run
 * (purgeExcluded in ingest.ts), so sensitive folders leave nothing behind.
 */
export type SyncScope = {
	/** Lower-cased folder paths, no leading or trailing slash. Empty means every folder. */
	includeFolders: string[];
	/** Lower-cased folders never read or kept ("!" entries); wins over everything else. */
	excludeFolders: string[];
	/** Files larger than this are listed and recorded but never downloaded. */
	maxFileBytes: number;
};

export const DEFAULT_MAX_FILE_MB = 50;

/** Map files are small and the map needs them wherever they sit, so they ignore the folder list. */
const ALWAYS_INCLUDED = /\.(kmz|kml)$/i;

const normalizeFolder = (folder: string) =>
	folder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();

/**
 * Parses the two optional settings. Both unset reproduces the old behaviour (every folder,
 * 50 MB cap). A malformed value throws: syncing everything by accident is the failure this
 * setting exists to prevent.
 */
export function parseSyncScope(env: { DOCUMENTS_INCLUDE_FOLDERS?: string; DOCUMENTS_MAX_FILE_MB?: string }): SyncScope {
	let includeFolders: string[] = [];
	let excludeFolders: string[] = [];
	const rawFolders = env.DOCUMENTS_INCLUDE_FOLDERS?.trim();
	if (rawFolders) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawFolders);
		} catch {
			throw new Error('DOCUMENTS_INCLUDE_FOLDERS must be a JSON array of folder paths, e.g. ["Engineering","Land/Maps"].');
		}
		if (!Array.isArray(parsed) || parsed.some((f) => typeof f !== 'string')) {
			throw new Error('DOCUMENTS_INCLUDE_FOLDERS must be a JSON array of strings.');
		}
		const entries = (parsed as string[]).map((entry) => entry.trim());
		includeFolders = [...new Set(entries.filter((e) => !e.startsWith('!')).map(normalizeFolder).filter(Boolean))];
		excludeFolders = [...new Set(entries.filter((e) => e.startsWith('!')).map((e) => normalizeFolder(e.slice(1))).filter(Boolean))];
		if (includeFolders.length === 0 && excludeFolders.length === 0) throw new Error('DOCUMENTS_INCLUDE_FOLDERS lists no folders; leave it unset to read every folder.');
	}

	let maxFileMb = DEFAULT_MAX_FILE_MB;
	const rawMax = env.DOCUMENTS_MAX_FILE_MB?.trim();
	if (rawMax) {
		maxFileMb = Number(rawMax);
		if (!Number.isFinite(maxFileMb) || maxFileMb <= 0) throw new Error('DOCUMENTS_MAX_FILE_MB must be a positive number of megabytes.');
	}
	return { includeFolders, excludeFolders, maxFileBytes: Math.round(maxFileMb * 1_048_576) };
}

/** Whether a file (path relative to the root) is read by the sync. */
export function inScope(path: string, scope: Pick<SyncScope, 'includeFolders'> & Partial<Pick<SyncScope, 'excludeFolders'>>): boolean {
	if (isExcluded(path, scope)) return false;
	if (scope.includeFolders.length === 0 || ALWAYS_INCLUDED.test(path)) return true;
	const lower = path.toLowerCase();
	return scope.includeFolders.some((folder) => lower.startsWith(`${folder}/`));
}

/** Whether a file sits in an excluded folder: never read, listed by name, or kept. */
export function isExcluded(path: string, scope: Partial<Pick<SyncScope, 'excludeFolders'>>): boolean {
	const lower = path.toLowerCase();
	return (scope.excludeFolders ?? []).some((folder) => lower.startsWith(`${folder}/`));
}

/**
 * The order a run reads files in: map files first (the map depends on them and they are small),
 * then smallest first. A run stops taking new files when its time budget is spent, so this puts
 * the most files, and the ones the site shows, into each run; the largest wait for later runs.
 */
export function ingestOrder<T extends Pick<FilePlan, 'path'> & { file: Pick<DropboxFile, 'size'> }>(items: T[]): T[] {
	const isMap = (item: T) => (ALWAYS_INCLUDED.test(item.path) ? 0 : 1);
	return [...items].sort((a, b) => isMap(a) - isMap(b) || a.file.size - b.file.size || a.path.localeCompare(b.path));
}

/** Pure diff between a Dropbox listing and the stored top-level documents. */
export function planChanges(root: Pick<DropboxRoot, 'pathLower'>, files: DropboxFile[], existing: ExistingDocument[], force = false, options: PlanOptions = {}): ChangePlan {
	const byId = new Map(existing.map((doc) => [doc.sourceFileId, doc]));
	const plan: ChangePlan = { added: [], updated: [], moved: [], unchanged: [], removed: [] };
	const seen = new Set<string>();

	for (const file of files) {
		seen.add(file.id);
		const path = relativePath(root, file);
		const doc = byId.get(file.id);
		const item = { file, path, existing: doc };
		if (!doc || doc.status === 'REMOVED') plan.added.push(item);
		// A kind that changed means the sync now reads this type differently (e.g. spreadsheets,
		// once stored as OTHER and not read): read it again even though the content is the same.
		else if (force || doc.contentHash !== file.contentHash || (doc.kind !== undefined && doc.kind !== kindOf(file.name))) plan.updated.push(item);
		// A scanned PDF stored before OCR was available is read again once OCR is on.
		else if (options.retryScanned && doc.kind === 'PDF' && doc.extraction === 'NO_TEXT' && !doc.ocrAt) plan.updated.push(item);
		else if (doc.path !== path) plan.moved.push(item);
		else plan.unchanged.push(item);
	}
	for (const doc of existing) if (doc.status === 'ACTIVE' && !seen.has(doc.sourceFileId)) plan.removed.push(doc);
	return plan;
}

/** Splits long single-page text into sections at paragraph boundaries. */
export function toSections(text: string, size = SECTION_CHARS): string[] {
	if (text.length <= size) return [text];
	const sections: string[] = [];
	let current = '';
	for (const paragraph of text.split('\n\n')) {
		if (current && current.length + paragraph.length + 2 > size) {
			sections.push(current);
			current = '';
		}
		if (paragraph.length > size) {
			for (let i = 0; i < paragraph.length; i += size) sections.push(paragraph.slice(i, i + size));
			continue;
		}
		current = current ? `${current}\n\n${paragraph}` : paragraph;
	}
	if (current) sections.push(current);
	return sections;
}
