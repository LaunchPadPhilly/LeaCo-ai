import { describe, expect, it } from 'vitest';
import { isConflictedCopy, versionInfo, versionKey, versionLabel, type VersionCandidate } from '../../src/lib/server/documents/versions.ts';

describe('versionKey', () => {
	it('gives drafts, clean-ups and executed copies of one agreement the same key', () => {
		const names = [
			'2026.05.18 First Amended and Restated WSA (XRI and LeaCo) (Execution)_Clean-up comments_CLEAN.docx',
			'2026.05.18 First Amended and Restated WSA (XRI and LeaCo) (Execution).docx',
			'First Amended and Restated WSA (XRI and LeaCo) v3 DRAFT 2026-04-30.docx',
			'First Amended and Restated WSA (XRI and LeaCo) - Executed.pdf'
		];
		expect(new Set(names.map(versionKey)).size).toBe(1);
		expect(versionKey(names[0])).toBe('first amended and restated wsa xri and leaco');
	});
	it('drops Dropbox conflicted-copy markers and copy numbers', () => {
		expect(versionKey("Grazing Lease (Jane Doe's conflicted copy 2026-01-02).docx")).toBe(versionKey('Grazing Lease.docx'));
		expect(versionKey('Grazing Lease (1).docx')).toBe('grazing lease');
		expect(versionKey('Exhibit_TXWI_LIZL_0035_10.pdf')).toBe(versionKey('Exhibit_TXWI.LIZL.0035.10.pdf'));
	});
	it('keeps different documents apart', () => {
		expect(versionKey('SWD_RRR_LeaCo_Execution.docx')).not.toBe(versionKey('SUA_RRR_LeaCo_Execution.docx'));
		expect(versionKey('Lizard Loop LeaCo ONEOK Redline (sent to OKE).docx')).not.toBe(versionKey('Lizard Loop LeaCo ONEOK Redline.docx'));
	});
});

describe('versionLabel', () => {
	it('reads what a file name says it is', () => {
		expect(versionLabel('Scout LeaCo Assignment_Executed.pdf')).toBe('executed');
		expect(versionLabel('MSEP - FAE II Mutual CA (11.5.24)_MS signed.pdf')).toBe('executed');
		expect(versionLabel('Lizard Loop Redline LeaCo 11.23.26.docx')).toBe('redline');
		expect(versionLabel('LeaCo Form 3160-5 (Draft 2022-11-01).pdf')).toBe('draft');
		expect(versionLabel('WSA_CLEAN.docx')).toBe('clean');
		expect(versionLabel('Grazing Lease_RRR_LeaCo_Execution.docx')).toBeNull();
		expect(versionLabel('Unit_Map.pdf')).toBeNull();
	});
	it('spots conflicted copies', () => {
		expect(isConflictedCopy("Budget (Jane Doe's conflicted copy 2026-01-02).xlsx")).toBe(true);
		expect(isConflictedCopy('Budget.xlsx')).toBe(false);
	});
});

describe('versionInfo', () => {
	const doc = (id: string, name: string, modified: string, hash: string, folder = 'XRI/WSA'): VersionCandidate => ({
		id, name, folder, path: `${folder}/${name}`, modifiedAt: new Date(modified), contentHash: hash
	});
	const draft = doc('1', 'XRI WSA v2 DRAFT.docx', '2026-04-01', 'a');
	const clean = doc('2', 'XRI WSA CLEAN.docx', '2026-05-18', 'b');
	const copy = doc('3', 'XRI WSA CLEAN.docx', '2026-05-20', 'b', 'XRI/Data Room');
	const other = doc('4', 'Term Sheet.docx', '2026-06-01', 'c');
	const all = [draft, clean, copy, other];

	it('tells an older draft that a newer version exists, newest first', () => {
		const info = versionInfo(draft, all)!;
		expect(info.newest).toBe(false);
		expect(info.label).toBe('draft');
		expect(info.otherVersions.map((v) => [v.documentId, v.label])).toEqual([['2', 'clean']]);
		expect(info.identicalCopies).toEqual([]);
	});
	it('marks the newest version and lists identical copies elsewhere', () => {
		const info = versionInfo(clean, all)!;
		expect(info.newest).toBe(true);
		expect(info.identicalCopies).toEqual([{ documentId: '3', path: 'XRI/Data Room/XRI WSA CLEAN.docx' }]);
	});
	it('returns null for a file with no versions, copies or label', () => {
		expect(versionInfo(other, all)).toBeNull();
	});
	it('does not group on a key too short to mean anything', () => {
		const a = doc('5', 'WBD.pdf', '2026-01-01', 'x', 'Wells/RYU 6');
		const b = doc('6', 'WBD (1).pdf', '2026-02-01', 'y', 'Wells/RYU 6');
		expect(versionInfo(a, [a, b])).toBeNull();
	});
});
