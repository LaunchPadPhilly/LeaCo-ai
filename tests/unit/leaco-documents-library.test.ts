import { describe, expect, it } from 'vitest';
import { groupOf, normalizeName, wellMatchers, wellsInPath, wellsInText } from '../../src/lib/leaco/documents/library';

// Invented paths: the real folder names are the client's and stay out of this public repo.
const WELLS = [
	{ key: 'MLMU-244', stateName: 'MYERS LANGLIE MATTIX UNIT #244', api: '30-025-11048' },
	{ key: 'MLMU-24', stateName: 'MYERS LANGLIE MATTIX UNIT #024', api: '30-025-11000' },
	{ key: 'EEU-1', stateName: 'EAST EUMONT UNIT #001F', api: '30-025-05526' },
	{ key: 'RYU-6', stateName: 'RHODES YATES UNIT #006', api: '30-025-12065' },
	{ key: 'WHRB-20', stateName: 'W H RHODES B FEDERAL NCT-1 #020', api: '30-025-12345' },
	{ key: 'WF-8', stateName: 'WILLS FEDERAL #008', api: null },
	{ key: 'MRWF-8', stateName: 'MR WILLS FEDERAL #008', api: null },
	{ key: 'RYCF2-1', stateName: 'RHODES YATES COOP FED COM 2 #001', api: null }
];
const m = wellMatchers(WELLS);

describe('groupOf', () => {
	it.each([
		['Ops/Notices/Pre Enforcement Notification for iABC0000000001.eml', 'violations'],
		['Regulatory/Notice of Violation 2020/well 3.pdf', 'violations'],
		['Ops/Tests/Bradenhead/Failed/RYU 9 form.pdf', 'tests'],
		['Ops/Tests/2026/MLMU 244 BH Pass 2026.pdf', 'tests'],
		['Engineering/Workover History/2020/EEU 15.pdf', 'workovers'],
		['Wells/EEU #42/202001_repair/daily.pdf', 'workovers'],
		['Regulatory/Injection Permits/C-108 RYU 6.pdf', 'permits'],
		['Planning/Permitted Injection Limits/table.xlsx', 'permits'],
		['Admin/Reporting/C115/2020.01 support/summary.xlsx', 'stateReports'],
		['Deliverables/Monthly_C115_Jan_2020.xlsx', 'stateReports'],
		['Ops/Run Tickets/April.pdf', 'fieldRecords'],
		['Ops/Gauge Sheets/May.pdf', 'fieldRecords'],
		['Partners/Signed/Supply Agreement (Executed).pdf', 'contracts'],
		['Reports/Daily Reports/Daily_Report_Jan1.pdf', 'dailyReports'],
		['Ops/NMOCD Well Files/MLMU 98.pdf', 'wellFiles'],
		['Ops/Handbooks/Pumper’s Handbook.pdf', 'guides']
	])('%s → %s', (path, group) => {
		expect(groupOf(path)).toBe(group);
	});

	it('files a violation about a test as a violation (first rule wins)', () => {
		expect(groupOf('Notices/Pre-Enforcement MIT failure RYU 7.pdf')).toBe('violations');
	});

	it('reads MIT only as a capital abbreviation', () => {
		expect(groupOf('Admin/Submittal letter.pdf')).toBeNull();
		expect(groupOf('Admin/Permit summary.pdf')).toBeNull();
		expect(groupOf('Ops/MITs 2025/RYU 7.pdf')).toBe('tests');
	});

	it('leaves unsigned drafts and other files out', () => {
		expect(groupOf('Partners/Supply Agreement (draft).docx')).toBeNull();
		expect(groupOf('Land/KMZ files/Outline.kmz')).toBeNull();
	});
});

describe('wellsInPath', () => {
	it('matches the short and long unit names, with or without #', () => {
		expect(wellsInPath('Ops/MLMU/MLMU #244 BH.pdf', m)).toEqual(['MLMU-244']);
		expect(wellsInPath('Logs/Myers Langlie Mattix Unit 244 GR Log.tif', m)).toEqual(['MLMU-244']);
		expect(wellsInPath('Wells/EEU UNIT/EEU #1/history.pdf', m)).toEqual(['EEU-1']);
		expect(wellsInPath('Ops/RYU 6 Reperf/procedure.pdf', m)).toEqual(['RYU-6']);
	});

	it('does not read one well number inside another', () => {
		expect(wellsInPath('Ops/MLMU 244.pdf', m)).not.toContain('MLMU-24');
		expect(wellsInPath('Ops/MLMU 24.pdf', m)).toEqual(['MLMU-24']);
	});

	it('does not take a year for a well number', () => {
		expect(wellsInPath('Ops/MLMU Notices List 2026.xlsx', m)).toEqual([]);
	});

	it('reads the Rhodes B lease however it is written', () => {
		for (const p of ['W H RHODES B FEDERAL NCT 1 #20/WBD.xlsx', 'W.H. Rhodes B Fed NCT-1 #20 C103.pdf', 'Rhodes B Federal NCT1 20 sundry.pdf']) {
			expect(wellsInPath(p, m)).toEqual(['WHRB-20']);
		}
		expect(wellsInPath('Rhodes B Federal NCT-2 #20.pdf', m)).toEqual([]);
	});

	it('keeps Wills Federal and Mr Wills Federal apart', () => {
		expect(wellsInPath('Wills Federal #8 sundry.pdf', m)).toEqual(['WF-8']);
		expect(wellsInPath('MR WILLS FEDERAL #8 sundry.pdf', m)).toEqual(['MRWF-8']);
	});

	it('keeps Rhodes Yates Unit and the Rhodes Yates coop leases apart', () => {
		expect(wellsInPath('Rhodes Yates Coop Fed Com 2 #1.pdf', m)).toEqual(['RYCF2-1']);
	});

	it('matches API numbers with or without dashes and the 14-digit form', () => {
		expect(wellsInPath('Logs/30025110480000_MLMU/log.tif', m)).toEqual(['MLMU-244']);
		expect(wellsInPath('Logs/3002511048_0000001.tiff', m)).toEqual(['MLMU-244']);
		expect(wellsInPath('Reperf/30-025-12065.txt', m)).toEqual(['RYU-6']);
	});
});

describe('wellsInText', () => {
	it('finds the well a notice is about by its API number', () => {
		const letter = 'INSPECTION DETAIL SECTION\n[30-025-11048] MYERS LANGLIE MATTIX UNIT #244\nOGRID: 000000';
		expect(wellsInText(letter, m)).toEqual(['MLMU-244']);
	});
});

describe('normalizeName', () => {
	it('evens out the ways a lease is written', () => {
		expect(normalizeName('W.H. Rhodes B Federal NCT 1 #20')).toBe('RHODES B FED NCT-1 #20');
		expect(normalizeName('Mary_E_Wills  A Federal')).toBe('MARY E WILLS A FED');
	});
});
