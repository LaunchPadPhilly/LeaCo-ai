import type { IssueKind } from './conditions';

/** Words for issues, shared by the Issues page, the Overview and the activity log. */
export const KIND_LABEL: Record<IssueKind, string> = {
	SHUTDOWN: 'Shut down',
	LONG_SHUTDOWN: 'Long shut-down',
	IDLE: 'Idle',
	OFFLINE: 'Offline',
	TICKET: 'Open ticket',
	STUCK: 'Not taking water',
	WATER_DROP: 'Water drop',
	REPORT_LATE: 'Report late',
	UNDER_CAPACITY: 'Below its best',
	NO_VOLUME: 'No volume reading',
	BAD_GAUGE: 'Bad gauge',
	NOTE_CONFLICT: 'Running against note',
	STATUS_MISMATCH: 'Shut down but reporting',
	CASING_DROP: 'Casing pressure drop',
	NO_PRESSURE: 'No injection pressure',
	INJECTOR_SWING: 'Sharp change',
	METER_STUCK: 'Meter looks stuck',
	RECORD_DAY: 'Record day'
};

/** Kinds about injectors, for the Issues page's "Injectors" filter. */
export const INJECTOR_KINDS: ReadonlySet<IssueKind> = new Set([
	'STUCK',
	'UNDER_CAPACITY',
	'NO_VOLUME',
	'BAD_GAUGE',
	'CASING_DROP',
	'NO_PRESSURE',
	'INJECTOR_SWING',
	'METER_STUCK',
	'RECORD_DAY'
]);

/** Symbol shape for each kind (DESIGN.md → Status). */
export const KIND_GLYPH: Record<IssueKind, { mark: string; tone: 'danger' | 'warn' | 'offline'; shape: 'circle' | 'square' }> = {
	SHUTDOWN: { mark: '✕', tone: 'danger', shape: 'circle' },
	LONG_SHUTDOWN: { mark: '✕', tone: 'offline', shape: 'circle' },
	IDLE: { mark: '◐', tone: 'warn', shape: 'circle' },
	OFFLINE: { mark: '?', tone: 'offline', shape: 'circle' },
	TICKET: { mark: '!', tone: 'warn', shape: 'square' },
	STUCK: { mark: '✕', tone: 'danger', shape: 'square' },
	WATER_DROP: { mark: '▼', tone: 'danger', shape: 'square' },
	REPORT_LATE: { mark: '!', tone: 'warn', shape: 'square' },
	UNDER_CAPACITY: { mark: '▼', tone: 'warn', shape: 'square' },
	NO_VOLUME: { mark: '?', tone: 'offline', shape: 'square' },
	BAD_GAUGE: { mark: '?', tone: 'offline', shape: 'square' },
	NOTE_CONFLICT: { mark: '!', tone: 'danger', shape: 'circle' },
	STATUS_MISMATCH: { mark: '?', tone: 'warn', shape: 'circle' },
	CASING_DROP: { mark: '▼', tone: 'warn', shape: 'square' },
	NO_PRESSURE: { mark: '?', tone: 'offline', shape: 'square' },
	INJECTOR_SWING: { mark: '↕', tone: 'warn', shape: 'square' },
	METER_STUCK: { mark: '=', tone: 'offline', shape: 'square' },
	RECORD_DAY: { mark: '★', tone: 'offline', shape: 'square' }
};

export const STATUS_LABEL = {
	OPEN: 'Open',
	CONTRACTOR_SENT: 'Contractor sent',
	ARCHIVED: 'Archived',
	RESOLVED: 'Resolved'
} as const;

export const REASONS = [
	{ value: 'NORMAL_FOR_WELL', label: 'Normal for this well', hint: 'For example, idle on a timer' },
	{ value: 'NOT_URGENT', label: 'Not urgent: check on the next visit', hint: null },
	{ value: 'SCHEDULED', label: 'Already scheduled', hint: null },
	{ value: 'DATA_PROBLEM', label: 'Data problem, not a field problem', hint: 'For example, a sensor that’s offline' }
] as const;

export const REASON_LABEL: Record<(typeof REASONS)[number]['value'], string> = Object.fromEntries(REASONS.map((r) => [r.value, r.label])) as never;

/** "3 hours", "2 days": how long since a time. */
export function sinceText(iso: string, now = Date.now()): string {
	const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
	if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min`;
	const hours = Math.round(mins / 60);
	if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
	const days = Math.round(hours / 24);
	return `${days} days`;
}

export function dayText(isoDate: string): string {
	return new Date(`${isoDate.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
