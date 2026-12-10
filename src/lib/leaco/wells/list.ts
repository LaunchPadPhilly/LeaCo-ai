import { agoText, checkInOf, isOffline, leaseArea, parseAmplifiedTime, type CheckInSource, type LiveSnapshot, type LiveWell } from '../ops/live';
import { injectorPeriod, INJECTOR_STATUS, wellStatus, WELL_STATUS, type StatusStyle } from '../ops/status';
import type { AreaKey, OpsAsset, OpsData } from '../ops/types';
import { KIND_LABEL } from '../issues/labels';
import type { IssueKind } from '../issues/conditions';

/**
 * The Wells page (and the well page's neighbours and mini map): one row per producing well and
 * injector, with its status, the latest complete day's runtime or water, its last check-in and
 * any open issue or ticket. Pure: no server imports. Nothing is estimated: a value no source
 * gave is null and reads "No data".
 */

/** What the list shows for an asset right now. */
export type WellState = 'run' | 'take' | 'idle' | 'iidle' | 'shut' | 'stuck' | 'off' | 'none';

type StateInfo = { word: string; tone: 'good' | 'water' | 'warn' | 'iwarn' | 'danger' | 'offline' | 'none'; rank: number; style: StatusStyle };

/** Lower rank = needs a look sooner. Symbols are the map's (DESIGN.md → Status). */
export const STATE: Record<WellState, StateInfo> = {
	shut: { word: 'Shut down', tone: 'danger', rank: 0, style: WELL_STATUS.down },
	stuck: { word: 'Not taking water', tone: 'danger', rank: 0, style: INJECTOR_STATUS.stuck },
	off: { word: 'Offline', tone: 'offline', rank: 1, style: { label: 'Offline', short: 'offline', color: '#6B7280', mark: 'fill' } },
	none: { word: 'No reading', tone: 'none', rank: 2, style: WELL_STATUS.nodata },
	idle: { word: 'Idle', tone: 'warn', rank: 4, style: WELL_STATUS.idle },
	iidle: { word: 'Idle', tone: 'iwarn', rank: 5, style: INJECTOR_STATUS.idle },
	run: { word: 'Running', tone: 'good', rank: 6, style: WELL_STATUS.run },
	take: { word: 'Taking water', tone: 'water', rank: 6, style: INJECTOR_STATUS.take }
};

/** The status filter chips. `null` = every state. */
export const STATE_SETS = {
	all: null,
	attention: ['shut', 'stuck', 'off', 'none'],
	stopped: ['shut', 'stuck'],
	offline: ['off'],
	none: ['none'],
	idle: ['idle', 'iidle'],
	running: ['run', 'take']
} as const satisfies Record<string, readonly WellState[] | null>;
export type StateSet = keyof typeof STATE_SETS;

export const inSet = (state: WellState, set: StateSet): boolean => {
	const s = STATE_SETS[set] as readonly WellState[] | null;
	return !s || s.includes(state);
};

export type WellNote = { text: string; kind: 'issue' | 'ticket' | 'dormant' };

/** Wells the dormant rule treats as off on purpose (dormantWells), and the rule's days. */
export type Dormant = { keys: ReadonlySet<string>; days: number };

export type WellRow = {
	key: string;
	name: string;
	kind: 'well' | 'injector';
	area: AreaKey;
	/** Amplified's lease name; null when Amplified has no copy of the asset. */
	lease: string | null;
	state: WellState;
	/** Latest complete day: runtime % (producer) or barrels injected (injector). */
	value: number | null;
	/** Last check-in as Amplified reports it (UTC); for an injector without one, see checkInOf. */
	checkIn: string | null;
	/** Where checkIn came from: the device itself, or (injectors) its casing sensor or pressure reading. */
	checkInSource: CheckInSource | null;
	note: WellNote | null;
	/** Off for at least this many days (the dormant rule), so its issues stay off the Issues page; else null. */
	dormantDays: number | null;
	lon: number | null;
	lat: number | null;
};

/** The open issue fields the list needs (a subset of the server's IssueRow). */
export type OpenIssue = { assetKey: string; kind: IssueKind; status: string; detail: string; firstSeenAt: string };

const DAY_MS = 86_400_000;

/** Same rule as the Amplified builder (kept here so the client bundle doesn't pull the reference JSON). */
const isInjector = (w: Pick<LiveWell, 'customerAssetId' | 'name'>) => /-INJ$/i.test(w.customerAssetId) || /injector/i.test(w.name);

export function openFor(firstSeenAt: string, now: number): string {
	const days = Math.floor((now - Date.parse(firstSeenAt)) / DAY_MS);
	return days < 1 ? 'under a day' : days === 1 ? '1 day' : `${days} days`;
}

function noteFor(key: string, live: LiveWell | null, issues: OpenIssue[], now: number, dormantDays: number | null): WellNote | null {
	const issue = issues.find((i) => i.assetKey === key && i.status === 'OPEN') ?? issues.find((i) => i.assetKey === key);
	if (issue) {
		const lead = issue.status === 'CONTRACTOR_SENT' ? 'Contractor sent' : `Issue open ${openFor(issue.firstSeenAt, now)}`;
		const label = KIND_LABEL[issue.kind];
		const said = issue.detail.toLowerCase().startsWith(label.toLowerCase());
		return { kind: 'issue', text: said ? `${lead} · ${issue.detail}` : `${lead} · ${label} · ${issue.detail}` };
	}
	const t = live?.tickets[0];
	// Off on purpose: its issues are kept off the Issues page, so say so here (and any ticket still open).
	if (dormantDays !== null) return { kind: 'dormant', text: `Off ${dormantDays}+ days${t ? ` · open ticket: ${t.title}` : ''}` };
	return t ? { kind: 'ticket', text: `Ticket · ${t.title}${t.priority ? ` · ${t.priority}` : ''}` } : null;
}

const fromLive = (s: LiveWell['status']): WellState | null => (s === 'Running' ? 'run' : s === 'Shutdown' ? 'shut' : s === 'Idle' ? 'idle' : null);

function stateOf(kind: 'well' | 'injector', asset: OpsAsset | null, live: LiveWell | null, value: number | null, now: number): WellState {
	if (live && live.status !== null && isOffline(live, now)) return 'off';
	if (kind === 'well') {
		const s = fromLive(live?.status ?? asset?.liveStatus ?? null);
		if (s) return s;
		if (asset?.days.length) {
			const last = asset.days.length - 1;
			const w = wellStatus(asset, { s: last, e: last });
			return w === 'run' ? 'run' : w === 'down' ? 'shut' : w === 'idle' ? 'idle' : 'none';
		}
		return 'none';
	}
	if (asset?.days.length) {
		const last = asset.days.length - 1;
		const s = injectorPeriod(asset, { s: last, e: last }).status;
		return s === 'take' ? 'take' : s === 'stuck' ? 'stuck' : s === 'idle' ? 'iidle' : 'none';
	}
	return value === null ? 'none' : value > 0 ? 'take' : 'iidle';
}

/** Every producing well and injector the dashboard knows, from either source. */
export function wellRows(ops: OpsData | null, live: LiveSnapshot | null, issues: OpenIssue[], now: number, dormant: Dormant | null = null): WellRow[] {
	const latest = ops?.dates.at(-1) ?? null;
	const assets = new Map((ops?.assets ?? []).map((a) => [a.key, a]));
	const keys = new Set([...assets.keys(), ...Object.keys(live?.wells ?? {})]);
	const rows: WellRow[] = [];
	for (const key of keys) {
		const asset = assets.get(key) ?? null;
		const w = live?.wells[key] ?? null;
		const kind = asset?.kind ?? (w && isInjector(w) ? 'injector' : 'well');
		const fromDaily = latest ? (w?.daily?.find((d) => d.day === latest)?.value ?? null) : null;
		const lastDay = asset?.days.at(-1);
		const check = checkInOf(w);
		const value = kind === 'injector' && lastDay ? (lastDay.volumeSource === 'reading' ? lastDay.volume : fromDaily) : fromDaily;
		rows.push({
			key,
			name: asset?.name ?? w?.name ?? key,
			kind,
			area: asset?.area ?? leaseArea((w?.leaseName ?? '').replace(/\s+/g, '_')),
			lease: w?.leaseName ?? null,
			state: stateOf(kind, asset, w, value, now),
			value,
			checkIn: check.at,
			checkInSource: check.source,
			note: noteFor(key, w, issues, now, dormant?.keys.has(key) ? dormant.days : null),
			dormantDays: dormant?.keys.has(key) ? dormant.days : null,
			lon: asset?.lon ?? null,
			lat: asset?.lat ?? null
		});
	}
	return rows;
}

export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en', { numeric: true });
export const byAttention = (a: Pick<WellRow, 'state' | 'name'>, b: Pick<WellRow, 'state' | 'name'>) => STATE[a.state].rank - STATE[b.state].rank || byName(a, b);

/** When a reading was taken: "16:29 UTC · 4 h ago" (a date instead of a time when it's older than today). */
export function readingTimeText(at: string | null | undefined, now: number): string {
	const t = parseAmplifiedTime(at ?? null);
	return t === null ? 'Reading time not sent' : `${checkInText(at!, now)} UTC · ${agoText(new Date(t).toISOString(), now)}`;
}

/** "07:40" for a check-in earlier today (UTC), "Nov 28" for an older one, "No data" without one. */
export function checkInText(lastConnection: string | null, now: number): string {
	const t = parseAmplifiedTime(lastConnection);
	if (t === null) return 'No data';
	const d = new Date(t);
	if (d.toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10)) return d.toISOString().slice(11, 16);
	return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
