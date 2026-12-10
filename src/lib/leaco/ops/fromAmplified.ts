import layers from '../reference/layers.json' with { type: 'json' };
import reference from '../reference/wells.json' with { type: 'json' };
import xriSupply from '../reference/xri-supply.json' with { type: 'json' };
import { NO_LAND, type LandLayers } from './landPlaces';
import { leaseArea, type LiveSnapshot, type LiveWell } from './live';
import type { LandFeature } from './mapFeatures';
import type { AreaDay, AreaKey, AssetDay, DayTotal, OpsAsset, OpsData, Polygon, Ring, LonLat } from './types';

/**
 * Dashboard data built from the live Amplified API plus public state records, for environments
 * without the private daily reports (UAT, production). The rule (owner, 2026-11-23): take
 * everything from the API; fill a field from public records where we have it; otherwise leave it
 * null so the page reports it as missing. Nothing is estimated.
 *
 * - Dates are the Amplified lease ledger's complete UTC days (last 30).
 * - Oil, produced water and water injected (total and by area) come from the lease ledger;
 *   a lease's water injected is the sum of its injectors.
 * - Wells running: producers whose measured runtime that day was above zero, of the producers
 *   with a reading that day. Injectors taking water: injectors that injected above zero, of
 *   the injectors with a reading that day. A day with no readings is null.
 * - Each producer's status is Amplified's current reading (`liveStatus`). Each injector's day is
 *   "taking water" above zero barrels, "idle" at zero, and no data without a reading; Amplified
 *   can't tell "stuck" (pressure but no flow) day by day, so that is never set here. An
 *   injector's daily pressure is its average injection_pressure over that UTC day.
 * - Location, API number, operator and land type come from NM OCD records, through the
 *   reviewed link in reference/wells.json. Unlinked wells have none: listed, not mapped.
 */
const SHOWN_DAYS = 30;
const AREAS: AreaKey[] = ['mlmu', 'eeu', 'rw'];

type Geometry = { type: string; coordinates: unknown };
const polygons = (g: Geometry): Polygon[] => (g.type === 'Polygon' ? [g.coordinates as Polygon] : (g.coordinates as Polygon[]));

/**
 * The XRI dedicated supply area: the agreement (Annex IV) names township T26S R37E, and the
 * township's outline is public BLM survey data (reference/xri-supply.json), so it can be drawn
 * where the local contract files aren't present. Same feature report mode draws (opsData.ts).
 */
export const XRI_SUPPLY: LandFeature[] = [
	{ name: 'XRI dedicated supply area', note: '', points: [], lines: [], polygons: polygons(xriSupply.geometry) }
];

/** Amplified lease names use spaces ("Myers Langlie Mattix Unit"); the area rule reads either form. */
const areaOfLease = (leaseName: string | null): AreaKey => leaseArea((leaseName ?? '').replace(/\s+/g, '_'));

export const isInjector = (w: Pick<LiveWell, 'customerAssetId' | 'name'>) => /-INJ$/i.test(w.customerAssetId) || /injector/i.test(w.name);

/** An injector's days lined up with `dates`, from its daily barrels and daily average injection pressure. */
function injectorDays(w: LiveWell, dates: string[]): AssetDay[] {
	const byDay = new Map((w.daily ?? []).map((d) => [d.day, d.value]));
	const psiByDay = new Map((w.pressureDaily ?? []).map((d) => [d.day, d.value]));
	return dates.map((day) => {
		const v = byDay.get(day) ?? null;
		return {
			status: v === null ? null : v > 0 ? 'take' : 'idle',
			volume: v,
			pressure: psiByDay.get(day) ?? null,
			volumeSource: v === null ? 'no-reading' : 'reading',
			groupedSmall: false,
			runtime: null,
			notes: []
		};
	});
}

/** [above zero, with a reading] across `wells` on `day`, or null when none has a reading. */
function countOn(wells: LiveWell[], day: string): [number, number] | null {
	let on = 0;
	let read = 0;
	for (const w of wells) {
		const v = w.daily?.find((d) => d.day === day)?.value;
		if (v === null || v === undefined) continue;
		read++;
		if (v > 0) on++;
	}
	return read ? [on, read] : null;
}

/** `land` is LeaCo's land layers from the synced Dropbox KMZs (server/leaco/landLayers.ts); none by default. */
export function opsFromAmplified(s: LiveSnapshot, land: LandLayers = NO_LAND): OpsData {
	const allDays = [...new Set(s.leases.flatMap((l) => l.days.map((d) => d.day)))].sort();
	const shown = allDays.slice(-SHOWN_DAYS);
	const dates = shown.length ? shown : [s.syncedAt.slice(0, 10)];
	const wellList = Object.values(s.wells);
	const producers = wellList.filter((w) => !isInjector(w));
	const injectors = wellList.filter(isInjector);

	const sumFor = (day: string, field: 'oil' | 'water' | 'injected', area?: AreaKey): number | null => {
		let sum = 0;
		let n = 0;
		for (const l of s.leases) {
			if (area && l.area !== area) continue;
			const v = l.days.find((d) => d.day === day)?.[field];
			if (v === null || v === undefined) continue;
			sum += v;
			n++;
		}
		return n ? sum : null;
	};
	/** 30-day oil ending on `day`, only when the ledger reaches back the full 30 days. */
	const oil30 = (day: string, area: AreaKey): number | null => {
		const i = allDays.indexOf(day);
		if (i < SHOWN_DAYS - 1) return null;
		let sum = 0;
		let n = 0;
		for (const d of allDays.slice(i - SHOWN_DAYS + 1, i + 1)) {
			const v = sumFor(d, 'oil', area);
			if (v !== null) (sum += v), n++;
		}
		return n ? sum : null;
	};

	const totals: DayTotal[] = dates.map((day) => ({
		water: shown.length ? sumFor(day, 'injected') : null,
		oil: shown.length ? sumFor(day, 'oil') : null,
		producedWater: shown.length ? sumFor(day, 'water') : null,
		injectorsTaking: shown.length ? countOn(injectors, day) : null,
		wellsRunning: shown.length ? countOn(producers, day) : null
	}));
	const areas = Object.fromEntries(
		AREAS.map((a) => [
			a,
			dates.map(
				(day): AreaDay => ({
					water: shown.length ? sumFor(day, 'injected', a) : null,
					oil: shown.length ? sumFor(day, 'oil', a) : null,
					oil30: shown.length ? oil30(day, a) : null,
					producedWater: shown.length ? sumFor(day, 'water', a) : null
				})
			)
		])
	) as Record<AreaKey, AreaDay[]>;

	const refByKey = new Map(reference.wells.map((w) => [w.key, w]));
	const assets: OpsAsset[] = Object.values(s.wells).map((w) => {
		const ref = w.link ? refByKey.get(w.key) : undefined;
		return {
			key: w.key,
			name: ref?.name ?? w.name,
			kind: (ref?.kind as OpsAsset['kind'] | undefined) ?? (isInjector(w) ? 'injector' : 'well'),
			area: (ref?.area as AreaKey | undefined) ?? areaOfLease(w.leaseName),
			lon: ref?.lon ?? null,
			lat: ref?.lat ?? null,
			api: ref?.api ?? null,
			stateName: ref?.stateName ?? null,
			operator: ref?.operator ?? null,
			landType: ref?.landType ?? null,
			amplifiedId: w.amplifiedId === null ? null : String(w.amplifiedId),
			customerId: w.customerAssetId,
			idNote: ref
				? w.linkNote
				: 'Not linked to a state well record, so its location, API number and operator are missing.',
			pumperNote: null,
			snapshotDate: null,
			runtimeLatest: w.runtimeYesterday === null ? null : `${Math.round(w.runtimeYesterday)}%`,
			runtime7: null,
			runtime13: null,
			controlMode: null,
			days: isInjector(w) && (w.daily?.length || w.pressureDaily?.length) ? injectorDays(w, dates) : [],
			liveStatus: w.status
		};
	});

	return {
		mode: 'amplified',
		dates,
		totals,
		areas,
		assets,
		hulls: layers.hulls as Record<AreaKey, Ring>,
		winklerBoundary: land.winklerBoundary,
		winklerBoundaryLabel: land.winklerBoundaryLabel,
		crawford: polygons(layers.crawford as Geometry),
		stateLine: layers.stateLine as LonLat[][],
		texas: polygons(layers.texas as Geometry),
		routes: layers.routes.map((r) => ({ from: r.a, to: r.b, miles: r.mi, via: r.via as [string, number][], lines: r.g as LonLat[][] })),
		roadGaps: layers.roadGaps.map((g) => ({ area: g.a, miles: g.mi, line: g.g as LonLat[] })),
		// LeaCo's own map files are never committed; these come from the Dropbox KMZs the sync stores.
		// The XRI supply area is a public township outline, committed (XRI_SUPPLY).
		landFeatures: { ...land.landFeatures, supply: XRI_SUPPLY },
		landAreas: land.landAreas,
		// Reconciliation checks a daily report's rows against its total; there are no reports here.
		reconciliation: {},
		source: 'Amplified Customer API (live) and NM OCD state well records (locations)'
	};
}

/** State-record wells Amplified has no usable link for (shown as "not in Amplified"). */
export function referenceNotInAmplified(s: LiveSnapshot): { key: string; name: string; reason: string }[] {
	return reference.wells
		.filter((w) => s.notLinked[w.key])
		.map((w) => ({ key: w.key, name: w.name, reason: s.notLinked[w.key] }));
}
