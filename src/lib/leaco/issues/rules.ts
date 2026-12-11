/**
 * When the dashboard opens an issue (Issues → Rules, DESIGN.md). Each rule has a default; a
 * row in LeacoIssueRule overrides it. Only admins change rules. Pure: no server imports.
 */
export const RULE_KEYS = [
	'well_shutdown',
	'well_idle',
	'device_offline',
	'ticket',
	'well_note_conflict',
	'well_dormant',
	'injector_stuck',
	'injector_under_capacity',
	'injector_no_volume',
	'injector_bad_gauge',
	'injector_over_permit',
	'water_drop',
	'report_late',
	'oil_spike',
	'tank_overfull',
	'violation_notice',
	'mit_due'
] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

export type TicketPriority = 'p1_p2' | 'p1' | 'any';

export type Rule = { key: RuleKey; enabled: boolean; threshold: number | null; option: string | null };
export type Rules = Record<RuleKey, Rule>;

export type RuleDef = {
	key: RuleKey;
	group: 'wells' | 'injectors' | 'production' | 'state';
	title: string;
	/** "Open an issue after {n} hours shut down", with {n} replaced by the threshold field. */
	sentence: string;
	unit: 'hours' | 'reports' | 'percent' | 'hour-of-day' | 'days' | 'psi' | 'times' | null;
	min: number;
	max: number;
	help: string;
	default: Omit<Rule, 'key'>;
};

export const RULE_DEFS: Record<RuleKey, RuleDef> = {
	well_shutdown: {
		key: 'well_shutdown',
		group: 'wells',
		title: 'A well shuts down',
		sentence: 'Open an issue after it has been shut down for {n} hours',
		unit: 'hours',
		min: 0,
		max: 168,
		help: '0 means as soon as it is seen.',
		default: { enabled: true, threshold: 0, option: null }
	},
	well_idle: {
		key: 'well_idle',
		group: 'wells',
		title: 'A well stays idle',
		sentence: 'Open an issue after it has been idle for {n} hours',
		unit: 'hours',
		min: 1,
		max: 336,
		help: 'Many wells idle on timers. Counted from when the dashboard first saw it idle; a run in between starts the count again.',
		default: { enabled: true, threshold: 24, option: null }
	},
	device_offline: {
		key: 'device_offline',
		group: 'wells',
		title: 'A device stops checking in',
		sentence: 'Open an issue after no check-in for {n} hours',
		unit: 'hours',
		min: 1,
		max: 336,
		help: 'The well may be fine; its status is just out of date.',
		default: { enabled: true, threshold: 24, option: null }
	},
	ticket: {
		key: 'ticket',
		group: 'wells',
		title: 'An Amplified ticket opens',
		sentence: 'Open an issue for tickets of priority {option}',
		unit: null,
		min: 0,
		max: 0,
		help: 'Tickets with no priority count under “Any priority”.',
		default: { enabled: true, threshold: null, option: 'any' }
	},
	// The four rules below come from the checks in Greg's daily morning report (Dropbox "Daily
	// Reports"), built from the Amplified data the sync already reads.
	well_note_conflict: {
		key: 'well_note_conflict',
		group: 'wells',
		title: 'A well runs against a shut-in note',
		sentence: 'Open an issue when a well ran but its latest pumper note says to keep it shut in',
		unit: null,
		min: 0,
		max: 0,
		help: 'For example, running under a “shut in due to leaking surface casing” note. Either the note is out of date or the well should be off: both are worth checking.',
		default: { enabled: true, threshold: null, option: null }
	},
	well_dormant: {
		key: 'well_dormant',
		group: 'wells',
		title: 'A well or injector has been off for a long time',
		sentence: 'Take a well or injector off the Issues page after {n} days without running',
		unit: 'days',
		min: 7,
		max: 30,
		help: 'A well that hasn’t run (or an injector that hasn’t taken water) for this long is most likely off on purpose, so it raises no issues at all: not shut down, idle, offline device, ticket or note. Days with no reading count as not running, except for an injector that still shows injection pressure (it may be taking unmetered water). Its open issues close with that reason, and issues come back if it runs again.',
		default: { enabled: true, threshold: 30, option: null }
	},
	injector_stuck: {
		key: 'injector_stuck',
		group: 'injectors',
		title: 'An injector stops taking water',
		sentence: 'Open an issue when the daily report shows it not taking water',
		unit: null,
		min: 0,
		max: 0,
		help: 'Injectors the report lists as idle don’t count.',
		default: { enabled: true, threshold: null, option: null }
	},
	injector_under_capacity: {
		key: 'injector_under_capacity',
		group: 'injectors',
		title: 'An injector stays far below its best',
		sentence: 'Open an issue after {n} days in a row under 10% of its best day this month',
		unit: 'days',
		min: 1,
		max: 30,
		help: 'Only injectors that took at least 500 bbl on some day this month: one that never took water is planned, not lost capacity.',
		default: { enabled: true, threshold: 5, option: null }
	},
	injector_no_volume: {
		key: 'injector_no_volume',
		group: 'injectors',
		title: 'An injector shows pressure but no volume',
		sentence: 'Open an issue after {n} days with injection pressure but no volume reading',
		unit: 'days',
		min: 1,
		max: 30,
		help: 'It may be taking water its meter doesn’t record, and unmetered water is also unbilled water. Needs at least 100 psi.',
		default: { enabled: true, threshold: 3, option: null }
	},
	injector_bad_gauge: {
		key: 'injector_bad_gauge',
		group: 'injectors',
		title: 'An injection pressure reading is impossible',
		sentence: 'Open an issue when an injector reads above {n} psi',
		unit: 'psi',
		min: 500,
		max: 10000,
		help: 'Usually a bad pressure gauge rather than a real pressure.',
		default: { enabled: true, threshold: 3000, option: null }
	},
	water_drop: {
		key: 'water_drop',
		group: 'injectors',
		title: 'Total water injected drops',
		sentence: 'Open an issue when a day is more than {n}% below the 7-day average',
		unit: 'percent',
		min: 1,
		max: 90,
		help: 'Compares the latest report with the average of the 7 reports before it.',
		default: { enabled: true, threshold: 20, option: null }
	},
	report_late: {
		key: 'report_late',
		group: 'injectors',
		title: 'The daily report is late',
		sentence: 'Open an issue if no report for the day before has arrived by {n}:00 (Central)',
		unit: 'hour-of-day',
		min: 0,
		max: 23,
		help: 'Off by default.',
		default: { enabled: false, threshold: 9, option: null }
	},
	oil_spike: {
		key: 'oil_spike',
		group: 'production',
		title: 'A lease’s daily oil jumps',
		sentence: 'Open an issue when a day’s oil is more than {n} times the lease’s usual day',
		unit: 'times',
		min: 2,
		max: 20,
		help: 'Checks the last 3 complete days against the median of the 14 days before each, and only jumps of at least 20 bbl. A jump is usually a tank gauge or a ticket entry rather than real oil; Amplified may also correct the day later.',
		default: { enabled: true, threshold: 3, option: null }
	},
	tank_overfull: {
		key: 'tank_overfull',
		group: 'production',
		title: 'A tank reads overfull',
		sentence: 'Open an issue when a tank reads above {n}% of its capacity',
		unit: 'percent',
		min: 50,
		max: 150,
		help: 'Above 100% is not physically possible: it means a bad gauge or a wrong tank setup in Amplified, and the lease’s oil figures are suspect until it is fixed. Set it lower to hear about tanks that need hauling.',
		default: { enabled: true, threshold: 100, option: null }
	},
	injector_over_permit: {
		key: 'injector_over_permit',
		group: 'injectors',
		title: 'An injector nears its permitted pressure',
		sentence: 'Open an issue when its injection pressure reaches {n}% of its permitted maximum',
		unit: 'percent',
		min: 50,
		max: 100,
		help: 'The permitted maximum is read from the injection orders in LeaCo’s Dropbox (the newest order for the well wins). The pressure is the latest complete day’s average from Amplified. Injectors with no order on file are not checked.',
		default: { enabled: true, threshold: 95, option: null }
	},
	violation_notice: {
		key: 'violation_notice',
		group: 'state',
		title: 'The state sends a notice of violation',
		sentence: 'Open an issue for each well with a state notice that has no response on file',
		unit: null,
		min: 0,
		max: 0,
		help: 'Read from the NMOCD Pre Enforcement Notification emails the Dropbox sync stores. It closes by itself once a response names the notice: a file with “response” in its name (like the response decks with a photo per notice) or a reply email. Answered some other way? Archive it.',
		default: { enabled: true, threshold: null, option: null }
	},
	mit_due: {
		key: 'mit_due',
		group: 'state',
		title: 'An injector’s five-year MIT comes due',
		sentence: 'Open an issue {n} days before an injector’s MIT is due',
		unit: 'days',
		min: 7,
		max: 180,
		help: 'State rule 19.15.26.11 NMAC: every injection well is retested for mechanical integrity at least once every five years. The due date counts from the newest MIT read from the test files. Also opens when the latest MIT failed: the well needs repair and a retest before it injects again. Injectors with no MIT on file are not flagged.',
		default: { enabled: true, threshold: 30, option: null }
	}
};

/** Oil-spike rule: how many recent complete days are checked, the baseline length, and the smallest jump that counts. */
export const OIL_SPIKE_DAYS = 3;
export const OIL_SPIKE_BASELINE = 14;
export const OIL_SPIKE_MIN_BBL = 20;

export const TICKET_PRIORITIES: { value: TicketPriority; label: string }[] = [
	{ value: 'p1_p2', label: 'P1 and P2' },
	{ value: 'p1', label: 'P1 only' },
	{ value: 'any', label: 'Any priority' }
];

export function defaultRules(): Rules {
	return Object.fromEntries(RULE_KEYS.map((k) => [k, { key: k, ...RULE_DEFS[k].default }])) as Rules;
}

/** Saved rows over the defaults. Unknown keys are ignored; out-of-range numbers are clamped. */
export function mergeRules(rows: { key: string; enabled: boolean; threshold: number | null; option: string | null }[]): Rules {
	const rules = defaultRules();
	for (const row of rows) {
		if (!(RULE_KEYS as readonly string[]).includes(row.key)) continue;
		const def = RULE_DEFS[row.key as RuleKey];
		rules[row.key as RuleKey] = {
			key: def.key,
			enabled: row.enabled,
			threshold: def.unit ? clamp(row.threshold ?? def.default.threshold ?? def.min, def.min, def.max) : null,
			option: def.key === 'ticket' ? parsePriority(row.option) : null
		};
	}
	return rules;
}

export function parsePriority(v: string | null | undefined): TicketPriority {
	return v === 'p1_p2' || v === 'p1' || v === 'any' ? v : 'any';
}

/** Does a ticket's priority text count under the rule? Unknown priorities count only under "any". */
export function priorityCounts(priority: string | null, rule: TicketPriority): boolean {
	if (rule === 'any') return true;
	const n = priority ? Number(/(\d)/.exec(priority)?.[1]) : NaN;
	if (!Number.isFinite(n)) return false;
	return rule === 'p1' ? n === 1 : n <= 2;
}

function clamp(n: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Math.round(n)));
}
