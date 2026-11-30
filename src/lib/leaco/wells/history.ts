/**
 * A well's day-by-day status from the recorded status changes (LeacoStatusEvent). Each day
 * shows the worst status seen that day; a day before the first recording is null ("not
 * recorded"), never guessed. Days are UTC calendar days. Pure: no server imports.
 */
export type RecordedStatus = 'Running' | 'Shutdown' | 'Idle' | 'None';
export type StatusEvent = { status: RecordedStatus; observedAt: Date | string };

const RANK: Record<RecordedStatus, number> = { Shutdown: 3, Idle: 2, None: 1, Running: 0 };

/** The last `n` UTC days ending today, oldest first, as YYYY-MM-DD. */
export function lastDays(n: number, now: number): string[] {
	const end = new Date(now);
	return Array.from({ length: n }, (_, i) => new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - (n - 1 - i))).toISOString().slice(0, 10));
}

export function dailyStatus(events: StatusEvent[], days: string[]): (RecordedStatus | null)[] {
	const sorted = events.map((e) => ({ status: e.status, t: new Date(e.observedAt).getTime() })).sort((a, b) => a.t - b.t);
	return days.map((day) => {
		const start = Date.parse(`${day}T00:00:00Z`);
		const end = start + 86_400_000;
		let inEffect: RecordedStatus | null = null;
		const seen: RecordedStatus[] = [];
		for (const e of sorted) {
			if (e.t < start) inEffect = e.status;
			else if (e.t < end) seen.push(e.status);
		}
		const all = inEffect ? [inEffect, ...seen] : seen;
		if (!all.length) return null;
		return all.reduce((worst, s) => (RANK[s] > RANK[worst] ? s : worst));
	});
}
