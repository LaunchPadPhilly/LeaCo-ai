import { describe, expect, it } from 'vitest';
import { cleanFolder, folderView, pathTerms, type ListedFile } from '../../src/lib/server/documents/find.ts';

describe('pathTerms', () => {
	it('splits words, keeps quoted phrases together, drops one-letter words and duplicates', () => {
		expect(pathTerms('goodnight agreement')).toEqual(['goodnight', 'agreement']);
		expect(pathTerms('"water services" XRI x xri')).toEqual(['water services', 'XRI']);
	});
	it('caps the number of terms', () => {
		expect(pathTerms('a1 b2 c3 d4 e5 f6 g7 h8 i9 j10')).toHaveLength(8);
	});
	it('returns nothing for an empty query', () => {
		expect(pathTerms('   ')).toEqual([]);
	});
});

describe('cleanFolder', () => {
	it('strips slashes and turns backslashes into slashes', () => {
		expect(cleanFolder('/Operations/RYU/')).toBe('Operations/RYU');
		expect(cleanFolder(String.raw`Operations\RYU`)).toBe('Operations/RYU');
		expect(cleanFolder(undefined)).toBe('');
	});
});

describe('folderView', () => {
	const file = (path: string, inScope: boolean): ListedFile => ({ id: `id:${path}`, path, size: 10, modifiedAt: '2026-12-01T00:00:00Z', inScope });
	const listing = [
		file('readme.pdf', true),
		file('Operations/RYU/MIT.pdf', true),
		file('Operations/Accounting/2025 GL.xlsx', false),
		file('operations/accounting/2024 GL.xlsx', false),
		file('Operations/notes.docx', true),
		file('Land/map.kmz', true)
	];
	it('lists top-level folders with synced and not-synced counts, and root files', () => {
		const view = folderView(listing, '');
		expect(view.subfolders).toEqual([
			{ name: 'Land', path: 'Land', files: 1, synced: 1, notSynced: 0 },
			{ name: 'Operations', path: 'Operations', files: 4, synced: 2, notSynced: 2 }
		]);
		expect(view.files.map((f) => f.path)).toEqual(['readme.pdf']);
	});
	it('matches folders without regard to case, as Dropbox does', () => {
		const view = folderView(listing, 'OPERATIONS');
		expect(view.subfolders.map((s) => [s.name, s.files])).toEqual([['Accounting', 2], ['RYU', 1]]);
		expect(view.files.map((f) => f.path)).toEqual(['Operations/notes.docx']);
	});
	it('returns an empty view for a folder that does not exist', () => {
		expect(folderView(listing, 'Nope')).toMatchObject({ subfolders: [], files: [], totalFiles: 0 });
	});
});
