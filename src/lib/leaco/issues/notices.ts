import type { Condition } from './conditions';

/**
 * State notices of violation (NM OCD "Pre Enforcement Notification" letters) as issues. The
 * Dropbox sync stores the letters' text; this reads it. Pure: no server imports, so it can be
 * tested on invented letters.
 *
 * A letter lists, for each well inspected, `[API] WELL NAME #NNN`, the inspection number
 * (`iABC2525338171`), and each violation's number (`cABC2525357202`), title, "Corrective
 * Action Due" date and the inspector's remark in brackets. The state's own well files carry the
 * same letters as PDF pages, in a compact one-line layout, often addressed to an earlier
 * operator: only letters addressed to LeaCo count.
 *
 * A notice is answered when a response names its inspection number: a file with "response" in
 * its name (LeaCo's response decks list "PEN# <number>" per notice), or a reply email from
 * outside the state. Nothing in the data says a violation was fixed, so the response is the
 * signal; an admin can archive a notice answered some other way.
 */

export type Violation = {
	/** cABC… */
	number: string;
	/** "19.15.16.8 Sign on Wells Inaccurate Information" */
	title: string;
	/** YYYY-MM-DD, or null if the letter has none. */
	due: string | null;
	/** The inspector's note, e.g. "INCORRECT OPERATOR NAME". */
	remark: string | null;
};

export type Notice = {
	/** Inspection number, iABC…: the notice's id. */
	inspection: string;
	/** YYYY-MM-DD */
	inspected: string | null;
	/** 30-025-25425 */
	api: string;
	/** As the letter writes it: "W H RHODES B FEDERAL NCT-1 #017". */
	wellName: string;
	violations: Violation[];
};

const INSPECTION = /\bi[A-Z]{1,5}\d{10}\b/g;
const VIOLATION = /\bc[A-Z]{1,5}\d{10}\b/g;
const API_HEADER = /\[\s*(30-?\d{3}-?\d{5}(?:-?\d{4})?)\s*\]\s*([^\n\r]+)/g;
const DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/;

/** Is this page a state notice letter at all? */
export function isNoticeText(text: string): boolean {
	return /pre[\s-]?enforcement notification|notice of violation/i.test(text) && /corrective action due/i.test(text);
}

function isoDate(m: RegExpExecArray | null): string | null {
	if (!m) return null;
	const [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
	if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
	return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function formatApi(raw: string): string {
	const d = raw.replace(/\D/g, '').slice(0, 10);
	return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The notices in one page of text, addressed to an operator matching `operator`. A page can
 * hold several letters (a well file) and a letter several wells.
 */
export function parseNotices(text: string, operator: RegExp = /\bleaco\b/i): Notice[] {
	if (!isNoticeText(text)) return [];
	const out: Notice[] = [];
	const starts = [...text.matchAll(/dear operator/gi)].map((m) => m.index!);
	starts.forEach((start, i) => {
		// The addressee sits just above "Dear Operator"; the letter runs to the next one.
		const head = text.slice(Math.max(i ? starts[i - 1] : 0, start - 600), start);
		if (!operator.test(head)) return;
		const body = text.slice(start, starts[i + 1] ?? text.length);
		const headers = [...body.matchAll(API_HEADER)];
		headers.forEach((h, j) => {
			const block = body.slice(h.index!, headers[j + 1]?.index ?? body.length);
			const inspection = block.match(INSPECTION)?.[0];
			if (!inspection) return;
			const wellName = squash(h[2].split(/\s+OGRID\b/i)[0]);
			const afterLabel = block.slice(Math.max(0, block.search(/inspection no\.?/i)));
			const inspected = isoDate(DATE.exec(afterLabel));
			out.push({ inspection, inspected, api: formatApi(h[1]), wellName, violations: violationsIn(block) });
		});
	});
	return out;
}

function violationsIn(block: string): Violation[] {
	const end = block.search(/in the event that/i);
	const part = end >= 0 ? block.slice(0, end) : block;
	const marks = [...part.matchAll(VIOLATION)];
	return marks.map((m, k) => {
		const chunk = part.slice(m.index! + m[0].length, marks[k + 1]?.index ?? part.length);
		const date = DATE.exec(chunk);
		const title = squash(date ? chunk.slice(0, date.index) : chunk.split(/\(/)[0]);
		const after = date ? chunk.slice(date.index + date[0].length) : chunk;
		const remark = /^\s*\(\s*([^)]{1,200}?)\s*\)/.exec(after)?.[1] ?? null;
		return { number: m[0], title, due: isoDate(date), remark: remark ? squash(remark) : null };
	});
}

/** A stored file that might answer notices. */
export type ResponseCandidate = { name: string; kind: string; subject?: string | null; from?: string | null; text: string };

/** Is this file a response to the state (a response deck, or a reply email from outside the state)? */
export function isResponse(doc: Omit<ResponseCandidate, 'text'>): boolean {
	if (/respon[sd]/i.test(doc.name)) return true;
	if (doc.kind !== 'MSG') return false;
	const reply = /^\s*re\s*:/i.test(doc.subject ?? '');
	const fromState = /\.nm\.gov\s*>?\s*$/i.test(doc.from ?? '');
	return reply && !fromState;
}

/** Inspection numbers named by the files that are responses. */
export function answeredInspections(docs: ResponseCandidate[]): Set<string> {
	const out = new Set<string>();
	for (const d of docs) {
		if (!isResponse(d)) continue;
		for (const m of d.text.matchAll(INSPECTION)) out.add(m[0]);
	}
	return out;
}

/** A notice found in a stored file, matched to the dashboard's well (or not). */
export type FoundNotice = {
	notice: Notice;
	/** The file it was read from (the newest, when copies exist). */
	file: string;
	well: { key: string; name: string; property: string | null } | null;
};

const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dayText = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`));

/** Issues are keyed by well; a notice for a well the dashboard doesn't know is keyed by its API number. */
export const noticeKey = (f: FoundNotice) => f.well?.key ?? `NOTICE:${f.notice.api}`;

/**
 * One VIOLATION condition per well with unanswered notices. The detail lists each violation
 * with its due date, the soonest first, and says when one is overdue.
 */
export function noticeConditions(found: FoundNotice[], answered: Set<string>, now: number): Condition[] {
	const today = new Date(now).toISOString().slice(0, 10);
	const seen = new Set<string>();
	const byKey = new Map<string, FoundNotice[]>();
	for (const f of found) {
		if (answered.has(f.notice.inspection) || seen.has(f.notice.inspection)) continue;
		seen.add(f.notice.inspection);
		const key = noticeKey(f);
		byKey.set(key, [...(byKey.get(key) ?? []), f]);
	}
	const out: Condition[] = [];
	for (const [key, list] of byKey) {
		const items = list.flatMap((f) =>
			(f.notice.violations.length ? f.notice.violations : [{ number: '', title: 'Violation', due: null, remark: null }]).map((v) => ({ v, f }))
		);
		items.sort((a, b) => (a.v.due ?? '9999').localeCompare(b.v.due ?? '9999'));
		const detail = items
			.map(({ v, f }) => {
				const what = `${v.title}${v.remark ? ` (${v.remark.toLowerCase()})` : ''}`;
				const due = v.due ? (v.due < today ? `was due ${dayText(v.due)}, overdue` : `due ${dayText(v.due)}`) : 'no due date given';
				return `${what}, ${due}, notice ${f.notice.inspection}`;
			})
			.join('; ');
		const first = list[0];
		out.push({
			assetKey: key,
			kind: 'VIOLATION',
			assetName: first.well?.name ?? first.notice.wellName,
			property: first.well?.property ?? null,
			detail,
			source: list.length === 1 ? `State notice: ${first.file}` : `${list.length} state notices`
		});
	}
	return out;
}
