import type { AreaKey } from './types';

/**
 * Live data from the Amplified Customer API (docs/leaco/amplified-findings.md). In UAT and
 * production it is the dashboard's only operating source: production, water injected and the
 * day-by-day running and injecting counts all come from here.
 * A `Bad`-quality or missing value is null, never zero.
 */
export type LiveRunStatus = 'Running' | 'Shutdown' | 'Idle';

export type LiveTicket = {
	id: number | null;
	title: string;
	type: string | null;
	priority: string | null;
	status: string | null;
	created: string | null;
	assetName: string | null;
};

/**
 * How an Amplified well is tied to a public state record: confirmed in the ID worksheet,
 * probable (same lease and number, Amplified labels the kind differently), or none.
 */
export type LiveLink = 'confirmed' | 'probable' | null;

export type LiveWell = {
	/** Our asset key (e.g. EEU-21) when linked to a state record, else `AMP-<customer_asset_id>`. */
	key: string;
	customerAssetId: string;
	amplifiedId: number | null;
	/** Amplified's own name and lease for the asset. */
	name: string;
	leaseName: string | null;
	link: LiveLink;
	/** Why the link is only probable, when it is. */
	linkNote: string | null;
	status: LiveRunStatus | null;
	/** Runtime % for the previous calendar day, Central time (Amplified definition). */
	runtimeYesterday: number | null;
	/** Producers only: injectors report no tubing pressure (see injectionPressure). */
	tubingPressure: number | null;
	/**
	 * Producers: the well's casing_pressure tag. Injectors: the static_pressure of the
	 * stand-alone casing-head sensor meter (MLM-<n>-CHP) for the same well number.
	 */
	casingPressure: number | null;
	/** Injectors only: injection_pressure, psig (the same reading as tubing pressure on an injector). */
	injectionPressure?: number | null;
	/** Injectors only: when that injection_pressure reading was taken (UTC, as Amplified reports it). */
	injectionPressureAt?: string | null;
	/**
	 * When casingPressure was read (UTC, as Amplified reports it): the casing_pressure tag for a
	 * producer, the casing sensor's static_pressure for an injector.
	 */
	casingPressureAt?: string | null;
	/** Producers only: when tubingPressure was read (UTC). */
	tubingPressureAt?: string | null;
	/**
	 * Injectors only: the casing sensor's meter id when one is matched, 'none' when Amplified
	 * has no casing sensor for the well, 'unconfirmed' when a sensor probably belongs to it but
	 * the match is not confirmed (its reading is then not used). Absent for producers.
	 */
	casingSensor?: string | 'none' | 'unconfirmed';
	/** Injectors only: daily average injection pressure, psig, per complete UTC day (oldest first). */
	pressureDaily?: LiveWellDay[];
	/** Injectors only: the casing sensor's own last check-in (UTC, as Amplified reports it). */
	casingSensorLastConnection?: string | null;
	/** Last time the well's device checked in (UTC, as Amplified reports it). */
	lastConnection: string | null;
	tickets: LiveTicket[];
	/**
	 * One value per complete UTC day (oldest first): measured runtime % for a producer, barrels
	 * injected for an injector. A day Amplified reported nothing for is absent. Optional because
	 * snapshots saved before this field existed lack it.
	 */
	daily?: LiveWellDay[];
	/** The well's most recent pumper note, null when it has none. Undefined in older snapshots. */
	latestNote?: LiveNote | null;
};

export type LiveNote = { text: string; at: string | null; author: string | null };

export type LiveWellDay = { day: string; value: number | null };

/** `water` is the lease's produced water; `injected` is the sum of the lease's injectors. */
export type LiveLeaseDay = { day: string; oil: number | null; water: number | null; injected?: number | null };

export type LiveLease = {
	customerAssetId: string;
	name: string;
	area: AreaKey;
	/** Complete UTC days only (today's partial day is left out), oldest first. */
	days: LiveLeaseDay[];
};

/**
 * Today's UTC day so far. Amplified keeps a running total of water injected through the day
 * (it closes at UTC midnight); oil, produced water and runtime only exist once a day closes,
 * so they are not here. Never mixed into the complete days above.
 */
export type LiveToday = {
	day: string;
	/** When these totals were read (the sync time). */
	asOf: string;
	/** Sum over leases of today's running total; null when no lease reported today yet. */
	injected: number | null;
	/** [injectors above zero so far today, injectors with a reading today], or null. */
	injectorsTaking: [number, number] | null;
};

/**
 * A tank's latest gauge reading. Volume and capacity in bbl, levels in feet. Read for the
 * overfull-tank issue rule: a tank above its capacity is usually a gauge or tank-setup error,
 * and its lease's production figures are then suspect too.
 */
export type LiveTank = {
	customerAssetId: string;
	name: string;
	leaseName: string | null;
	/** The property of the lease the tank is on, when that lease is in the snapshot. */
	area: AreaKey | null;
	volume: number | null;
	capacity: number | null;
	levelFt: number | null;
	highLevelFt: number | null;
	lastConnection: string | null;
};

export type LiveSnapshot = {
	syncedAt: string;
	wells: Record<string, LiveWell>;
	leases: LiveLease[];
	/** Optional because snapshots saved before this field existed lack it. */
	today?: LiveToday | null;
	/** Every tank's latest reading. Undefined in older snapshots, or when the tank request failed. */
	tanks?: LiveTank[];
	/** State-record wells with no usable Amplified link, and why. */
	notLinked: Record<string, string>;
	/** Requests that failed for part of the data; the rest is still shown. */
	warnings: string[];
	/**
	 * UTC days whose injection-pressure daily averages have been read (all injectors at once).
	 * Carried from sync to sync so only new days are fetched; optional for older snapshots.
	 */
	pressureDaysRead?: string[];
};

export type LiveState =
	| { status: 'ok'; snapshot: LiveSnapshot }
	| { status: 'none'; reason: string }
	| { status: 'error'; reason: string; snapshot: LiveSnapshot | null };

/** What the signed-in home page loads for the dashboard. */
export type DashboardLoad = {
	state: 'ok' | 'missing' | 'invalid';
	ops: import('./types').OpsData | null;
	reason: string | null;
	live: LiveState;
	/** Fingerprint of the land drawn (server/leaco/landLayers.ts): an open page asks /dashboard/land whether it changed. */
	landVersion?: string;
};

export const LIVE_STALE_MS = 15 * 60_000;

export function minutesAgo(iso: string, now = Date.now()): number {
	return Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
}

export function agoText(iso: string, now = Date.now()): string {
	const m = minutesAgo(iso, now);
	if (m < 1) return 'just now';
	if (m < 60) return `${m} min ago`;
	const h = Math.round(m / 60);
	return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/**
 * Lease → area: MLMU and EEU are their own leases; everything else is the Rhodes & Wills group.
 * Accepts a lease's customer_asset_id (`MLM`, `EU` since Amplified's Nov 2026 ID scheme; the
 * older `Myers_Langlie_Mattix_Unit` style still works) or its name with spaces as underscores.
 */
export function leaseArea(customerAssetId: string): AreaKey {
	if (/^MLM$/i.test(customerAssetId) || /^Myers_Langlie_Mattix/i.test(customerAssetId)) return 'mlmu';
	if (/^EU$/i.test(customerAssetId) || /^East_Eumont/i.test(customerAssetId)) return 'eeu';
	return 'rw';
}

/** An Amplified day point as the sync reads it: `YYYY-MM-DD`, and null for Bad quality or a non-number. */
export type DayPoint = { day: string; value: number | null };

/**
 * A daily tag's points stamped at the start of their UTC day (`daily_water_injected`,
 * `daily_injected_volume`), as `{day, value}`. A point without a valid date is dropped; a Bad
 * or non-numeric value is null, never zero.
 */
export function dayPoints(values: { timestamp?: string | null; value?: unknown; quality?: string }[] | undefined): DayPoint[] {
	const out: DayPoint[] = [];
	for (const p of values ?? []) {
		const day = String(p.timestamp ?? '').slice(0, 10);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
		const v = p.value;
		out.push({ day, value: p.quality === 'Bad' || typeof v !== 'number' || !Number.isFinite(v) ? null : v });
	}
	return out;
}

/**
 * Today's running totals from the same responses the sync already reads: each lease's
 * `daily_water_injected` and each injector's `daily_injected_volume` point stamped today.
 */
export function todaySoFar(todayUtc: string, asOf: string, leases: DayPoint[][], injectors: DayPoint[][]): LiveToday {
	let total: number | null = null;
	for (const points of leases) {
		const v = points.find((p) => p.day === todayUtc)?.value;
		if (v === null || v === undefined) continue;
		total = (total ?? 0) + v;
	}
	let on = 0;
	let read = 0;
	for (const days of injectors) {
		const v = days.find((d) => d.day === todayUtc)?.value;
		if (v === null || v === undefined) continue;
		read++;
		if (v > 0) on++;
	}
	return { day: todayUtc, asOf, injected: total, injectorsTaking: read ? [on, read] : null };
}

/**
 * The partial day the page may show, or null. Only while it is still the current UTC day (a failed
 * sync, or the minutes after midnight, leave yesterday's total in the snapshot), only when the
 * selection ends on the latest complete day, and only once water has actually gone in today: a
 * zero right after midnight UTC means "not reported yet", which would read as an outage.
 */
export function todayToShow(today: LiveToday | null | undefined, now: number, selectionEndsOnLatest: boolean): LiveToday | null {
	if (!today || !selectionEndsOnLatest) return null;
	if (today.day !== new Date(now).toISOString().slice(0, 10)) return null;
	if (today.injected === null || today.injected <= 0) return null;
	const taking = today.injectorsTaking && today.injectorsTaking[0] > 0 ? today.injectorsTaking : null;
	return { ...today, injectorsTaking: taking };
}

/** A device that hasn't checked in for this long is reporting an old status. */
export const OFFLINE_AFTER_MS = 24 * 60 * 60_000;

/** Amplified timestamps are UTC without a zone, e.g. "2026-11-20 21:10:05". */
export function parseAmplifiedTime(t: string | null): number | null {
	if (!t) return null;
	const ms = Date.parse(`${t.trim().replace(' ', 'T')}Z`);
	return Number.isNaN(ms) ? null : ms;
}

export type CheckInSource = 'device' | 'casing sensor' | 'injection pressure';

/**
 * The well's last check-in for display. Amplified returns no last_connection for several MLM
 * injectors (71, 103, 141, 204, 244, 246 in Dec 2026). For those, use the newer of the casing
 * sensor's check-in and the latest injection-pressure reading, and name which it is. The
 * sensor is a separate device, so its check-in shows the site is reporting, not the injector.
 * Offline detection (isOffline, the OFFLINE issue) keeps using the device's own check-in.
 */
export function checkInOf(
	w: Pick<LiveWell, 'lastConnection' | 'casingSensorLastConnection' | 'injectionPressureAt'> | null | undefined
): { at: string | null; source: CheckInSource | null } {
	if (!w) return { at: null, source: null };
	if (parseAmplifiedTime(w.lastConnection) !== null) return { at: w.lastConnection, source: 'device' };
	const candidates = [
		{ at: w.casingSensorLastConnection ?? null, source: 'casing sensor' as const },
		{ at: w.injectionPressureAt ?? null, source: 'injection pressure' as const }
	]
		.map((c) => ({ ...c, t: parseAmplifiedTime(c.at) }))
		.filter((c): c is typeof c & { t: number } => c.t !== null)
		.sort((a, b) => b.t - a.t);
	return candidates.length ? { at: candidates[0].at, source: candidates[0].source } : { at: null, source: null };
}

/** True when the well's device last checked in more than a day before `now` (or never). */
export function isOffline(w: Pick<LiveWell, 'lastConnection'>, now = Date.now()): boolean {
	const t = parseAmplifiedTime(w.lastConnection);
	return t === null || now - t > OFFLINE_AFTER_MS;
}
