import { sinceText } from '../issues/labels';

/**
 * Whether a contractor is free, on a job, or hasn't answered a job yet, from their assignments
 * (work orders). Shown on Admin → Contractors and on each contractor in the Issues page's Assign
 * panel, so whoever sends a job can see who is already busy. Pure: the server passes the jobs in.
 *
 * A job counts while its issue is still "Contractor sent" and this is the issue's latest
 * assignment: a resolved, archived or brought-back issue frees the contractor, and "Assign again"
 * to someone else moves the job to them. (Work orders are never closed, so their own status
 * can't say this.) Issues assigned together are one trip and count once.
 */

export type AvailabilityStatus = 'available' | 'working' | 'waiting' | 'stopped';

/** Plain words for each status. */
export const AVAILABILITY_LABEL: Record<AvailabilityStatus, string> = {
	available: 'Available',
	working: 'On a job',
	waiting: 'Hasn’t replied',
	stopped: 'Replied STOP'
};

/** One assignment, as stored: a work order and what is known about its issue and replies. */
export type DispatchJob = {
	id: string;
	contractorId: string;
	/** The trip's first work order (holds the text and replies), or null for a job of one issue. */
	tripId: string | null;
	issueId: string;
	issueStatus: string;
	assetName: string;
	assetKey: string;
	property: string | null;
	sentAt: string;
	/** False when it was assigned without a text (they were reached another way). */
	texted: boolean;
	/** The first reply filed to this work order, if any. */
	firstReplyAt: string | null;
};

/** What a contractor's replies look like apart from their jobs. */
export type ContractorReplies = {
	id: string;
	optedOut: boolean;
	/** A reply waiting on "Which well?" (not filed to a job yet): they did answer. */
	unfiledReplyAt: string | null;
};

/** One job (a trip counts once) the contractor is on now. */
export type CurrentJob = {
	key: string;
	assets: { issueId: string; assetName: string; assetKey: string; property: string | null }[];
	sentAt: string;
	texted: boolean;
	replied: boolean;
};

export type Availability = {
	status: AvailabilityStatus;
	/** Current jobs, oldest first. */
	jobs: CurrentJob[];
};

const ACTIVE = 'CONTRACTOR_SENT';

export function availabilities(jobs: DispatchJob[], contractors: ContractorReplies[]): Record<string, Availability> {
	// The latest assignment of each issue is the one that counts.
	const latest = new Map<string, DispatchJob>();
	for (const j of jobs) {
		const seen = latest.get(j.issueId);
		if (!seen || j.sentAt >= seen.sentAt) latest.set(j.issueId, j);
	}
	// Replies are filed to the trip's first work order, which may itself no longer count.
	const tripKey = (j: DispatchJob) => j.tripId ?? j.id;
	const firstReply = new Map<string, string>();
	for (const j of jobs) {
		if (!j.firstReplyAt) continue;
		const k = tripKey(j);
		const had = firstReply.get(k);
		if (!had || j.firstReplyAt < had) firstReply.set(k, j.firstReplyAt);
	}

	const byContractor = new Map<string, Map<string, CurrentJob>>();
	const unfiled = new Map(contractors.map((c) => [c.id, c.unfiledReplyAt]));
	for (const j of latest.values()) {
		if (j.issueStatus !== ACTIVE) continue;
		const trips = byContractor.get(j.contractorId) ?? new Map<string, CurrentJob>();
		byContractor.set(j.contractorId, trips);
		const k = tripKey(j);
		const trip = trips.get(k) ?? { key: k, assets: [], sentAt: j.sentAt, texted: j.texted, replied: false };
		trip.assets.push({ issueId: j.issueId, assetName: j.assetName, assetKey: j.assetKey, property: j.property });
		if (j.sentAt < trip.sentAt) trip.sentAt = j.sentAt;
		trip.texted ||= j.texted;
		trips.set(k, trip);
	}

	const out: Record<string, Availability> = {};
	for (const c of contractors) {
		const current = [...(byContractor.get(c.id)?.values() ?? [])].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
		const waitingReply = unfiled.get(c.id) ?? null;
		for (const t of current) t.replied = Boolean(firstReply.get(t.key)) || (waitingReply !== null && waitingReply >= t.sentAt);
		const status: AvailabilityStatus = c.optedOut
			? 'stopped'
			: current.some((t) => t.texted && !t.replied)
				? 'waiting'
				: current.length
					? 'working'
					: 'available';
		out[c.id] = { status, jobs: current };
	}
	return out;
}

/** "MLMU 273", or "MLMU 273 + 2 more" for a trip. */
export function jobName(job: CurrentJob): string {
	const [first, ...rest] = job.assets;
	return rest.length ? `${first.assetName} + ${rest.length} more` : first.assetName;
}

const ago = (iso: string, now: number) => {
	const t = sinceText(iso, now);
	return t === 'just now' ? t : `${t} ago`;
};

/** The line under the status: which job, and since when. */
export function availabilityDetail(a: Availability, now = Date.now()): string {
	const waiting = a.jobs.filter((t) => t.texted && !t.replied);
	const others = (n: number) => (n ? ` · also on ${n} other ${n === 1 ? 'job' : 'jobs'}` : '');
	if (a.status === 'waiting') {
		const oldest = waiting[0];
		const more = waiting.length > 1 ? ` (and ${waiting.length - 1} more)` : '';
		return `Texted ${ago(oldest.sentAt, now)} about ${jobName(oldest)}${more}${others(a.jobs.length - waiting.length)}`;
	}
	if (a.status === 'working' || (a.status === 'stopped' && a.jobs.length)) {
		const [first, ...rest] = a.jobs;
		return `${jobName(first)} · since ${ago(first.sentAt, now)}${others(rest.length)}`;
	}
	return 'No open jobs';
}
