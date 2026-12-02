import { isInjector } from './fromAmplified';
import { isOffline, type LiveSnapshot, type LiveWellDay } from './live';
import type { Period } from './period';
import { PROPERTIES } from './properties';
import { attention } from './summary';
import type { OpsAsset, OpsData } from './types';

/**
 * "Needs a contractor" (DESIGN.md → Layout, top of the Overview): one row per asset that needs
 * a visit, worst first. It joins two sources without mixing their numbers:
 *
 * - the selected period's daily-report view (`attention`): stuck injectors and down wells;
 * - Amplified's live snapshot: wells shut down right now, devices that stopped checking in,
 *   and open tickets.
 *
 * An asset appears once. Each row keeps where its problem came from, so the page can say so.
 */
export type NeedKind = 'shutdown' | 'stuck' | 'offline' | 'ticket';

export type NeedItem = {
	key: string;
	name: string;
	/** Property name, or null when the asset's area isn't known. */
	property: string | null;
	assetKind: 'well' | 'injector';
	kind: NeedKind;
	/** Short status word, e.g. "Shut down". */
	state: string;
	/** What's wrong, in a few words. */
	detail: string;
	/** Where it came from, e.g. "Amplified" or "Daily report Nov 24". */
	source: string;
	/** Present when the asset has a location, so Directions can be offered. */
	location: { lat: number; lon: number } | null;
};

const ORDER: Record<NeedKind, number> = { shutdown: 0, stuck: 1, offline: 2, ticket: 3 };

type NeedBase = Omit<NeedItem, 'kind' | 'state' | 'detail' | 'source'>;

function base(a: OpsAsset | null, key: string, name: string): NeedBase {
	return {
		key,
		name: a?.name ?? name,
		property: a ? PROPERTIES[a.area].name : null,
		assetKind: a?.kind ?? 'well',
		location: a && a.lat !== null && a.lon !== null ? { lat: a.lat, lon: a.lon } : null
	};
}

export function needsContractor(
	ops: OpsData,
	period: Period,
	live: LiveSnapshot | null,
	now: number,
	dayLabel: (i: number) => string
): NeedItem[] {
	const byKey = new Map<string, NeedItem>();
	const assetOf = (key: string) => ops.assets.find((a) => a.key === key) ?? null;
	const fromReports = ops.mode === 'reports';

	for (const item of attention(ops, period, null, dayLabel)) {
		if (item.severity !== 'high') continue;
		const a = item.asset;
		const stuck = a.kind === 'injector';
		byKey.set(a.key, {
			...base(a, a.key, a.name),
			kind: stuck ? 'stuck' : 'shutdown',
			state: stuck ? 'Not taking water' : 'Shut down',
			detail: item.text,
			source: fromReports || stuck ? `Daily report ${dayLabel(period.e)}` : 'Amplified'
		});
	}

	for (const w of live ? Object.values(live.wells) : []) {
		const a = assetOf(w.key);
		const existing = byKey.get(w.key);
		const offline = w.status !== null && isOffline(w, now);
		const runtime = w.runtimeYesterday === null ? null : `ran ${Math.round(w.runtimeYesterday)}% yesterday`;

		if (w.status === 'Shutdown' && !existing) {
			byKey.set(w.key, {
				...base(a, w.key, w.name),
				kind: 'shutdown',
				state: 'Shut down',
				detail: runtime ?? 'shut down right now',
				source: 'Amplified'
			});
		}
		if (offline) {
			const row = byKey.get(w.key);
			const note = 'device offline, status may be out of date';
			if (row) {
				row.kind = row.kind === 'shutdown' ? 'offline' : row.kind;
				row.detail = `${row.detail} · ${note}`;
			} else {
				byKey.set(w.key, { ...base(a, w.key, w.name), kind: 'offline', state: 'Offline', detail: note, source: 'Amplified' });
			}
		}
		for (const t of w.tickets) {
			const row = byKey.get(w.key);
			const text = `${t.title}${t.priority ? ` · ${t.priority}` : ''}`;
			if (row) row.detail = `${row.detail} · ticket: ${text}`;
			else byKey.set(w.key, { ...base(a, w.key, w.name), kind: 'ticket', state: 'Open ticket', detail: text, source: 'Amplified ticket' });
		}
	}

	return [...byKey.values()].sort((x, y) => ORDER[x.kind] - ORDER[y.kind] || x.name.localeCompare(y.name));
}

/** Issues people archived or sent a contractor to (src/lib/server/leaco/issues.ts → setAsideIssues). */
export type SetAside = { keys: string[]; archived: number; contractorSent: number };

const ISSUE_KIND: Record<NeedKind, string[]> = {
	shutdown: ['SHUTDOWN'],
	stuck: ['STUCK'],
	// An offline row is often a shut-down well whose device stopped checking in.
	offline: ['OFFLINE', 'SHUTDOWN'],
	ticket: ['TICKET']
};

/** Drop rows people have already dealt with on the Issues page. */
export function withoutSetAside(items: NeedItem[], setAside: SetAside | undefined): NeedItem[] {
	if (!setAside?.keys.length) return items;
	const keys = new Set(setAside.keys);
	return items.filter((i) => !ISSUE_KIND[i.kind].some((k) => keys.has(`${i.key}|${k}`)));
}

/** "3 wells down · 2 injectors not taking water · 1 open ticket", counting each row once. */
export function needsSummary(items: NeedItem[]): string {
	const n = (k: NeedKind) => items.filter((i) => i.kind === k).length;
	const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
	const parts = [
		n('shutdown') ? plural(n('shutdown'), 'well down', 'wells down') : null,
		n('stuck') ? plural(n('stuck'), 'injector not taking water', 'injectors not taking water') : null,
		n('offline') ? plural(n('offline'), 'device offline', 'devices offline') : null,
		n('ticket') ? plural(n('ticket'), 'open ticket', 'open tickets') : null
	].filter(Boolean);
	return parts.join(' · ');
}

/**
 * "Recent issues" (top of the Overview): wells and injectors that were working and have
 * stopped, newest stop first. Working means a reading above zero in Amplified's daily values
 * (runtime % for a producer, barrels for an injector). Tickets are left out: the well may
 * still be running. A row with no daily readings is left out, because nothing shows it
 * was working.
 *
 * It follows the Overview's picked day (`asOf`, YYYY-MM-DD):
 * - on the latest day (or with no `asOf`), it filters today's problem list (`items`);
 * - on an earlier day, it reads the daily values up to that day: an asset that read zero
 *   that day after working within the window. Today's status and tickets don't apply there.
 */
export type RecentWindow = 1 | 7;

export type RecentIssue = NeedItem & {
	lease: string | null;
	/** Last UTC day (YYYY-MM-DD) with a reading above zero, on or before the picked day. */
	lastWorking: string;
	/** That day's reading, e.g. 96 (%) or 1240 (bbl). */
	lastValue: number;
};

const DAY_MS = 86_400_000;
const dayBefore = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

/** The last day with a reading above zero, on or after `cutoff` and on or before `upTo`. */
function lastWorked(days: LiveWellDay[], upTo: string, cutoff: string): LiveWellDay | null {
	for (let i = days.length - 1; i >= 0; i--) {
		const d = days[i];
		if (d.day > upTo) continue;
		if (d.day < cutoff) return null;
		if (d.value !== null && d.value > 0) return d;
	}
	return null;
}

/** The latest day any well has a daily reading for. */
export function latestDailyDay(live: LiveSnapshot | null): string | null {
	let latest: string | null = null;
	for (const w of live ? Object.values(live.wells) : []) {
		const d = w.daily?.[w.daily.length - 1]?.day;
		if (d && (!latest || d > latest)) latest = d;
	}
	return latest;
}

export function recentIssues(
	items: NeedItem[],
	live: LiveSnapshot | null,
	window: RecentWindow,
	asOf: string | null = null,
	ops: OpsData | null = null,
	dayLabel: (day: string) => string = (d) => d
): RecentIssue[] {
	if (!live) return [];
	const latest = latestDailyDay(live);
	const past = asOf !== null && latest !== null && asOf < latest;
	const rows: RecentIssue[] = [];

	if (!past) {
		for (const item of items) {
			if (item.kind === 'ticket') continue;
			const w = live.wells[item.key];
			const days = w?.daily ?? [];
			if (!days.length) continue;
			const upTo = days[days.length - 1].day;
			const worked = lastWorked(days, upTo, dayBefore(upTo, window));
			if (!worked) continue;
			rows.push({ ...item, lease: w.leaseName, lastWorking: worked.day, lastValue: worked.value as number });
		}
	} else {
		for (const w of Object.values(live.wells)) {
			const days = w.daily ?? [];
			const that = days.find((d) => d.day === asOf);
			if (!that || that.value !== 0) continue;
			const worked = lastWorked(days, dayBefore(asOf, 1), dayBefore(asOf, window));
			if (!worked) continue;
			const a = ops?.assets.find((x) => x.key === w.key) ?? null;
			const b = base(a, w.key, w.name);
			const injector = a ? a.kind === 'injector' : isInjector(w);
			b.assetKind = injector ? 'injector' : 'well';
			rows.push({
				...b,
				kind: injector ? 'stuck' : 'shutdown',
				state: injector ? 'Not taking water' : 'Shut down',
				detail: injector ? `0 bbl on ${dayLabel(asOf)}` : `ran 0% on ${dayLabel(asOf)}`,
				source: 'Amplified daily values',
				lease: w.leaseName,
				lastWorking: worked.day,
				lastValue: worked.value as number
			});
		}
	}
	return rows.sort((a, b) => b.lastWorking.localeCompare(a.lastWorking) || ORDER[a.kind] - ORDER[b.kind] || a.name.localeCompare(b.name));
}
