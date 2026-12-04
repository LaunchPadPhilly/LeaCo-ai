/**
 * When the dashboard opens an issue (Issues → Rules, DESIGN.md). Each rule has a default; a
 * row in LeacoIssueRule overrides it. Only admins change rules. Pure: no server imports.
 */
export const RULE_KEYS = [
	'well_shutdown',
	'well_long_shutdown',
	'well_idle',
	'device_offline',
	'ticket',
	'well_note_conflict',
	'well_status_mismatch',
	'injector_stuck',
	'injector_under_capacity',
	'injector_no_volume',
	'injector_bad_gauge',
	'injector_no_pressure',
	'injector_swing',
	'injector_meter_stuck',
	'casing_drop',
	'record_day',
	'water_drop',
	'report_late'
] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

export type TicketPriority = 'p1_p2' | 'p1' | 'any';

export type Rule = { key: RuleKey; enabled: boolean; threshold: number | null; option: string | null };
export type Rules = Record<RuleKey, Rule>;

export type RuleDef = {
	key: RuleKey;
	group: 'wells' | 'injectors';
	title: string;
	/** "Open an issue after {n} hours shut down", with {n} replaced by the threshold field. */
	sentence: string;
	unit: 'hours' | 'reports' | 'percent' | 'hour-of-day' | 'days' | 'psi' | null;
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
	well_long_shutdown: {
		key: 'well_long_shutdown',
		group: 'wells',
		title: 'Wells shut down for a long time',
		sentence: 'Group wells shut down for more than {n} days into one alert',
		unit: 'days',
		min: 1,
		max: 365,
		help: 'Counted from when Amplified marked the well shut off. These wells get one alert listing them all instead of a shut-down (or offline) issue each, so they don’t crowd out new problems. Off: every shut-down well keeps its own issue.',
		default: { enabled: true, threshold: 30, option: null }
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
	// The rules below come from the client's list of flags to focus on (Dec 2026).
	well_status_mismatch: {
		key: 'well_status_mismatch',
		group: 'wells',
		title: 'A well shows shut down but still reports data',
		sentence: 'Open an issue when a well shown as shut down ran or took water on a later day',
		unit: null,
		min: 0,
		max: 0,
		help: 'Counts only full days after the dashboard first saw it shut down, so a well that stopped this morning doesn’t count. Either the status or the reading is wrong.',
		default: { enabled: true, threshold: null, option: null }
	},
	casing_drop: {
		key: 'casing_drop',
		group: 'injectors',
		title: 'An injector’s casing pressure drops',
		sentence: 'Open an issue when casing pressure is more than {n}% lower than a day earlier',
		unit: 'percent',
		min: 1,
		max: 90,
		help: 'Only the MLMU injectors have casing pressure, from their casing-head sensors in Amplified’s meters; producers report none. Only from at least 20 psi and a drop of at least 5 psi, so sensors that sit near zero don’t raise it.',
		default: { enabled: true, threshold: 10, option: null }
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
	injector_no_pressure: {
		key: 'injector_no_pressure',
		group: 'injectors',
		title: 'An injector takes water with no pressure',
		sentence: 'Open an issue after {n} days taking water with no injection pressure',
		unit: 'days',
		min: 1,
		max: 30,
		help: 'At least 50 bbl a day with a daily average under 5 psi, or no pressure reading at all. Usually a gauge that is out or disconnected. Switch it off if some injectors take water on vacuum.',
		default: { enabled: true, threshold: 2, option: null }
	},
	injector_swing: {
		key: 'injector_swing',
		group: 'injectors',
		title: 'An injector drops or rises sharply',
		sentence: 'Open an issue when yesterday is more than {n}% below its lowest, or above its highest, day of the 7 before',
		unit: 'percent',
		min: 1,
		max: 90,
		help: 'Only injectors taking at least 100 bbl a day. When half or more of them drop together, it opens one issue for the water supply instead of one per injector.',
		default: { enabled: true, threshold: 10, option: null }
	},
	injector_meter_stuck: {
		key: 'injector_meter_stuck',
		group: 'injectors',
		title: 'An injector’s meter looks stuck',
		sentence: 'Open an issue when its meter shows the exact same volume {n} days in a row',
		unit: 'days',
		min: 2,
		max: 30,
		help: 'Amplified’s lease totals are the sum of these same meters, so a stuck meter can’t be checked against a separate total. An identical reading day after day is the sign that is available.',
		default: { enabled: true, threshold: 3, option: null }
	},
	record_day: {
		key: 'record_day',
		group: 'injectors',
		title: 'A record day',
		sentence: 'Open an issue when an injector, a property or the company injects its most water ever in a day',
		unit: null,
		min: 0,
		max: 0,
		help: 'Good news, not a problem: compared with up to three years of Amplified history. It clears by itself the next day.',
		default: { enabled: true, threshold: null, option: null }
	},
	water_drop: {
		key: 'water_drop',
		group: 'injectors',
		title: 'Total water injected drops',
		sentence: 'Open an issue when a day is more than {n}% below the 7-day average',
		unit: 'percent',
		min: 1,
		max: 90,
		help: 'Compares the latest report with the average of the 7 reports before it. One issue for all injectors together, so a water-supply outage doesn’t open one per well.',
		default: { enabled: true, threshold: 10, option: null }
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
	}
};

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
