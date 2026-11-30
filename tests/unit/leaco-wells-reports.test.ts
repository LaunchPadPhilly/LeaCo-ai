import { describe, expect, it } from 'vitest';
import type { DailyReport } from '../../src/lib/leaco/dailyReport';
import { reportDays } from '../../src/lib/leaco/reportsCalendar';
import { dailyStatus, lastDays } from '../../src/lib/leaco/wells/history';

describe('well status by day, from recorded changes', () => {
	const days = ['2026-11-20', '2026-11-21', '2026-11-22'];
	it('days before the first recording are not recorded (null), never guessed', () => {
		expect(dailyStatus([{ status: 'Running', observedAt: '2026-11-21T10:00:00Z' }], days)).toEqual([null, 'Running', 'Running']);
	});
	it('a status carries into later days until it changes', () => {
		const s = dailyStatus(
			[
				{ status: 'Running', observedAt: '2026-11-19T10:00:00Z' },
				{ status: 'Shutdown', observedAt: '2026-11-21T18:20:00Z' }
			],
			days
		);
		expect(s).toEqual(['Running', 'Shutdown', 'Shutdown']);
	});
	it('a day shows the worst status seen that day', () => {
		const s = dailyStatus(
			[
				{ status: 'Running', observedAt: '2026-11-20T01:00:00Z' },
				{ status: 'Idle', observedAt: '2026-11-20T05:00:00Z' },
				{ status: 'Running', observedAt: '2026-11-20T09:00:00Z' }
			],
			['2026-11-20', '2026-11-21']
		);
		expect(s).toEqual(['Idle', 'Running']);
	});
	it('lastDays ends today, oldest first', () => {
		expect(lastDays(3, Date.parse('2026-11-25T15:00:00Z'))).toEqual(['2026-11-23', '2026-11-24', '2026-11-25']);
	});
});

const report = (date: string, over: Partial<DailyReport> = {}): DailyReport => ({
	date,
	water: 100,
	oil: 5,
	inj_taking: [2, 3],
	wells_running: [10, 12],
	leases: { A: { water: 100, oil: 5 } },
	injectors: { I1: { name: 'I1', vol: 60 }, I2: { name: 'I2', vol: 40 } },
	other_injectors: null,
	...over
});

describe('daily reports calendar', () => {
	const NOW = Date.parse('2026-11-25T15:00:00Z'); // 09:00 Central, Nov 25: Nov 24's report is due

	it('marks missing days between reports and the expected report as due', () => {
		const days = reportDays([report('2026-11-21'), report('2026-11-23')], NOW);
		expect(days.map((d) => [d.date, d.state])).toEqual([
			['2026-11-21', 'ok'],
			['2026-11-22', 'missing'],
			['2026-11-23', 'ok'],
			['2026-11-24', 'due']
		]);
	});
	it('rows that miss the total by more than 3 bbl don’t add up; within 3 is rounding', () => {
		const [bad] = reportDays([report('2026-11-24', { water: 112 })], NOW);
		expect(bad.state).toBe('mismatch');
		expect(Math.abs(bad.worstCheck!.gap)).toBe(12);
		const [round] = reportDays([report('2026-11-24', { water: 102 })], NOW);
		expect(round.state).toBe('rounding');
	});
	it('reports the header count against the per-injector rows', () => {
		const [d] = reportDays([report('2026-11-24', { inj_taking: [3, 3] })], NOW);
		expect(d.headerRowGap).toBe(1);
	});
	it('nothing on hand: an empty calendar, not a month of “missing”', () => {
		expect(reportDays([], NOW)).toEqual([]);
	});
});
