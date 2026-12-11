import type { IssueKind } from '../issues/conditions';
import { KIND_LABEL } from '../issues/labels';
import { parsePriority, RULE_DEFS, TICKET_PRIORITIES, type RuleKey, type Rules } from '../issues/rules';
import type { LiveWell } from '../ops/live';
import type { Located } from '../ops/directions';

/**
 * What a contractor text is drafted from (Text contractor, Issues page). Only facts the
 * dashboard already holds: the issue, the rule that flagged it, and the well's last few complete
 * days. Nothing is estimated; a missing reading is said to be missing. Pure: no server imports.
 */
export type DispatchFacts = {
	well: string;
	wellKind: 'producing well' | 'injector' | null;
	property: string | null;
	lease: string | null;
	issue: string;
	detail: string;
	source: string;
	/** UTC date the condition was first seen. */
	firstSeen: string;
	/** The rule that flagged it, in words, with the threshold in force. */
	whyFlagged: string | null;
	/** Oldest first; complete UTC days only. */
	recent: { day: string; reading: string }[];
	location: Located | null;
};

/** Which rule opens each kind of issue. */
export const KIND_RULE: Record<IssueKind, RuleKey> = {
	SHUTDOWN: 'well_shutdown',
	IDLE: 'well_idle',
	OFFLINE: 'device_offline',
	TICKET: 'ticket',
	STUCK: 'injector_stuck',
	WATER_DROP: 'water_drop',
	REPORT_LATE: 'report_late',
	UNDER_CAPACITY: 'injector_under_capacity',
	NO_VOLUME: 'injector_no_volume',
	BAD_GAUGE: 'injector_bad_gauge',
	NOTE_CONFLICT: 'well_note_conflict',
	OIL_SPIKE: 'oil_spike',
	TANK_OVERFULL: 'tank_overfull',
	VIOLATION: 'violation_notice',
	MIT_DUE: 'mit_due',
	OVER_PERMIT: 'injector_over_permit'
};

const RECENT_DAYS = 3;

/** "Open an issue after it has been idle for {n} hours" → "The dashboard flags it after it has been idle for 24 hours". */
export function ruleSentence(kind: IssueKind, rules: Rules): string | null {
	const key = KIND_RULE[kind];
	const def = RULE_DEFS[key];
	const rule = rules[key];
	if (!def || !rule) return null;
	let s = def.sentence;
	if (s.includes('{n}')) {
		const n = rule.threshold ?? def.default.threshold;
		if (n == null) return null;
		// "after it has been shut down for 0 hours" reads as nonsense: say it plainly.
		s = n === 0 ? s.replace(/after it has been (.+?) for \{n\} hours/, 'as soon as it is $1') : s;
		s = s.replace('{n}', String(n));
	}
	if (s.includes('{option}')) {
		const option = parsePriority(rule.option ?? def.default.option);
		const label = TICKET_PRIORITIES.find((p) => p.value === option)?.label ?? option;
		s = option === 'any' ? s.replace('of priority {option}', 'of any priority') : s.replace('{option}', label);
	}
	return s.replace(/^Open an issue /, 'The dashboard flags it ');
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** The last few complete days for one well: runtime for a producer, water and pressure for an injector. */
export function recentReadings(live: Pick<LiveWell, 'daily' | 'pressureDaily'> | null, injector: boolean): DispatchFacts['recent'] {
	if (!live?.daily?.length) return [];
	const pressure = new Map((live.pressureDaily ?? []).map((d) => [d.day, d.value]));
	return live.daily.slice(-RECENT_DAYS).map((d) => {
		if (!injector) return { day: d.day, reading: d.value == null ? 'no runtime reading' : `ran ${num(d.value)}% of the day` };
		const water = d.value == null ? 'no volume reading' : `${num(d.value)} bbl injected`;
		const p = pressure.get(d.day);
		return { day: d.day, reading: p == null ? water : `${water}, average injection pressure ${num(p)} psi` };
	});
}

export type FactsInput = {
	issue: { kind: IssueKind; assetName: string; property: string | null; detail: string; source: string; firstSeenAt: string };
	lease: string | null;
	/** From the dashboard's asset list; null for a well only Amplified knows. */
	asset: { kind: 'well' | 'injector'; lat: number | null; lon: number | null } | null;
	live: Pick<LiveWell, 'daily' | 'pressureDaily'> | null;
	rules: Rules;
};

export function buildFacts({ issue, lease, asset, live, rules }: FactsInput): DispatchFacts {
	const injector = asset ? asset.kind === 'injector' : /-INJ\b/i.test(issue.assetName);
	return {
		well: issue.assetName,
		wellKind: asset ? (injector ? 'injector' : 'producing well') : injector ? 'injector' : null,
		property: issue.property,
		lease,
		issue: KIND_LABEL[issue.kind],
		detail: issue.detail,
		source: issue.source,
		firstSeen: issue.firstSeenAt.slice(0, 10),
		whyFlagged: ruleSentence(issue.kind, rules),
		recent: recentReadings(live, injector),
		location: asset && asset.lat != null && asset.lon != null ? { lat: asset.lat, lon: asset.lon } : null
	};
}
