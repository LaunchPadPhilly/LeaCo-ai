/**
 * The Documents tab's grouping of LeaCo's Dropbox files, and which wells a file is about.
 *
 * Groups are recognised by ordinary oilfield words in a file's folder or name (bradenhead,
 * C-115, run ticket…), never by LeaCo's own folder names: this repository is public, and the
 * folder names belong to the client. A file joins the first group whose rule matches, so the
 * order below matters (a violation notice about a failed MIT is filed as a violation).
 *
 * Wells are matched by the well's API number, or by its name and number written the ways
 * LeaCo's files write them ("MLMU #244", "Myers Langlie Mattix Unit 244", "RYU 9",
 * "W.H. Rhodes B Federal NCT-1 #20"). Pure: no I/O, so it is tested directly.
 */

export type DocGroup =
	| 'violations'
	| 'tests'
	| 'workovers'
	| 'permits'
	| 'stateReports'
	| 'fieldRecords'
	| 'contracts'
	| 'dailyReports'
	| 'wellFiles'
	| 'guides';

export type GroupInfo = { key: DocGroup; title: string; blurb: string };

/** In the order the Documents tab shows them: what can cost money or a well comes first. */
export const GROUPS: GroupInfo[] = [
	{ key: 'violations', title: 'Violations and notices', blurb: 'State (NMOCD) pre-enforcement notices, BLM notices of violation, and the responses.' },
	{ key: 'tests', title: 'Pressure tests', blurb: 'Bradenhead tests and mechanical integrity tests (MITs), before and after.' },
	{ key: 'workovers', title: 'Workovers and repairs', blurb: 'Workover reports and repair records, well by well.' },
	{ key: 'permits', title: 'Permits and injection limits', blurb: 'Injection permits (C-108), drilling permits (C-101), SWD permits and permitted pressures.' },
	{ key: 'stateReports', title: 'Production reports', blurb: 'Monthly C-115 reports to the state and federal OGORs, with their support.' },
	{ key: 'fieldRecords', title: 'Run tickets and gauge sheets', blurb: 'Oil sold off the leases and tank gauges.' },
	{ key: 'contracts', title: 'Signed contracts', blurb: 'Executed agreements, amendments, leases and easements.' },
	{ key: 'dailyReports', title: 'Daily reports', blurb: 'Daily operations reports, and daily reports from past well work.' },
	{ key: 'wellFiles', title: 'Well files', blurb: 'Each well’s state file: completion, sundries (C-103), plugging and history.' },
	{ key: 'guides', title: 'Handbooks and procedures', blurb: 'The pumper’s handbook, job expectations and procedures.' }
];

const NOT_LETTER = '(?:^|[^a-z])';
const END = '(?:[^a-z]|$)';
const word = (w: string) => new RegExp(`${NOT_LETTER}${w}${END}`, 'i');

const RULES: { key: DocGroup; test: (path: string) => boolean }[] = [
	{ key: 'violations', test: (p) => /pre[\s_-]?enforcement|notices? of violation/i.test(p) || word('violations?').test(p) || /(?:^|[^A-Za-z])NOVs?(?:[^A-Za-z]|$)/.test(p) },
	// MIT in capitals only: "mit" also starts ordinary words. "BH" (bradenhead) only before test, pass, fail or form.
	{ key: 'tests', test: (p) => /bradenhead|mechanical integrity/i.test(p) || /(?:^|[^A-Za-z])MITs?(?:[^A-Za-z]|$)/.test(p) || /(?:^|[^A-Za-z])BH[\s_-]*(?:tests?|pass|fail|form)/i.test(p) },
	{ key: 'workovers', test: (p) => /work[\s_-]?overs?/i.test(p) || word('repairs?').test(p) },
	{
		key: 'permits',
		test: (p) => /(?:^|[^a-z0-9])C-?10[18](?:[^0-9]|$)/i.test(p) || /injection (?:permits?|orders?|pressure)|permitted injection|drilling permits?|swd permits?/i.test(p)
	},
	{ key: 'stateReports', test: (p) => /(?:^|[^a-z0-9])C-?115(?:[^0-9]|$)/i.test(p) || word('OGORs?').test(p) },
	{ key: 'fieldRecords', test: (p) => /run[\s_-]?tickets?|gauge[\s_-]?sheets?/i.test(p) },
	{
		key: 'contracts',
		test: (p) => /executed/i.test(p) && /agreement|amendment|memorandum|lease|conveyance|easement|contract|deed|right[\s-]of[\s-]way/i.test(p)
	},
	{ key: 'dailyReports', test: (p) => /daily[\s_-]?reports?/i.test(p) },
	{ key: 'wellFiles', test: (p) => /well[\s_-]?files?/i.test(p) },
	{ key: 'guides', test: (p) => /handbook|procedures?|expectations|(?:^|[^A-Za-z])SOPs?(?:[^A-Za-z]|$)/i.test(p) }
];

/** The group a file belongs in, from its path (folder and name), or null when it fits none. */
export function groupOf(path: string): DocGroup | null {
	return RULES.find((r) => r.test(path))?.key ?? null;
}

// --- Wells --------------------------------------------------------------------------

export type WellRef = { key: string; stateName: string | null; api: string | null };

/** Upper case, one space, "FEDERAL" as "FED", "W. H." and "WH" dropped before RHODES, "NCT 1" as "NCT-1". */
export function normalizeName(s: string): string {
	return s
		.toUpperCase()
		.replace(/[_\s]+/g, ' ')
		.replace(/\bFEDERAL\b/g, 'FED')
		.replace(/\bW\.?\s?H\.?\s+(?=RHODES)/g, '')
		.replace(/\bNCT\s*-?\s*(\d)\b/g, 'NCT-$1')
		.trim();
}

/** Short names LeaCo's files use for the big units. */
const ABBREVIATIONS: Record<string, string[]> = {
	'EAST EUMONT UNIT': ['EAST EUMONT', 'EEU'],
	'MYERS LANGLIE MATTIX UNIT': ['MYERS LANGLIE MATTIX', 'MLMU'],
	'RHODES YATES UNIT': ['RYU']
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Matcher = { key: string; name: RegExp | null; api: RegExp | null };

/** "EAST EUMONT UNIT #001F" → family "EAST EUMONT UNIT", number 1. */
function parseStateName(stateName: string): { family: string; number: number } | null {
	const m = /^(.*?)\s*#\s*0*(\d+)[A-Z]?$/.exec(normalizeName(stateName));
	return m ? { family: m[1].trim(), number: Number(m[2]) } : null;
}

export function wellMatchers(wells: WellRef[]): Matcher[] {
	return wells.map((w) => {
		const parsed = w.stateName ? parseStateName(w.stateName) : null;
		let name: RegExp | null = null;
		if (parsed && parsed.number > 0) {
			const aliases = [parsed.family, ...(ABBREVIATIONS[parsed.family] ?? [])].map(escape).join('|');
			// "WILLS FED 8" must not also be read inside "MR WILLS FED 8" or "MARY E WILLS A FED 8".
			const guard = parsed.family === 'WILLS FED' ? '(?<!MR )' : '';
			name = new RegExp(`(?<![A-Z0-9])${guard}(?:${aliases})\\s*(?:#|NO\\.?)?\\s*0*${parsed.number}(?![0-9])`);
		}
		const digits = w.api?.replace(/\D/g, '') ?? '';
		const api = digits.length === 10 ? new RegExp(`${digits.slice(0, 2)}-?${digits.slice(2, 5)}-?${digits.slice(5)}(?:\\d{4})?(?![0-9])`) : null;
		return { key: w.key, name, api };
	});
}

/** Keys of the wells a file's path names (by name and number, or API number). */
export function wellsInPath(path: string, matchers: Matcher[]): string[] {
	const norm = normalizeName(path);
	return matchers.filter((m) => (m.name && m.name.test(norm)) || (m.api && m.api.test(path))).map((m) => m.key);
}

/** Keys of the wells a file's text gives the API number of (violation notices name the well this way). */
export function wellsInText(text: string, matchers: Matcher[]): string[] {
	return matchers.filter((m) => m.api && m.api.test(text)).map((m) => m.key);
}

// --- Properties ---------------------------------------------------------------------

/**
 * The property a path names outright: its name or the short name LeaCo's files use for it
 * ("MLMU", "EEU", "RYU", a Rhodes or Wills lease, "Winkler", "Crawford"). Used for files about
 * a property that name no single well; a file naming wells also belongs to their properties.
 */
const PROPERTY_WORDS: [string, RegExp][] = [
	['mlmu', /myers[\s_-]*langlie|(?:^|[^a-z])mlmu(?:[^a-z]|$)/i],
	['eeu', /east[\s_-]*eumont|(?:^|[^a-z])eeu(?:[^a-z]|$)/i],
	['rw', /rhodes|(?:^|[^a-z])wills(?:[^a-z]|$)|(?:^|[^a-z])ryu(?:[^a-z]|$)/i],
	['winkler', /winkler/i],
	['crawford', /crawford/i]
];

export function propertiesInPath(path: string): string[] {
	return PROPERTY_WORDS.filter(([, re]) => re.test(path)).map(([key]) => key);
}

/** Does this text name the well (by name and number, or API number)? For picking a long file's pages about one well. */
export function mentionsWell(text: string, key: string, matchers: Matcher[]): boolean {
	const m = matchers.find((x) => x.key === key);
	if (!m) return false;
	return Boolean((m.name && m.name.test(normalizeName(text))) || (m.api && m.api.test(text)));
}
