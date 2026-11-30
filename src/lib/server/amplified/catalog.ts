import { getAssets, getData } from './client.ts';
import type { AssetResult, AssetType } from './types.ts';

/**
 * The asset catalogue: every asset the API key can see, with the name, lease and map position
 * Amplified returns in each response's metadata, plus what LeaCo's ID scheme says it is.
 *
 * Since Nov 2026 Amplified uses LeaCo's customer_asset_id scheme, `<LEASE>-<NNN>-<KIND>`:
 *   PRD producer, INJ injector, OT oil tank, WT water tank, FM flow meter,
 *   CHP casing head pressure sensor (a meter on an injector), and the bare lease code for a lease
 *   (MLM, EU, RHODES, …). One asset (the MLM battery) still has its old ID.
 * The field (lease group of LeaCo's daily report) comes from the lease *name*, so it does not
 * depend on the ID format.
 *
 * Built from one LATEST request per 20 assets (~8 requests) and cached for 10 minutes.
 */

export type AssetKind =
	| 'producer'
	| 'injector'
	| 'battery'
	| 'well'
	| 'oil_tank'
	| 'water_tank'
	| 'tank'
	| 'flow_meter'
	| 'pressure_sensor'
	| 'meter'
	| 'lease';

export type CatalogAsset = {
	id: string;
	type: AssetType;
	kind: AssetKind;
	name: string;
	lease: string | null;
	field: string;
	amplifiedId: number | null;
	latitude: number | null;
	longitude: number | null;
};

/** Field ("lease group") of a lease name, as LeaCo's daily report groups leases. Specific Wills names first. */
const FIELDS: [RegExp, string][] = [
	[/myers\s*langlie\s*mattix/i, 'Myers Langlie Mattix'],
	[/east\s*eumont/i, 'East Eumont'],
	[/mr\.?\s*wills/i, 'Mr Wills Federal'],
	[/mary\s*e\.?\s*wills/i, 'Mary E Wills A Federal'],
	[/wills\s*federal/i, 'Wills Federal'],
	[/rhodes/i, 'Rhodes']
];

export const fieldNames = [...new Set(FIELDS.map(([, f]) => f))];

export function fieldOfLease(leaseName: string | null | undefined): string {
	const name = (leaseName ?? '').replace(/_/g, ' ');
	for (const [pattern, field] of FIELDS) if (pattern.test(name)) return field;
	return 'Other';
}

const SUFFIX_KIND: Record<string, AssetKind> = {
	PRD: 'producer',
	INJ: 'injector',
	OT: 'oil_tank',
	WT: 'water_tank',
	FM: 'flow_meter',
	CHP: 'pressure_sensor'
};

/** What an asset is, from its ID suffix; falls back to the asset type (and names, for the old-style IDs). */
export function kindOf(id: string, type: AssetType, name = ''): AssetKind {
	const suffix = /-([A-Z]+)$/i.exec(id)?.[1]?.toUpperCase();
	if (suffix && SUFFIX_KIND[suffix]) return SUFFIX_KIND[suffix];
	if (type === 'lease') return 'lease';
	if (type === 'tank') return 'tank';
	if (type === 'meter') return 'meter';
	if (/battery/i.test(id) || /battery/i.test(name)) return 'battery';
	if (/injector/i.test(id) || /injector/i.test(name)) return 'injector';
	return 'well';
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function toCatalogAsset(type: AssetType, id: string, result?: AssetResult): CatalogAsset {
	const m = result?.metadata;
	const name = m?.asset_name ?? id;
	const lease = type === 'lease' ? (m?.asset_name ?? id) : (m?.lease_name ?? null);
	return {
		id,
		type,
		kind: kindOf(id, type, name),
		name,
		lease,
		field: fieldOfLease(lease),
		amplifiedId: m?.amplified_id ?? null,
		latitude: num(m?.latitude),
		longitude: num(m?.longitude)
	};
}

/** A cheap LATEST tag per type, only to get each asset's metadata back. */
const PROBE_TAG: Record<AssetType, string> = {
	well: 'last_connection',
	tank: 'last_connection',
	meter: 'last_connection',
	lease: 'daily_oil_production'
};

const CATALOG_TTL_MS = 10 * 60_000;
let cache: { at: number; value: CatalogAsset[] } | undefined;
let pending: Promise<CatalogAsset[]> | undefined;

export async function getCatalog(): Promise<CatalogAsset[]> {
	if (cache && Date.now() - cache.at < CATALOG_TTL_MS) return cache.value;
	pending ??= buildCatalog().finally(() => (pending = undefined));
	return pending;
}

async function buildCatalog(): Promise<CatalogAsset[]> {
	const assets = await getAssets();
	const requested: { type: AssetType; id: string }[] = [
		...assets.wells.map((id) => ({ type: 'well' as const, id })),
		...assets.tanks.map((id) => ({ type: 'tank' as const, id })),
		...assets.leases.map((id) => ({ type: 'lease' as const, id })),
		...assets.meters.map((id) => ({ type: 'meter' as const, id }))
	];
	const results = requested.length
		? await getData({ assets: requested.map(({ type, id }) => ({ type, customer_asset_id: id, tags: [PROBE_TAG[type]] })) })
		: [];
	const byKey = new Map(results.map((r) => [r.metadata.customer_asset_id ?? '', r]));
	const value = requested.map(({ type, id }) => toCatalogAsset(type, id, byKey.get(id)));
	cache = { at: Date.now(), value };
	return value;
}

/** Catalogue lookups used by the analytics. */
export async function catalogIndex() {
	const all = await getCatalog();
	const byId = new Map(all.map((a) => [a.id, a]));
	const leaseField = new Map(all.filter((a) => a.type === 'lease').map((a) => [a.id, a.field]));
	return {
		all,
		byId,
		of: (type: AssetType) => all.filter((a) => a.type === type),
		leaseField: (id: string) => leaseField.get(id) ?? fieldOfLease(id)
	};
}

/** Fields the assets of a request belong to, for filters. */
export function inField(field: string | undefined) {
	return (a: CatalogAsset) => !field || a.field === field;
}

/** Short description of an asset for tool output. */
export function describe(a: CatalogAsset | undefined, id: string) {
	return a
		? { id, name: a.name, kind: a.kind, lease: a.lease, field: a.field }
		: { id, name: id, kind: null, lease: null, field: null };
}
