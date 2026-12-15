import { describe, expect, it } from 'vitest';
import { availabilities, availabilityDetail, type ContractorReplies, type DispatchJob } from '../../src/lib/leaco/dispatch/availability';

const at = (min: number) => new Date(Date.UTC(2026, 11, 14, 8) + min * 60_000).toISOString();
const NOW = Date.parse(at(180));

let n = 0;
const job = (o: Partial<DispatchJob> & { contractorId: string }): DispatchJob => ({
	id: `wo${++n}`,
	tripId: null,
	issueId: `iss${n}`,
	issueStatus: 'CONTRACTOR_SENT',
	assetName: `Well ${n}`,
	assetKey: `W-${n}`,
	property: 'Myers Langlie Mattix',
	sentAt: at(0),
	texted: true,
	firstReplyAt: null,
	...o
});
const who = (id: string, o: Partial<ContractorReplies> = {}): ContractorReplies => ({ id, optedOut: false, unfiledReplyAt: null, ...o });

describe('contractor availability', () => {
	it('is available with no jobs, or only finished ones', () => {
		const r = availabilities(
			[job({ contractorId: 'a', issueStatus: 'RESOLVED' }), job({ contractorId: 'a', issueStatus: 'ARCHIVED' }), job({ contractorId: 'a', issueStatus: 'OPEN' })],
			[who('a'), who('b')]
		);
		expect(r.a.status).toBe('available');
		expect(r.b.status).toBe('available');
		expect(availabilityDetail(r.a, NOW)).toBe('No open jobs');
	});

	it('hasn’t replied while a texted job has no answer; on a job once they answer', () => {
		const waiting = availabilities([job({ contractorId: 'a', assetName: 'MLMU 273', sentAt: at(0) })], [who('a')]);
		expect(waiting.a.status).toBe('waiting');
		expect(availabilityDetail(waiting.a, NOW)).toBe('Texted 3 hours ago about MLMU 273');

		const answered = availabilities([job({ contractorId: 'a', assetName: 'MLMU 273', firstReplyAt: at(20) })], [who('a')]);
		expect(answered.a.status).toBe('working');
		expect(availabilityDetail(answered.a, NOW)).toBe('MLMU 273 · since 3 hours ago');
	});

	it('counts a job assigned without a text as on a job (they were reached another way)', () => {
		expect(availabilities([job({ contractorId: 'a', texted: false })], [who('a')]).a.status).toBe('working');
	});

	it('counts a reply waiting on "Which well?" as an answer to jobs sent before it', () => {
		const jobs = [job({ contractorId: 'a', sentAt: at(0) }), job({ contractorId: 'a', sentAt: at(100) })];
		const r = availabilities(jobs, [who('a', { unfiledReplyAt: at(60) })]);
		expect(r.a.jobs.map((t) => t.replied)).toEqual([true, false]);
		expect(r.a.status).toBe('waiting');
		expect(availabilityDetail(r.a, NOW)).toBe(`Texted 1 hour ago about ${jobs[1].assetName} · also on 1 other job`);
	});

	it('counts a trip once, with its reply filed to the first job', () => {
		const head = job({ contractorId: 'a', assetName: 'EEU 29', firstReplyAt: at(5) });
		const mates = [job({ contractorId: 'a', tripId: head.id }), job({ contractorId: 'a', tripId: head.id })];
		head.tripId = head.id;
		const r = availabilities([head, ...mates], [who('a')]);
		expect(r.a.jobs).toHaveLength(1);
		expect(r.a.status).toBe('working');
		expect(availabilityDetail(r.a, NOW)).toBe('EEU 29 + 2 more · since 3 hours ago');
	});

	it('keeps the reply when the trip’s first issue is finished but the others aren’t', () => {
		const head = job({ contractorId: 'a', issueStatus: 'RESOLVED', firstReplyAt: at(5) });
		head.tripId = head.id;
		const mate = job({ contractorId: 'a', tripId: head.id, assetName: 'EEU 30' });
		const r = availabilities([head, mate], [who('a')]);
		expect(r.a.status).toBe('working');
		expect(r.a.jobs[0].assets.map((x) => x.assetName)).toEqual(['EEU 30']);
	});

	it('moves an issue assigned again to the newer contractor', () => {
		const first = job({ contractorId: 'a', issueId: 'same', sentAt: at(0), firstReplyAt: at(10) });
		const again = job({ contractorId: 'b', issueId: 'same', sentAt: at(60) });
		const r = availabilities([first, again], [who('a'), who('b')]);
		expect(r.a.status).toBe('available');
		expect(r.b.status).toBe('waiting');
	});

	it('says STOP above everything, and still lists their jobs', () => {
		const r = availabilities([job({ contractorId: 'a', firstReplyAt: at(5), assetName: 'MLMU 1' })], [who('a', { optedOut: true })]);
		expect(r.a.status).toBe('stopped');
		expect(availabilityDetail(r.a, NOW)).toBe('MLMU 1 · since 3 hours ago');
	});
});
