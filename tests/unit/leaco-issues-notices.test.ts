import { describe, expect, it } from 'vitest';
import { answeredInspections, isResponse, noticeConditions, parseNotices, type FoundNotice } from '../../src/lib/leaco/issues/notices';
import { planReconcile } from '../../src/lib/leaco/issues/reconcile';
import { defaultRules } from '../../src/lib/leaco/issues/rules';

// Invented letters in the two layouts the state uses: the email (one field per line) and the
// well-file PDF page (compact, one line per row).
const EMAIL = `Subject: Pre Enforcement Notification for iABC2600000001
From: State notices

State Of New Mexico
Energy, Minerals and Natural Resources Department
10-Mar-26
LeaCo Operating, LLC Pre Enforcement Notification
1 Example Road

Dear Operator:
The following inspection indicates that the well failed to meet standards.

INSPECTION DETAIL SECTION

[30-025-11111] EXAMPLE UNIT #017

OGRID: 1
D-26-26S-37E 660 FNL 660 FWL

Inspection Date
Type Inspection
Inspector
Inspection No.

3/10/2026
Routine Inspection
[ABC] An Inspector
iABC2600000001

Violation
Title
Corrective Action Due

cABC2600000002
19.15.16.8 Sign on Wells Inaccurate Information
6/8/2026

(INCORRECT OPERATOR NAME )

cABC2600000003
19.15.29 Releases Surface Leaks/Spills
4/1/2026

(STAIN AT WELLHEAD)

In the event that a satisfactory response is not received to this letter of direction by the "Corrective Action Due By:" date shown above, further enforcement will occur.`;

const WELL_FILE = (operator: string) => `Pre Enforcement Notification
State Of New Mexico
16Oct24
${operator}
1 Other Road
Dear Operator:
The following inspection indicates that the well failed to meet standards.
INSPECTION DETAIL SECTION
[3002522222] OTHER UNIT #020 OGRID: 2 O2223S36E 672 FSL 1797 FEL
Inspection Date Type Inspection Inspector Inspection No.
10/15/2024 Routine Inspection [XY] Someone iXY2400000009
Violation Title Corrective Action Due
cXY2400000010 19.15.29 Releases Surface Leaks/Spills 1/13/2025
(SPILL NORTH OF WELL)
In the event that a satisfactory response is not received, further enforcement will occur.`;

describe('parseNotices', () => {
	it('reads the email layout: well, inspection and each violation with due date and remark', () => {
		const [n, ...rest] = parseNotices(EMAIL);
		expect(rest).toEqual([]);
		expect(n).toEqual({
			inspection: 'iABC2600000001',
			inspected: '2026-03-10',
			api: '30-025-11111',
			wellName: 'EXAMPLE UNIT #017',
			violations: [
				{ number: 'cABC2600000002', title: '19.15.16.8 Sign on Wells Inaccurate Information', due: '2026-06-08', remark: 'INCORRECT OPERATOR NAME' },
				{ number: 'cABC2600000003', title: '19.15.29 Releases Surface Leaks/Spills', due: '2026-04-01', remark: 'STAIN AT WELLHEAD' }
			]
		});
	});

	it('reads the compact well-file layout when the letter is to LeaCo', () => {
		const [n] = parseNotices(WELL_FILE('LeaCo Operating, LLC'));
		expect(n.api).toBe('30-025-22222');
		expect(n.wellName).toBe('OTHER UNIT #020');
		expect(n.inspection).toBe('iXY2400000009');
		expect(n.inspected).toBe('2024-10-15');
		expect(n.violations).toEqual([{ number: 'cXY2400000010', title: '19.15.29 Releases Surface Leaks/Spills', due: '2025-01-13', remark: 'SPILL NORTH OF WELL' }]);
	});

	it('skips letters to another operator (a well file from before LeaCo)', () => {
		expect(parseNotices(WELL_FILE('Some Earlier Operator, LLC'))).toEqual([]);
	});

	it('reads only the LeaCo letter when a page holds two', () => {
		const both = `${WELL_FILE('Some Earlier Operator, LLC')}\n${EMAIL}`;
		expect(parseNotices(both).map((n) => n.inspection)).toEqual(['iABC2600000001']);
	});

	it('ignores text that is not a notice', () => {
		expect(parseNotices('Pre-Enforcement # list: iABC2600000001 MLMU 1')).toEqual([]);
	});
});

describe('responses', () => {
	it('counts response decks and reply emails from outside the state, not trackers or the state’s own mail', () => {
		expect(isResponse({ name: '2026 Pre-Enforcement Responses.pdf', kind: 'PDF' })).toBe(true);
		expect(isResponse({ name: 'RE Pre Enforcement Notification.eml', kind: 'MSG', subject: 'RE: Pre Enforcement Notification for iABC2600000001', from: 'LeaCo operations' })).toBe(true);
		expect(isResponse({ name: 'x.eml', kind: 'MSG', subject: 'RE: Pre Enforcement Notification', from: 'notices.example.nm.gov' })).toBe(false);
		expect(isResponse({ name: 'FW Pre Enforcement Notification.eml', kind: 'MSG', subject: 'FW: Pre Enforcement Notification', from: 'LeaCo operations' })).toBe(false);
		expect(isResponse({ name: 'Pre-Enforcements List 2026.xlsx', kind: 'SPREADSHEET' })).toBe(false);
	});

	it('collects the inspection numbers a response names', () => {
		const answered = answeredInspections([
			{ name: 'Pre-Enforcement Responses.pdf', kind: 'PDF', text: '[Page 3]\nPEN# iABC2600000001, API 11111' },
			{ name: 'Pre-Enforcements List.xlsx', kind: 'SPREADSHEET', text: 'iXY2400000009 | OTHER 20' }
		]);
		expect([...answered]).toEqual(['iABC2600000001']);
	});
});

describe('noticeConditions', () => {
	const now = Date.parse('2026-05-01T12:00:00Z');
	const [notice] = parseNotices(EMAIL);
	const found: FoundNotice[] = [
		{ notice, file: 'Pre Enforcement Notification for iABC2600000001.eml', well: { key: 'EX-17', name: 'Example Unit 17', property: 'Example' } },
		// The same notice stored again in another folder.
		{ notice, file: 'copy.eml', well: { key: 'EX-17', name: 'Example Unit 17', property: 'Example' } }
	];

	it('opens one issue per well, soonest due first, saying which are overdue', () => {
		const [c, ...rest] = noticeConditions(found, new Set(), now);
		expect(rest).toEqual([]);
		expect(c).toMatchObject({ assetKey: 'EX-17', kind: 'VIOLATION', assetName: 'Example Unit 17', property: 'Example', source: 'State notice: Pre Enforcement Notification for iABC2600000001.eml' });
		expect(c.detail).toBe(
			'19.15.29 Releases Surface Leaks/Spills (stain at wellhead), was due Apr 1, 2026, overdue, notice iABC2600000001; ' +
				'19.15.16.8 Sign on Wells Inaccurate Information (incorrect operator name), due Jun 8, 2026, notice iABC2600000001'
		);
	});

	it('opens nothing once a response names the notice', () => {
		expect(noticeConditions(found, new Set(['iABC2600000001']), now)).toEqual([]);
	});

	it('keys a well the dashboard doesn’t know by its API number', () => {
		const [c] = noticeConditions([{ notice, file: 'n.eml', well: null }], new Set(), now);
		expect(c.assetKey).toBe('NOTICE:30-025-11111');
		expect(c.assetName).toBe('EXAMPLE UNIT #017');
	});

	it('resolves the stored issue when the response arrives', () => {
		const rules = defaultRules();
		const stored = [{ id: 'i1', assetKey: 'EX-17', kind: 'VIOLATION' as const, status: 'OPEN' as const, firstSeenAt: new Date(now - 86_400_000), returnOn: null }];
		const open = planReconcile(stored, { conditions: noticeConditions(found, new Set(), now), observed: ['VIOLATION'] }, rules, now);
		expect(open.update.map((u) => u.id)).toEqual(['i1']);
		const answered = planReconcile(stored, { conditions: noticeConditions(found, new Set(['iABC2600000001']), now), observed: ['VIOLATION'] }, rules, now);
		expect(answered.resolve).toEqual(['i1']);
		// Documents not read this run: left alone.
		const unread = planReconcile(stored, { conditions: [], observed: [] }, rules, now);
		expect(unread.resolve).toEqual([]);
	});

	it('keeps the notice on a dormant well: the dormant rule never closes a state notice', () => {
		const rules = defaultRules();
		const stored = [{ id: 'i1', assetKey: 'EX-17', kind: 'VIOLATION' as const, status: 'OPEN' as const, firstSeenAt: new Date(now - 86_400_000), returnOn: null }];
		const dormant = [{ assetKey: 'EX-17', days: 30 }];
		// Notices not read this run: neither retired as off on purpose nor resolved.
		const unread = planReconcile(stored, { conditions: [], observed: [], dormant }, rules, now);
		expect(unread.retire).toEqual([]);
		expect(unread.resolve).toEqual([]);
		// Still unanswered: kept open.
		const open = planReconcile(stored, { conditions: noticeConditions(found, new Set(), now), observed: ['VIOLATION'], dormant }, rules, now);
		expect(open.update.map((u) => u.id)).toEqual(['i1']);
		// Answered: resolved as answered, not retired.
		const answered = planReconcile(stored, { conditions: [], observed: ['VIOLATION'], dormant }, rules, now);
		expect(answered.resolve).toEqual(['i1']);
		expect(answered.retire).toEqual([]);
	});
});
