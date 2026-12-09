import { PROPERTIES, PROPERTY_KEYS } from '../ops/properties';
import type { LiveSnapshot } from '../ops/live';

/**
 * Issues by location: property, then the Amplified lease the well sits on. Properties come
 * from PROPERTIES (in their usual order, land included, so a quiet property still shows), leases
 * from the live snapshot plus any lease an issue names. Issues tied to no property (whole-field
 * water drops, late reports) go under OTHER.
 */
export const OTHER = 'Across properties';
export const NO_LEASE = 'Lease not known';

export type Location = { property: string; land: boolean; leases: string[] };

export type Locatable = { assetKey: string; property: string | null; lease: string | null };

/** Every property and its leases, for the Locations list. */
export function locations(live: LiveSnapshot | null, issues: Locatable[]): Location[] {
	const byProperty = new Map<string, Set<string>>();
	for (const key of PROPERTY_KEYS) byProperty.set(PROPERTIES[key].name, new Set());
	for (const l of live?.leases ?? []) byProperty.get(PROPERTIES[l.area].name)?.add(l.name);
	for (const i of issues) {
		const p = propertyOf(i);
		if (!byProperty.has(p)) byProperty.set(p, new Set());
		byProperty.get(p)!.add(leaseOf(i));
	}
	const land = new Set(PROPERTY_KEYS.filter((k) => PROPERTIES[k].kind === 'land').map((k) => PROPERTIES[k].name));
	return [...byProperty.entries()].map(([property, leases]) => ({
		property,
		land: land.has(property),
		leases: [...leases].sort((a, b) => (a === NO_LEASE ? 1 : b === NO_LEASE ? -1 : a.localeCompare(b)))
	}));
}

export const propertyOf = (i: Locatable): string => i.property ?? OTHER;

/** The Amplified lease an issue's asset is on: a well's lease, a lease issue's own name, a tank's lease. */
export function issueLease(assetKey: string, live: Pick<LiveSnapshot, 'wells' | 'leases' | 'tanks'> | null): string | null {
	if (!live) return null;
	if (assetKey.startsWith('LEASE:')) return live.leases.find((l) => l.customerAssetId === assetKey.slice(6))?.name ?? null;
	if (assetKey.startsWith('TANK:')) return live.tanks?.find((t) => t.customerAssetId === assetKey.slice(5))?.leaseName ?? null;
	return live.wells[assetKey]?.leaseName ?? null;
}

/** Issues that aren't about one asset have no lease line of their own. */
export const leaseOf = (i: Locatable): string => i.lease ?? (i.assetKey === 'ALL' || i.assetKey === 'REPORTS' ? OTHER : NO_LEASE);

export type Group<T> = { property: string; leases: { lease: string; rows: T[] }[]; count: number };

/** Rows grouped by property then lease, in the Locations order; empty groups left out. */
export function groupByLocation<T extends Locatable>(rows: T[], order: Location[]): Group<T>[] {
	const groups: Group<T>[] = [];
	for (const loc of order) {
		const here = rows.filter((r) => propertyOf(r) === loc.property);
		if (!here.length) continue;
		const leases = loc.leases
			.map((lease) => ({ lease, rows: here.filter((r) => leaseOf(r) === lease) }))
			.filter((l) => l.rows.length);
		groups.push({ property: loc.property, leases, count: here.length });
	}
	return groups;
}
