/**
 * Pure helpers for assigning contractors on the Issues page (the Assign panel): how quickly a
 * contractor usually answers, and which other open issues could go on the same trip.
 */

/** Most issues one trip (one text) can hold. */
export const MAX_TRIP = 5;

/** One past job: when it was texted and when the contractor first replied (null: no reply). */
export type ReplyTiming = { sentAt: string; firstReplyAt: string | null };

/** The median minutes from a text to the contractor's first reply, over jobs they answered. */
export function medianReplyMinutes(jobs: ReplyTiming[]): number | null {
	const mins = jobs
		.filter((j) => j.firstReplyAt)
		.map((j) => (Date.parse(j.firstReplyAt!) - Date.parse(j.sentAt)) / 60_000)
		.filter((m) => Number.isFinite(m) && m >= 0)
		.sort((a, b) => a - b);
	if (!mins.length) return null;
	const mid = Math.floor(mins.length / 2);
	return Math.round(mins.length % 2 ? mins[mid] : (mins[mid - 1] + mins[mid]) / 2);
}

/** "usually replies in 25 min", "in about 3 hours", "in about 2 days"; null without replies. */
export function replyText(minutes: number | null): string | null {
	if (minutes === null) return null;
	if (minutes < 60) return `usually replies in ${Math.max(1, minutes)} min`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `usually replies in about ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
	return `usually replies in about ${Math.round(hours / 24)} days`;
}

type TripIssue = { id: string; status: string; lease: string | null; property: string | null };

/**
 * Other open issues worth adding to this job: open (not yet with a contractor), on the same
 * lease, or the same property when the lease isn't known. In the order given, at most
 * MAX_TRIP - 1.
 */
export function tripMates<T extends TripIssue>(issue: TripIssue, all: T[]): T[] {
	const same = (o: TripIssue) => (issue.lease ? o.lease === issue.lease : issue.property !== null && o.lease === null && o.property === issue.property);
	return all.filter((o) => o.id !== issue.id && o.status === 'OPEN' && same(o)).slice(0, MAX_TRIP - 1);
}
