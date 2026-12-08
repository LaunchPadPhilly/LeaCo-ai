/**
 * Pure helpers for finding files by name and browsing the Dropbox listing. No database, no
 * network, so unit tests can import them.
 */

/**
 * Words to match against a file's path, each one required ("goodnight agreement" finds
 * "Customers Strategic Partners/Goodnight/Goodnight WSA Agreement.pdf"). Quotes keep a phrase
 * together. At most 8 terms, each at least 2 characters.
 */
export function pathTerms(query: string): string[] {
	const terms: string[] = [];
	for (const match of query.matchAll(/"([^"]+)"|(\S+)/g)) {
		const term = (match[1] ?? match[2]).trim();
		if (term.length >= 2 && !terms.some((t) => t.toLowerCase() === term.toLowerCase())) terms.push(term);
	}
	return terms.slice(0, 8);
}

/** Folder path with no leading or trailing slash; "" for the root. */
export function cleanFolder(folder: string | undefined): string {
	return (folder ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export type ListedFile = { id: string; path: string; size: number; modifiedAt: string; inScope: boolean };

export type FolderView = {
	folder: string;
	/** Immediate subfolders, with how many files sit anywhere below them. */
	subfolders: { name: string; path: string; files: number; synced: number; notSynced: number }[];
	/** Files directly in the folder. */
	files: ListedFile[];
	totalFiles: number;
};

/**
 * One level of the Dropbox listing (paths relative to the root). Folder matching ignores case, as
 * Dropbox does; names keep the case of the first file seen.
 */
export function folderView(listing: ListedFile[], folder: string): FolderView {
	const current = cleanFolder(folder);
	const prefix = current ? `${current.toLowerCase()}/` : '';
	const subfolders = new Map<string, { name: string; path: string; files: number; synced: number; notSynced: number }>();
	const files: ListedFile[] = [];
	for (const file of listing) {
		const lower = file.path.toLowerCase();
		if (prefix && !lower.startsWith(prefix)) continue;
		const rest = file.path.slice(prefix.length);
		const slash = rest.indexOf('/');
		if (slash === -1) {
			files.push(file);
			continue;
		}
		const name = rest.slice(0, slash);
		const key = name.toLowerCase();
		const entry = subfolders.get(key) ?? { name, path: current ? `${current}/${name}` : name, files: 0, synced: 0, notSynced: 0 };
		entry.files++;
		if (file.inScope) entry.synced++;
		else entry.notSynced++;
		subfolders.set(key, entry);
	}
	files.sort((a, b) => a.path.localeCompare(b.path));
	return {
		folder: current,
		subfolders: [...subfolders.values()].sort((a, b) => a.name.localeCompare(b.name)),
		files,
		totalFiles: files.length
	};
}
