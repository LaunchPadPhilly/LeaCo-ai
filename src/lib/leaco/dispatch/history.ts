/**
 * A contractor's past and current jobs, for their page (/contractors/[id]): work orders grouped
 * into jobs (issues assigned together are one trip), how each issue ended, which job each text
 * belongs to and which well it was about. Pure: the server passes the rows in.
 */

export type IssueOutcome = 'in_progress' | 'resolved' | 'assigned_again' | 'archived' | 'reopened';

export const OUTCOME_LABEL: Record<IssueOutcome, string> = {
	in_progress: 'In progress',
	resolved: 'Resolved',
	assigned_again: 'Assigned again',
	archived: 'Issue archived',
	reopened: 'Back on the open list'
};

/** One work order as stored, with its issue. */
export type HistoryOrder = {
	id: string;
	tripId: string | null;
	sentAt: string;
	/** The day it was needed, YYYY-MM-DD. */
	neededOn: string | null;
	texted: boolean;
	/** The issue was assigned again after this (to anyone), so this job no longer holds it. */
	assignedAgain: boolean;
	/** The first reply filed to this work order (replies go to a trip's first one). */
	firstReplyAt: string | null;
	issue: { id: string; assetName: string; assetKey: string; kind: string; status: string; resolvedAt: string | null };
};

export type JobIssue = HistoryOrder['issue'] & { outcome: IssueOutcome };

export type PastJob = {
	/** The trip's first work order, or the work order itself. */
	key: string;
	sentAt: string;
	/** The day it was needed, YYYY-MM-DD. */
	neededOn: string | null;
	texted: boolean;
	firstReplyAt: string | null;
	issues: JobIssue[];
};

export function outcomeOf(o: HistoryOrder): IssueOutcome {
	if (o.assignedAgain) return 'assigned_again';
	switch (o.issue.status) {
		case 'RESOLVED':
			return 'resolved';
		case 'ARCHIVED':
			return 'archived';
		case 'OPEN':
			return 'reopened';
		default:
			return 'in_progress';
	}
}

const keyOf = (o: HistoryOrder) => o.tripId ?? o.id;

/** Jobs, newest first; a trip's issues in the order they were added. */
export function jobsFromOrders(orders: HistoryOrder[]): PastJob[] {
	const jobs = new Map<string, PastJob>();
	for (const o of [...orders].sort((a, b) => a.sentAt.localeCompare(b.sentAt))) {
		const k = keyOf(o);
		const job = jobs.get(k) ?? { key: k, sentAt: o.sentAt, neededOn: o.neededOn, texted: o.texted, firstReplyAt: null, issues: [] };
		job.issues.push({ ...o.issue, outcome: outcomeOf(o) });
		if (o.firstReplyAt && (!job.firstReplyAt || o.firstReplyAt < job.firstReplyAt)) job.firstReplyAt = o.firstReplyAt;
		jobs.set(k, job);
	}
	return [...jobs.values()].sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

/** The job each work order belongs to (its trip's first work order, or itself), so its texts go in that job's thread. */
export function jobKeys(orders: HistoryOrder[]): Map<string, string> {
	return new Map(orders.map((o) => [o.id, keyOf(o)]));
}

/** What each work order's texts are about: the well, or "MLMU 273 + 2 more" for a trip. */
export function threadLabels(orders: HistoryOrder[]): Map<string, string> {
	const members = new Map<string, string[]>();
	for (const o of [...orders].sort((a, b) => a.sentAt.localeCompare(b.sentAt))) {
		const k = keyOf(o);
		members.set(k, [...(members.get(k) ?? []), o.issue.assetName]);
	}
	const labels = new Map<string, string>();
	for (const o of orders) {
		const names = members.get(keyOf(o)) ?? [o.issue.assetName];
		labels.set(o.id, o.id === keyOf(o) && names.length > 1 ? `${names[0]} + ${names.length - 1} more` : o.issue.assetName);
	}
	return labels;
}
