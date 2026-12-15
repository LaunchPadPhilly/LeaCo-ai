import { describe, expect, it } from 'vitest';
import { jobKeys, jobsFromOrders, outcomeOf, threadLabels, type HistoryOrder } from '../../src/lib/leaco/dispatch/history';

const at = (min: number) => new Date(Date.UTC(2026, 11, 10, 8) + min * 60_000).toISOString();
let n = 0;
const order = (o: Partial<Omit<HistoryOrder, 'issue'>> & { issue?: Partial<HistoryOrder['issue']> } = {}): HistoryOrder => {
	n++;
	return {
		id: `wo${n}`,
		tripId: null,
		sentAt: at(n),
		neededOn: '2026-12-10',
		texted: true,
		assignedAgain: false,
		firstReplyAt: null,
		...o,
		issue: { id: `iss${n}`, assetName: `Well ${n}`, assetKey: `W-${n}`, kind: 'SHUTDOWN', status: 'CONTRACTOR_SENT', resolvedAt: null, ...o.issue }
	};
};

describe('contractor history', () => {
	it('says how each issue ended', () => {
		expect(outcomeOf(order())).toBe('in_progress');
		expect(outcomeOf(order({ issue: { status: 'RESOLVED' } }))).toBe('resolved');
		expect(outcomeOf(order({ issue: { status: 'ARCHIVED' } }))).toBe('archived');
		expect(outcomeOf(order({ issue: { status: 'OPEN' } }))).toBe('reopened');
		// Assigned again wins, whatever happened to the issue afterwards.
		expect(outcomeOf(order({ assignedAgain: true, issue: { status: 'RESOLVED' } }))).toBe('assigned_again');
	});

	it('groups a trip into one job, newest job first, with its earliest reply', () => {
		const solo = order({ sentAt: at(0) });
		const head = order({ sentAt: at(100), firstReplyAt: at(130), issue: { assetName: 'EEU 29' } });
		head.tripId = head.id;
		const mate = order({ sentAt: at(100), tripId: head.id, issue: { assetName: 'EEU 30', status: 'RESOLVED' } });
		const jobs = jobsFromOrders([solo, mate, head]);
		expect(jobs.map((j) => j.key)).toEqual([head.id, solo.id]);
		expect(jobs[0].issues.map((i) => [i.assetName, i.outcome])).toEqual([
			['EEU 30', 'resolved'],
			['EEU 29', 'in_progress']
		]);
		expect(jobs[0].firstReplyAt).toBe(at(130));
	});

	it('labels each thread by its well, or the trip', () => {
		const head = order({ issue: { assetName: 'EEU 29' } });
		head.tripId = head.id;
		const mate = order({ tripId: head.id, issue: { assetName: 'EEU 30' } });
		const solo = order({ issue: { assetName: 'MLMU 273' } });
		const labels = threadLabels([head, mate, solo]);
		expect(labels.get(head.id)).toBe('EEU 29 + 1 more');
		expect(labels.get(mate.id)).toBe('EEU 30');
		expect(labels.get(solo.id)).toBe('MLMU 273');
	});

	it('puts every work order of a trip in the trip’s thread', () => {
		const head = order();
		head.tripId = head.id;
		const mate = order({ tripId: head.id });
		const solo = order();
		const keys = jobKeys([head, mate, solo]);
		expect([keys.get(head.id), keys.get(mate.id), keys.get(solo.id)]).toEqual([head.id, head.id, solo.id]);
	});
});
