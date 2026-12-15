import { describe, expect, it } from 'vitest';
import { medianReplyMinutes, replyText } from '../../src/lib/leaco/dispatch/assign';
import { buildFacts } from '../../src/lib/leaco/dispatch/facts';
import { addDays, composeText, dayLabel, fixedLines, isDay, leaseToday, MAX_DESCRIPTION, needLine, needText, NO_LOCATION_LINE, REPLY_LINE, STOP_LINE, tripTemplate } from '../../src/lib/leaco/dispatch/message';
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

describe('assign: the text', () => {
	const today = '2026-12-15';
	it('adds when it is needed before the location, reply and STOP lines', () => {
		expect(fixedLines(null, today, today)).toEqual([needLine(today, today), NO_LOCATION_LINE, REPLY_LINE, STOP_LINE]);
		expect(fixedLines(null)).toEqual([NO_LOCATION_LINE, REPLY_LINE, STOP_LINE]);
		expect(composeText('EEU 14 is down.', null, '2026-12-19', today).split('\n')[1]).toBe('Needed: Sat, Dec 19');
		expect(composeText('EEU 14 is down.', null, '2026-12-16', today)).toContain('Needed: tomorrow (Wed, Dec 16)');
		expect(needLine(today, today)).toBe('Needed: today (Tue, Dec 15)');
		expect(needLine('2027-01-04', today)).toBe('Needed: Mon, Jan 4, 2027');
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

describe('assign: when it is needed', () => {
	it('counts today at the leases, in New Mexico', () => {
		// 03:00 UTC on Dec 16 is still the evening of Dec 15 in New Mexico.
		expect(leaseToday(new Date('2026-12-16T03:00:00Z'))).toBe('2026-12-15');
		expect(leaseToday(new Date('2026-12-16T08:00:00Z'))).toBe('2026-12-16');
	});
	it('steps days across months and years, and rejects days that do not exist', () => {
		expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
		expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
		expect(isDay('2026-02-28')).toBe(true);
		expect(isDay('2026-02-30')).toBe(false);
		expect(isDay('12/15/2026')).toBe(false);
	});
	it('says today, tomorrow or the day', () => {
		expect(needText('2026-12-15', '2026-12-15')).toBe('today');
		expect(needText('2026-12-16', '2026-12-15')).toBe('tomorrow');
		expect(needText('2026-12-19', '2026-12-15')).toBe('Sat, Dec 19');
		expect(dayLabel('2026-12-19')).toBe('Sat, Dec 19');
	});
});
