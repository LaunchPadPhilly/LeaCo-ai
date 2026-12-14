import { describe, expect, it } from 'vitest';
import { MAX_TRIP, medianReplyMinutes, replyText, tripMates } from '../../src/lib/leaco/dispatch/assign';
import { buildFacts } from '../../src/lib/leaco/dispatch/facts';
import { composeText, fixedLines, MAX_DESCRIPTION, needLine, NO_LOCATION_LINE, REPLY_LINE, STOP_LINE, tripTemplate } from '../../src/lib/leaco/dispatch/message';
import { defaultRules } from '../../src/lib/leaco/issues/rules';

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 8) + min * 60_000).toISOString();

describe('assign: reply times', () => {
	it('takes the median over answered jobs only', () => {
		expect(medianReplyMinutes([])).toBeNull();
		expect(medianReplyMinutes([{ sentAt: at(0), firstReplyAt: null }])).toBeNull();
		expect(medianReplyMinutes([{ sentAt: at(0), firstReplyAt: at(25) }])).toBe(25);
		expect(
			medianReplyMinutes([
				{ sentAt: at(0), firstReplyAt: at(10) },
				{ sentAt: at(0), firstReplyAt: at(40) },
				{ sentAt: at(0), firstReplyAt: null }
			])
		).toBe(25);
		expect(
			medianReplyMinutes([
				{ sentAt: at(0), firstReplyAt: at(10) },
				{ sentAt: at(0), firstReplyAt: at(30) },
				{ sentAt: at(0), firstReplyAt: at(500) }
			])
		).toBe(30);
	});

	it('says it in plain words', () => {
		expect(replyText(null)).toBeNull();
		expect(replyText(0)).toBe('usually replies in 1 min');
		expect(replyText(25)).toBe('usually replies in 25 min');
		expect(replyText(60)).toBe('usually replies in about 1 hour');
		expect(replyText(190)).toBe('usually replies in about 3 hours');
		expect(replyText(60 * 50)).toBe('usually replies in about 2 days');
	});
});

describe('assign: other issues for the same trip', () => {
	const issue = (id: string, lease: string | null, status = 'OPEN', property: string | null = 'Myers Langlie Mattix Unit') => ({ id, lease, status, property });
	it('offers open issues on the same lease, never itself or ones already sent', () => {
		const me = issue('a', 'MLMU');
		const all = [me, issue('b', 'MLMU'), issue('c', 'MLMU', 'CONTRACTOR_SENT'), issue('d', 'EEU'), issue('e', null)];
		expect(tripMates(me, all).map((i) => i.id)).toEqual(['b']);
	});
	it('without a lease, matches the same property among issues without one', () => {
		const me = issue('a', null);
		expect(tripMates(me, [me, issue('b', null), issue('c', 'MLMU'), issue('d', null, 'OPEN', 'East Eumont Unit')]).map((i) => i.id)).toEqual(['b']);
	});
	it('holds at most one trip', () => {
		const me = issue('a', 'MLMU');
		const all = [me, ...Array.from({ length: 9 }, (_, n) => issue(`x${n}`, 'MLMU'))];
		expect(tripMates(me, all)).toHaveLength(MAX_TRIP - 1);
	});
});

describe('assign: the text', () => {
	it('adds when it is needed before the location, reply and STOP lines', () => {
		expect(fixedLines(null, 'TODAY')).toEqual([needLine('TODAY'), NO_LOCATION_LINE, REPLY_LINE, STOP_LINE]);
		expect(fixedLines(null)).toEqual([NO_LOCATION_LINE, REPLY_LINE, STOP_LINE]);
		expect(composeText('EEU 14 is down.', null, 'THIS_WEEK').split('\n')[1]).toBe('Needed: this week');
		expect(composeText('EEU 14 is down.', null, 'TOMORROW')).toContain('Needed: tomorrow');
	});

	const facts = (name: string) =>
		buildFacts({
			issue: { kind: 'NO_VOLUME', assetName: name, property: 'Myers Langlie Mattix Unit', detail: 'Took no water on Nov 29.', source: 'Amplified', firstSeenAt: '2026-11-29T06:00:00.000Z' },
			lease: 'Myers Langlie Mattix Unit',
			asset: null,
			live: null,
			rules: defaultRules()
		});

	it('words a trip of several issues as one message within the limit', () => {
		const one = tripTemplate([facts('MLM-204-INJ')]);
		expect(one).toContain('MLM-204-INJ');
		const two = tripTemplate([facts('MLM-204-INJ'), facts('MLM-118-INJ')]);
		expect(two).toContain('MLM-204-INJ');
		expect(two).toContain('Also MLM-118-INJ');
		const many = tripTemplate(Array.from({ length: 5 }, (_, n) => facts(`MLM-${100 + n}-INJ`)));
		expect(many.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
		expect(many).toMatch(/And \d more on this trip\.$/);
	});
});
