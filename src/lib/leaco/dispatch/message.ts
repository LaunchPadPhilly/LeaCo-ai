import { coordinates, googleDirectionsUrl, type Located } from '../ops/directions';
import type { DispatchFacts } from './facts';

/**
 * The contractor text: a short description (drafted by Claude, or the fixed template when that
 * fails, and always editable by the admin) followed by lines the code adds itself, so the
 * coordinates, the reply request and the opt-out can't be garbled or left out. Pure.
 */
export const REPLY_LINE = 'When you’re done, reply here with what was wrong and how you fixed it.';
export const STOP_LINE = 'Reply STOP to opt out.';
export const NO_LOCATION_LINE = 'Location: not on record. Ask LeaCo for directions.';

/** Longest description an admin can send; the whole text stays within a few SMS segments. */
export const MAX_DESCRIPTION = 600;

/*
 * When an assigned job is needed: a calendar day (YYYY-MM-DD, WorkOrder.neededOn), picked on the
 * Assign panel. "Today" is the day at the leases, in New Mexico, wherever the server or browser is.
 */
export const LEASE_TIME_ZONE = 'America/Denver';
/** Furthest ahead a job can be needed. */
export const MAX_NEED_DAYS = 365;
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Today at the leases, as YYYY-MM-DD. */
export function leaseToday(now: Date = new Date()): string {
	// en-CA formats as YYYY-MM-DD.
	return new Intl.DateTimeFormat('en-CA', { timeZone: LEASE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** A YYYY-MM-DD day n days later (or earlier). */
export function addDays(day: string, n: number): string {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** Whether a YYYY-MM-DD string is a real day ("2026-02-30" is not). */
export function isDay(day: string): boolean {
	return ISO_DAY.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

/** "Fri, Dec 19", with the year when it isn't this year's. */
export function dayLabel(day: string, today?: string): string {
	const sameYear = !today || today.slice(0, 4) === day.slice(0, 4);
	return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}

/** "today", "tomorrow" or "Fri, Dec 19": when it's needed, as a row or a page says it. */
export function needText(day: string, today: string): string {
	if (day === today) return 'today';
	if (day === addDays(today, 1)) return 'tomorrow';
	return dayLabel(day, today);
}

/** The text's line: "Needed: today (Mon, Dec 15)", "Needed: tomorrow (…)" or "Needed: Fri, Dec 19". */
export function needLine(day: string, today: string): string {
	const label = dayLabel(day, today);
	const rel = needText(day, today);
	return `Needed: ${rel === label ? label : `${rel} (${label})`}`;
}

/** Lines added after the description, in order: when it's needed, where, reply, opt-out. */
export function fixedLines(location: Located | null, need?: string | null, today: string = leaseToday()): string[] {
	const where = location ? [`Location (approximate): ${coordinates(location)}`, `Map: ${googleDirectionsUrl(location)}`] : [NO_LOCATION_LINE];
	return [...(need ? [needLine(need, today)] : []), ...where, REPLY_LINE, STOP_LINE];
}

/**
 * Curly quotes and dashes make a carrier send the whole text as UCS-2, which more than doubles
 * the segments it costs. Plain equivalents read the same on a phone.
 */
export function plainText(s: string): string {
	return s
		.replace(/[‘’‚‛]/g, "'")
		.replace(/[“”„‟]/g, '"')
		.replace(/[–—]/g, '-')
		.replace(/…/g, '...')
		.replace(/ /g, ' ');
}

/** The full text as sent. The description is trimmed and given the "LeaCo:" prefix once. */
export function composeText(description: string, location: Located | null, need?: string | null, today: string = leaseToday()): string {
	const body = description.trim().replace(/^LeaCo:\s*/i, '');
	return plainText([`LeaCo: ${body}`, ...fixedLines(location, need, today)].join('\n'));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11-25" → "Nov 25". */
export function shortDate(isoDay: string): string {
	const [, m, d] = isoDay.split('-').map(Number);
	return m && d ? `${MONTHS[m - 1]} ${d}` : isoDay;
}

/**
 * The description used when Claude can't draft one, e.g. "Myers Langlie Mattix Unit 273, a
 * producing well on the Myers Langlie Mattix Unit: shut down right now. First seen Nov 25. The
 * dashboard flags it as soon as it is shut down." The issue label is left out when the detail
 * already says it.
 */
export function templateDescription(f: DispatchFacts): string {
	const what = f.wellKind ? `${f.well}, ${f.wellKind === 'injector' ? 'an injector' : 'a producing well'}${f.lease ? ` on the ${f.lease}` : ''}` : f.well;
	// "(Amplified)" names our data source; it means nothing to a contractor.
	const trimmed = f.detail.trim().replace(/\s*\(Amplified\)/gi, '').replace(/\.+$/, '');
	const detail = trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
	const label = f.issue.toLowerCase();
	const problem = detail.toLowerCase().startsWith(label) ? detail : `${label}, ${detail}`;
	const why = f.whyFlagged ? ` ${f.whyFlagged}.` : '';
	return `${what}: ${problem}. First seen ${shortDate(f.firstSeen)}.${why}`;
}

/**
 * The fixed wording for a trip of several issues (one text): each issue's template sentence,
 * as many as fit in MAX_DESCRIPTION, then how many more there are.
 */
export function tripTemplate(facts: DispatchFacts[]): string {
	const parts = facts.map(templateDescription);
	let text = parts[0] ?? '';
	let used = 1;
	for (const p of parts.slice(1)) {
		const next = `${text} Also ${p}`;
		const rest = parts.length - used - 1;
		if (next.length + (rest ? ` And ${rest} more on this trip.`.length : 0) > MAX_DESCRIPTION) break;
		text = next;
		used++;
	}
	if (used < parts.length) text = `${text} And ${parts.length - used} more on this trip.`;
	return text.slice(0, MAX_DESCRIPTION);
}
