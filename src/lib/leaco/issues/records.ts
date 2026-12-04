import { shortDay } from '../ops/period';
import type { Condition } from './conditions';

/**
 * Record days: the most water an injector, a property or the whole company has injected in one
 * day. Amplified keeps up to three years of daily volumes; the best day is stored once
 * (LeacoRecord, seeded from that history) and then only compared with each newly closed day.
 * Pure: the server (src/lib/server/leaco/records.ts) reads and writes the rows.
 */
export type RecordScope = 'injector' | 'property' | 'company';

/** One series of daily barrels: an injector, a property (sum of its leases) or the company. */
export type RecordSeries = {
	scope: RecordScope;
	/** Asset key, area key, or "ALL". */
	key: string;
	name: string;
	property: string | null;
	days: { day: string; value: number | null }[];
};

export type StoredRecord = { scope: RecordScope; key: string; bbl: number; day: string; prevBbl: number | null; prevDay: string | null };

export const recordId = (r: { scope: RecordScope; key: string }) => `${r.scope}|${r.key}`;

/** Below this a "record" is a meter's noise, not news. */
export const RECORD_MIN_BBL = 100;

/** The best day in a series (ties keep the earlier day), or null. */
export function bestDay(days: { day: string; value: number | null }[]): { day: string; bbl: number } | null {
	let best: { day: string; bbl: number } | null = null;
	for (const d of days) if (d.value !== null && (!best || d.value > best.bbl)) best = { day: d.day, bbl: d.value };
	return best;
}

/**
 * Compare `yesterday` with each stored best. Returns the rows to write and the record-day
 * conditions. A series with no stored row yet is skipped (it must be seeded from history first).
 * The condition holds for the whole of the day after the record, then clears by itself.
 */
export function recordUpdates(series: RecordSeries[], stored: Map<string, StoredRecord>, yesterday: string): { updates: StoredRecord[]; hits: Condition[] } {
	const updates: StoredRecord[] = [];
	const hits: Condition[] = [];
	for (const s of series) {
		const prev = stored.get(recordId(s));
		if (!prev) continue;
		const value = s.days.find((d) => d.day === yesterday)?.value ?? null;
		if (value === null || value < RECORD_MIN_BBL) continue;
		let rec = prev;
		if (prev.day < yesterday && value > prev.bbl) {
			rec = { ...prev, bbl: value, day: yesterday, prevBbl: prev.bbl, prevDay: prev.day };
			updates.push(rec);
		} else if (prev.day === yesterday && value > prev.bbl) {
			// Yesterday's figure grew after an earlier sync (late readings): keep the previous best.
			rec = { ...prev, bbl: value };
			updates.push(rec);
		}
		// Beating a best under RECORD_MIN_BBL (a new injector, or one with no history) isn't news.
		if (rec.day !== yesterday || (rec.prevBbl ?? 0) < RECORD_MIN_BBL) continue;
		const before = rec.prevBbl !== null && rec.prevDay ? `; the previous best was ${fmt(rec.prevBbl)} bbl on ${longDay(rec.prevDay)}` : '';
		const who = s.scope === 'company' ? 'the company' : s.scope === 'property' ? `the ${s.name} property` : 'this injector';
		hits.push({
			assetKey: s.scope === 'injector' ? s.key : s.scope === 'company' ? 'ALL' : `ALL-${s.key}`,
			kind: 'RECORD_DAY',
			assetName: s.scope === 'company' ? 'All injectors' : s.name,
			property: s.property,
			detail: `record day: ${fmt(rec.bbl)} bbl injected on ${shortDay(yesterday)}, the most ever for ${who}${before}`,
			source: 'Amplified'
		});
	}
	return { updates, hits };
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const longDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
