/**
 * Reading a contractor's reply (Text contractor → replies come back to admins). Pure: the
 * webhook route does the storage.
 */

/** Carrier opt-out and help keywords (CTIA; the same set Twilio honours on its side). */
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'REVOKE']);
const START_WORDS = new Set(['START', 'UNSTOP']);
const HELP_WORDS = new Set(['HELP', 'INFO']);

export type Keyword = 'stop' | 'start' | 'help' | null;

/** A keyword only when it is the whole message (ignoring case, spaces and trailing punctuation). */
export function keyword(body: string): Keyword {
	const word = body.trim().replace(/[.!]+$/, '').toUpperCase();
	if (STOP_WORDS.has(word)) return 'stop';
	if (START_WORDS.has(word)) return 'start';
	if (HELP_WORDS.has(word)) return 'help';
	return null;
}

export const HELP_TEXT = 'LeaCo field texts about wells you are working on. Reply to a text to send your notes to LeaCo. Reply STOP to opt out.';

/** "Which well is this about? Reply 1 for MLM-204-INJ, 2 for EEU 14." */
export function choicePrompt(names: string[]): string {
	return `Which well is your message about? Reply ${names.map((n, i) => `${i + 1} for ${n}`).join(', ')}.`;
}

/** The chosen position (0-based) when the reply is just a number in range, else null. */
export function parseChoice(body: string, count: number): number | null {
	const m = /^\s*#?(\d{1,2})[.)]?\s*$/.exec(body);
	if (!m) return null;
	const n = Number(m[1]);
	return n >= 1 && n <= count ? n - 1 : null;
}

/**
 * A phone number as E.164. US numbers may be typed any common way (10 digits, or 11 starting
 * with 1); others need a leading +. Returns null for anything else.
 */
export function toE164(input: string): string | null {
	const trimmed = input.trim();
	const digits = trimmed.replace(/[\s().-]/g, '');
	if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
	if (/^\d{10}$/.test(digits)) return `+1${digits}`;
	if (/^1\d{10}$/.test(digits)) return `+${digits}`;
	return null;
}

/** "(505) 555-0142" for US numbers; others as stored. For display to admins only. */
export function phoneText(e164: string): string {
	const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
	return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
