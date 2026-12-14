import { z } from 'zod';
import type { FoundNotice } from '$lib/leaco/issues/notices';

/**
 * A well's pressure tests and state notices for the well page's "Tests and state notices" card,
 * so nobody has to open a file to know when a well was last tested and how it went. Pure: the
 * server part is `src/lib/server/leaco/wellTests.ts`.
 *
 * Tests: the files the Documents tab files under "Pressure tests" (bradenhead test reports,
 * MIT letters, charts, sundries) are scanned state forms. Their text gives the date and, on a
 * bradenhead report, the inspector's remark ("BHT-OK", "MIT failed"); an MIT letter's pass/fail
 * is a ticked box the scanned text doesn't keep, so the folder the file is kept in
 * ("Unsuccessful", "Passed") is often the only sign. Claude reads each file once, with its
 * path, and says what tests it records; the result is stored per file version.
 *
 * Notices: the state notices of violation already read for the Issues page
 * (`src/lib/leaco/issues/notices.ts`), listed per well whether answered or not.
 */

export const TEST_TYPES = ['bradenhead', 'mit', 'other'] as const;
export type TestType = (typeof TEST_TYPES)[number];
export const TEST_RESULTS = ['passed', 'failed', 'unknown'] as const;
export type TestResult = (typeof TEST_RESULTS)[number];

export const TEST_LABEL: Record<TestType, string> = { bradenhead: 'Bradenhead test', mit: 'Mechanical integrity test (MIT)', other: 'Other test' };

/** One test a file records. */
export type ReadTest = {
	type: TestType;
	/** YYYY-MM-DD, or null when the file gives no date. */
	date: string | null;
	result: TestResult;
	/** One short sentence: what in the file (or its folder) shows the result. */
	why: string;
	/** Pressures as the form gives them, e.g. "Surface 0, intermediate 0, tubing 650 psi". */
	readings: string | null;
	/** The well as the file names it ("Rhodes Yates Unit #009", "30-025-12059"). */
	well: string | null;
};

/** About 5k tokens: test forms are a page or two; a longer file is read from the start. */
export const TEST_CHARS = 20_000;

export function testInput(doc: { path: string }, pages: { n: number; text: string }[], budget = TEST_CHARS): string {
	let used = 0;
	const parts: string[] = [];
	for (const p of pages) {
		const text = p.text.trim();
		if (!text) continue;
		if (used + text.length > budget) {
			if (!parts.length) parts.push(`[Page ${p.n}]\n${text.slice(0, budget)}`);
			break;
		}
		parts.push(`[Page ${p.n}]\n${text}`);
		used += text.length;
	}
	return `File path (folders and name): ${doc.path}\n\n${parts.join('\n\n') || '(no text)'}`;
}

export const TEST_SYSTEM = `You read files kept by LeaCo, an oil and gas operator in southeast New Mexico, and say which well pressure tests each one records. The files are mostly scanned New Mexico OCD and BLM forms read by OCR, so the text can be out of order and contain recognition errors.

Tests:
- "bradenhead": a bradenhead test (Bradenhead Test Report, "BHT"): pressures on the surface, intermediate and production casing strings and the tubing.
- "mit": a mechanical integrity test (M.I.T.), often with a pressure chart.
- "other": any other well pressure test (e.g. a step-rate test).

For each test the file records as done (not just scheduled or a blank form), give:
- "type", "date" (YYYY-MM-DD, the day the test was done; null if the file doesn't give it).
- "result": "passed" or "failed" only when something says so:
  - the text: an inspector's remark such as "BHT-OK" (bradenhead passed) or "MIT failed" (MIT failed), or words like successful, unsuccessful, passed, failed;
  - otherwise the file path: a folder or file name such as "Unsuccessful", "Failed", "Passed" or "Successful" says the result of the test the file is about. Text wins over the path.
  Otherwise "unknown". An MIT letter lists both "successful" and "unsuccessful" as printed choices; that alone says nothing, because the ticked box isn't in the text.
- "why": one short plain sentence saying what shows the result, e.g. "The inspector's remark says “MIT failed, well must be shut in ASAP”." or "Filed in a folder named “Unsuccessful”; the form itself doesn't show the result." For "unknown", say what is missing.
- "readings": the pressures the form gives, briefly ("Surface 0, intermediate 0, tubing 650 psi"), or null.
- "well": the well as the file names it (property name and number, or API number), or null.

One file can record two tests: a bradenhead report whose remark also says how the MIT went records both, on the same date.

Return no tests for a blank or pre-test form, a schedule, a chart with no result stated, a well diagram, or anything that isn't a test record. Use only what the file shows; never guess a date or a result.`;

const TEST_ITEM = {
	type: 'object',
	properties: {
		type: { type: 'string', enum: [...TEST_TYPES] },
		date: { anyOf: [{ type: 'string', description: 'YYYY-MM-DD' }, { type: 'null' }] },
		result: { type: 'string', enum: [...TEST_RESULTS] },
		why: { type: 'string' },
		readings: { anyOf: [{ type: 'string' }, { type: 'null' }] },
		well: { anyOf: [{ type: 'string' }, { type: 'null' }] }
	},
	required: ['type', 'date', 'result', 'why', 'readings', 'well'],
	additionalProperties: false
} as const;

/** JSON schema for structured output (output_config.format). */
export const TEST_SCHEMA = {
	type: 'object',
	properties: { tests: { type: 'array', items: TEST_ITEM } },
	required: ['tests'],
	additionalProperties: false
} as const;

const ISO_DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const short = (max: number) => z.string().trim().max(max);

const ReadTestOut = z.object({
	type: z.enum(TEST_TYPES),
	// A date that isn't a real YYYY-MM-DD day is dropped rather than shown.
	date: z
		.string()
		.nullable()
		.transform((d) => (d && ISO_DAY.test(d.trim()) ? d.trim() : null)),
	result: z.enum(TEST_RESULTS),
	why: short(400),
	readings: short(300)
		.nullable()
		.transform((s) => s || null),
	well: short(120)
		.nullable()
		.transform((s) => s || null)
});

export const TestOutput = z.object({ tests: z.array(ReadTestOut).max(10) });

/** A test read from a file, with the file it came from. */
export type FileTest = ReadTest & { file: { id: string; name: string } };

const RANK: Record<TestResult, number> = { failed: 0, passed: 1, unknown: 2 };

export type WellTests = {
	/** The newest dated test of each type the well has, bradenhead first. */
	latest: FileTest[];
	/** Every test, newest first, one per type, date and result (copies merged). */
	history: (FileTest & { files: { id: string; name: string }[] })[];
};

/**
 * A well's tests from the tests read from its files. The same test is often kept in several
 * files (the form, a chart, a submission copy): those merge into one entry listing each file.
 * Undated tests are kept in the history, after the dated ones, but never count as the latest.
 */
export function wellTests(tests: FileTest[]): WellTests {
	const merged = new Map<string, FileTest & { files: { id: string; name: string }[] }>();
	for (const t of tests) {
		const key = `${t.type}|${t.date ?? 'undated'}|${t.result}`;
		const have = merged.get(key);
		if (!have) merged.set(key, { ...t, files: [t.file] });
		else {
			if (!have.files.some((f) => f.id === t.file.id)) have.files.push(t.file);
			if (!have.readings && t.readings) have.readings = t.readings;
		}
	}
	// A dated "unknown" says nothing when the same test on the same day has a result.
	const known = new Set([...merged.values()].filter((t) => t.result !== 'unknown').map((t) => `${t.type}|${t.date}`));
	const history = [...merged.values()]
		.filter((t) => !(t.result === 'unknown' && t.date && known.has(`${t.type}|${t.date}`)))
		.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || RANK[a.result] - RANK[b.result] || a.type.localeCompare(b.type));
	const latest = TEST_TYPES.map((type) => history.find((t) => t.type === type && t.date)).filter((t): t is NonNullable<typeof t> => Boolean(t));
	return { latest, history };
}

/**
 * Is a test read from a file about this well? A file can be about several wells (it is linked
 * to each it names); a test that names a well is kept only on that well's page. `names` tells
 * which wells a piece of text names (the Documents tab's matchers).
 */
export function testIsFor(test: Pick<ReadTest, 'well'>, key: string, fileWells: string[], names: (text: string) => string[]): boolean {
	if (fileWells.length <= 1 || !test.well) return true;
	const named = names(test.well);
	return named.length === 0 ? false : named.includes(key);
}

// --- State notices ------------------------------------------------------------------

export type WellNotice = {
	inspection: string;
	/** YYYY-MM-DD */
	inspected: string | null;
	answered: boolean;
	file: string;
	violations: { title: string; due: string | null; remark: string | null; overdue: boolean }[];
};

/** A well's state notices, newest inspection first; each inspection once (the newest copy). */
export function wellNotices(found: FoundNotice[], answered: Set<string>, key: string, now: number): WellNotice[] {
	const today = new Date(now).toISOString().slice(0, 10);
	const seen = new Set<string>();
	const out: WellNotice[] = [];
	for (const f of found) {
		if (f.well?.key !== key || seen.has(f.notice.inspection)) continue;
		seen.add(f.notice.inspection);
		const isAnswered = answered.has(f.notice.inspection);
		out.push({
			inspection: f.notice.inspection,
			inspected: f.notice.inspected,
			answered: isAnswered,
			file: f.file,
			violations: f.notice.violations.map((v) => ({ title: v.title, due: v.due, remark: v.remark, overdue: !isAnswered && v.due !== null && v.due < today }))
		});
	}
	return out.sort((a, b) => (b.inspected ?? '').localeCompare(a.inspected ?? ''));
}

// --- When the next MIT is due ---------------------------------------------------------

/**
 * 19.15.26.11 A(2) NMAC: "At least once every five years thereafter, the operator shall test an
 * injection well to assure its continued mechanical integrity." A special test the division
 * orders restarts the five years (A(4)). The rule is about injection wells; producers have no
 * recurring test in it. Bradenhead tests have no interval in the rule, so none is computed.
 */
export const MIT_YEARS = 5;
/** Default warning window: flag an MIT this many days before it is due. */
export const MIT_SOON_DAYS = 30;

export type MitDue =
	/** No dated MIT on file: nothing to count from. */
	| { state: 'none' }
	/**
	 * The latest MIT failed: the well can't keep injecting without OCD approval and must be
	 * repaired and retested (OCD notice of July 12, 2024), so there is no five-year date.
	 */
	| { state: 'failed'; last: string; file: { id: string; name: string } | null }
	| { state: 'ok' | 'soon' | 'overdue'; last: string; result: TestResult; due: string; days: number; file: { id: string; name: string } | null };

const addYears = (iso: string, years: number) => {
	const d = new Date(`${iso}T00:00:00Z`);
	const day = d.getUTCDate();
	d.setUTCFullYear(d.getUTCFullYear() + years);
	// Feb 29 + 5 years lands on Mar 1; keep it in February.
	if (d.getUTCDate() !== day) d.setUTCDate(0);
	return d.toISOString().slice(0, 10);
};

/**
 * When the injector's next MIT is due, from the newest dated MIT on file. A test whose result
 * the file doesn't show still counts as done (the state usually writes to the operator about a
 * failed one, and that letter shows up as a notice).
 */
export function mitDue(tests: Pick<WellTests, 'latest'>, now: number, soonDays = MIT_SOON_DAYS): MitDue {
	const last = tests.latest.find((t) => t.type === 'mit' && t.date);
	if (!last?.date) return { state: 'none' };
	const file = (last as { file?: { id: string; name: string } | null }).file ?? null;
	if (last.result === 'failed') return { state: 'failed', last: last.date, file };
	const due = addYears(last.date, MIT_YEARS);
	const today = new Date(now).toISOString().slice(0, 10);
	const days = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);
	const state = days < 0 ? 'overdue' : days <= soonDays ? 'soon' : 'ok';
	return { state, last: last.date, result: last.result, due, days, file };
}
