import type { Condition } from '$lib/leaco/issues/conditions';
import { completeDaysBefore } from '$lib/leaco/issues/conditions';
import { bestDay, recordId, recordUpdates, type RecordScope, type RecordSeries, type StoredRecord } from '$lib/leaco/issues/records';
import { isInjector } from '$lib/leaco/ops/fromAmplified';
import type { LiveLease, LiveSnapshot, LiveWellDay } from '$lib/leaco/ops/live';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import type { OpsData } from '$lib/leaco/ops/types';
import { prisma } from '$lib/server/prisma';
import { fetchInjectionHistory } from './amplifiedSync';

/**
 * Record days (issue rule record_day): keeps LeacoRecord current and returns the record-day
 * conditions for findConditions. Runs from refreshIssues with a fresh snapshot only.
 *
 * A series with no stored best is seeded once from Amplified's three years of daily volumes
 * (best day before yesterday), so the first run can't call an ordinary day a record. After a
 * failed seed, seeding waits an hour instead of retrying on every refresh.
 *
 * Returns null when the records could not be read (findConditions then leaves record-day issues
 * alone instead of resolving them).
 */
const SEED_RETRY_MS = 3_600_000;
let seedFailedAt = 0;

export async function recordConditions(live: LiveSnapshot, ops: OpsData | null, now: number): Promise<Condition[] | null> {
	try {
		const [yesterday] = completeDaysBefore(now, 1);
		const series = buildSeries(live.wells, live.leases, ops);
		const rows = await prisma.leacoRecord.findMany();
		const stored = new Map<string, StoredRecord>(rows.map((r) => [recordId({ scope: r.scope as RecordScope, key: r.key }), { scope: r.scope as RecordScope, key: r.key, bbl: r.bbl, day: r.day, prevBbl: r.prevBbl, prevDay: r.prevDay }]));

		const missing = series.filter((s) => !stored.has(recordId(s)));
		if (missing.length && now - seedFailedAt >= SEED_RETRY_MS) {
			try {
				const seeded = await seed(missing, live, yesterday);
				await prisma.leacoRecord.createMany({ data: seeded, skipDuplicates: true });
				for (const r of seeded) stored.set(recordId(r), r);
			} catch (err) {
				seedFailedAt = now;
				console.error('[records] seeding from Amplified history failed:', err instanceof Error ? err.message : 'unknown error');
			}
		}

		const { updates, hits } = recordUpdates(series, stored, yesterday);
		if (updates.length) {
			await prisma.$transaction(
				updates.map((u) =>
					prisma.leacoRecord.update({ where: { scope_key: { scope: u.scope, key: u.key } }, data: { bbl: u.bbl, day: u.day, prevBbl: u.prevBbl, prevDay: u.prevDay } })
				)
			);
		}
		return hits;
	} catch (err) {
		console.error('[records] failed:', err instanceof Error ? err.message : 'unknown error');
		return null;
	}
}

/** Injectors from the snapshot; properties and the company from the lease totals. */
function buildSeries(wells: LiveSnapshot['wells'], leases: LiveLease[], ops: OpsData | null): RecordSeries[] {
	const propertyOf = (key: string) => {
		const a = ops?.assets.find((x) => x.key === key);
		return a ? PROPERTIES[a.area].name : null;
	};
	const injectors: RecordSeries[] = Object.values(wells)
		.filter((w) => isInjector(w))
		.map((w) => ({ scope: 'injector', key: w.key, name: ops?.assets.find((a) => a.key === w.key)?.name ?? w.name, property: propertyOf(w.key), days: w.daily ?? [] }));
	return [...injectors, ...leaseSeries(leases)];
}

/** Sum a set of leases' water injected per day; a day no lease reported is left out. */
function sumDays(leases: LiveLease[]): LiveWellDay[] {
	const byDay = new Map<string, number>();
	for (const l of leases) for (const d of l.days) if (typeof d.injected === 'number') byDay.set(d.day, (byDay.get(d.day) ?? 0) + d.injected);
	return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, value }));
}

function leaseSeries(leases: LiveLease[]): RecordSeries[] {
	const areas = [...new Set(leases.map((l) => l.area))];
	return [
		...areas.map((area): RecordSeries => ({ scope: 'property', key: area, name: PROPERTIES[area].name, property: PROPERTIES[area].name, days: sumDays(leases.filter((l) => l.area === area)) })),
		{ scope: 'company', key: 'ALL', name: 'All injectors', property: null, days: sumDays(leases) }
	];
}

/** Best day before yesterday from history; a series with no history starts at 0 (never news). */
async function seed(missing: RecordSeries[], live: LiveSnapshot, yesterday: string): Promise<StoredRecord[]> {
	const idOf = new Map(Object.values(live.wells).map((w) => [w.key, w.customerAssetId]));
	const injectorIds = missing.filter((s) => s.scope === 'injector').map((s) => idOf.get(s.key)).filter((id): id is string => !!id);
	const history = await fetchInjectionHistory(injectorIds);
	const fromLeases = new Map(leaseSeries(history.leases).map((s) => [recordId(s), s.days]));
	return missing.map((s) => {
		const days = s.scope === 'injector' ? (history.injectors[idOf.get(s.key) ?? ''] ?? []) : (fromLeases.get(recordId(s)) ?? []);
		const best = bestDay(days.filter((d) => d.day < yesterday));
		return { scope: s.scope, key: s.key, bbl: best?.bbl ?? 0, day: best?.day ?? '0000-00-00', prevBbl: null, prevDay: null };
	});
}
