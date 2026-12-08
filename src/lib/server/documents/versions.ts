/**
 * Marks versions of a document so answers quote the current one. Pure: no database, no network.
 *
 * Dropbox holds many near-copies of the same agreement: drafts, redlines, clean copies, executed
 * scans, "(1)" copies and Dropbox's own "(conflicted copy)" files. Files in the same folder whose
 * names differ only by dates and words like draft, redline, clean, final or executed are treated
 * as versions of one document; files with identical content anywhere are copies. Names are only a
 * hint (two yearly test reports in one folder can look like versions), so the result names the
 * other files and their dates and leaves the judgment to the reader.
 */

const EXTENSION = /\.[a-z0-9]{1,5}$/i;
const CONFLICTED = /\(([^)]*\bconflicted copy\b[^)]*)\)/gi;
const DATES = [
	/\b\d{4}[-._ ]\d{1,2}[-._ ]\d{1,2}\b/g, // 2026-05-18, 2026.05.18, 2026 05 18
	/\b\d{1,2}[-._]\d{1,2}[-._]\d{2,4}\b/g, // 11.23.26, 05-18-2026
	/\b\d{4}[-._ ]\d{1,2}\b/g, // 2026-05, 2023 08
	/\b(?:19|20)\d{2}\b/g, // a lone year
	/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/g // month names
];
const VERSION_WORDS =
	/\b(?:v\d+(?:\.\d+)*|vfinal|rev(?:ision)?\s*\d*|drafts?|redlines?|redlined|clean(?:[- ]?up)?|final|executed|execution|signed|fully executed|comments?|markup|marked|copy|updated|revised|latest|new|old)\b/g;
const COPY_NUMBER = /(?:\(\d+\)|[_ ]\d{1,2})$/;

/** Name reduced to what stays the same across versions: no extension, dates or version words. */
export function versionKey(name: string): string {
	// Underscores count as word characters in regular expressions; treat them as spaces so "_CLEAN" is a word.
	let key = name.replace(EXTENSION, '').toLowerCase().replace(/_+/g, ' ').replace(CONFLICTED, ' ');
	for (const pattern of DATES) key = key.replace(pattern, ' ');
	key = key.replace(VERSION_WORDS, ' ');
	key = key.replace(/[^a-z0-9]+/g, ' ').trim();
	key = key.replace(COPY_NUMBER, '').trim();
	return key;
}

export type VersionLabel = 'executed' | 'redline' | 'draft' | 'clean' | 'final' | null;

/** What the file name says this version is. "Execution" names a signing-ready copy, not a signed one. */
export function versionLabel(name: string): VersionLabel {
	const n = name.toLowerCase().replace(/_+/g, ' ');
	if (/\b(?:fully )?executed\b|\bsigned\b/.test(n)) return 'executed';
	if (/\bredline/.test(n)) return 'redline';
	if (/\bdraft/.test(n)) return 'draft';
	if (/\bclean\b/.test(n)) return 'clean';
	if (/\bfinal\b|\bvfinal\b/.test(n)) return 'final';
	return null;
}

export function isConflictedCopy(name: string): boolean {
	return /\bconflicted copy\b/i.test(name);
}

export type VersionCandidate = { id: string; name: string; folder: string; modifiedAt: Date | null; contentHash: string | null; path: string };

export type VersionInfo = {
	/** What the file name says this copy is (executed, redline, draft, clean, final). */
	label: VersionLabel;
	/** A Dropbox "conflicted copy": two edits collided; the other file is usually the one to use. */
	conflictedCopy: boolean;
	/** No other version in the folder was modified later. */
	newest: boolean;
	/** Other versions in the same folder, newest first. */
	otherVersions: { documentId: string; name: string; modifiedAt: string | null; label: VersionLabel; conflictedCopy: boolean }[];
	/** Files with exactly the same content elsewhere. */
	identicalCopies: { documentId: string; path: string }[];
};

/** Shortest key worth grouping on: "wbd" or "mit" alone says too little about a document. */
const MIN_KEY_LENGTH = 4;
const MAX_LISTED = 10;

const time = (d: Date | null) => d?.getTime() ?? 0;

/** Versions and copies of one document among candidates (same folder, or same content). Null when there are none to mention. */
export function versionInfo(target: VersionCandidate, candidates: VersionCandidate[]): VersionInfo | null {
	const key = versionKey(target.name);
	const others = candidates.filter((c) => c.id !== target.id);
	const versions =
		key.length >= MIN_KEY_LENGTH
			? others.filter((c) => c.folder === target.folder && c.contentHash !== target.contentHash && versionKey(c.name) === key)
			: [];
	const copies = target.contentHash ? others.filter((c) => c.contentHash === target.contentHash) : [];
	const label = versionLabel(target.name);
	const conflictedCopy = isConflictedCopy(target.name);
	if (!versions.length && !copies.length && !label && !conflictedCopy) return null;

	versions.sort((a, b) => time(b.modifiedAt) - time(a.modifiedAt));
	return {
		label,
		conflictedCopy,
		newest: versions.every((v) => time(v.modifiedAt) <= time(target.modifiedAt)),
		otherVersions: versions.slice(0, MAX_LISTED).map((v) => ({
			documentId: v.id,
			name: v.name,
			modifiedAt: v.modifiedAt?.toISOString() ?? null,
			label: versionLabel(v.name),
			conflictedCopy: isConflictedCopy(v.name)
		})),
		identicalCopies: copies.slice(0, MAX_LISTED).map((c) => ({ documentId: c.id, path: c.path }))
	};
}
