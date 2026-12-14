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

/** When an assigned job is needed (WorkOrderNeed), as the text and the Assign panel say it. */
export const NEEDS = ['TODAY', 'TOMORROW', 'THIS_WEEK'] as const;
export type Need = (typeof NEEDS)[number];
export const NEED_LABEL: Record<Need, string> = { TODAY: 'Today', TOMORROW: 'Tomorrow', THIS_WEEK: 'This week' };
export const needLine = (need: Need) => `Needed: ${NEED_LABEL[need].toLowerCase()}`;

/** Lines added after the description, in order: when it's needed, where, reply, opt-out. */
export function fixedLines(location: Located | null, need?: Need | null): string[] {
	const where = location ? [`Location (approximate): ${coordinates(location)}`, `Map: ${googleDirectionsUrl(location)}`] : [NO_LOCATION_LINE];
	return [...(need ? [needLine(need)] : []), ...where, REPLY_LINE, STOP_LINE];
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
export function composeText(description: string, location: Located | null, need?: Need | null): string {
	const body = description.trim().replace(/^LeaCo:\s*/i, '');
	return plainText([`LeaCo: ${body}`, ...fixedLines(location, need)].join('\n'));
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
