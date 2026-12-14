import { isWinklerBoundaryName, landAreasFromPlaces, type AreaRow } from './landAreas';
import { landLayerOf, type LandFeature } from './mapFeatures';
import type { LandLayerId } from './layers';
import type { LonLat, OpsData, Polygon } from './types';

/**
 * LeaCo's land layers (Winkler Ranch boundary and planned features, Oncor, ONEOK) built from the
 * KMZ placemarks the Dropbox document sync stores (`DocumentPlace`). This is how UAT and
 * production get them: the files themselves are never committed. Pure, so it is unit-testable.
 */

export type LandLayers = Pick<OpsData, 'winklerBoundary' | 'winklerBoundaryLabel' | 'landFeatures' | 'landAreas'>;

export const NO_LAND: LandLayers = { winklerBoundary: [], winklerBoundaryLabel: null, landFeatures: {}, landAreas: [] };

/** One stored placemark part, with the Dropbox file it came from. */
export type PlaceRow = AreaRow & {
	name: string | null;
	description: string | null;
	geometryType: string;
	latitude: number;
	longitude: number;
	/** [lon, lat] vertices for lines and polygons; null for points. */
	coordinates: unknown;
	/** Path of the KMZ in the Dropbox folder. */
	path: string;
	modifiedAt: Date | string | null;
};

const isLonLat = (v: unknown): v is LonLat => Array.isArray(v) && v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]);
const vertices = (v: unknown): LonLat[] => (Array.isArray(v) ? v.filter(isLonLat).map(([x, y]) => [x, y] as LonLat) : []);

/** The same `src` the local starter kit gives LeaCo's ONEOK file, read from the Dropbox path. */
const sourceOf = (path: string) => (/(^|\/)one\s*ok/i.test(path) ? 'oneok' : undefined);
const isBoundary = isWinklerBoundaryName;

/**
 * Sorts placemarks into the map's land layers with the same name rules as the local files
 * (`landLayerOf`), merging the parts of one placemark (a pad's point and outline) into one
 * feature. When the same feature appears in more than one KMZ, the most recently modified file
 * wins, so an updated copy in Dropbox replaces the old one rather than drawing twice.
 */
export function landFromPlaces(rows: PlaceRow[], sources: string[] = [], prospects: string[] = []): LandLayers {
	const time = (r: PlaceRow) => (r.modifiedAt ? new Date(r.modifiedAt).getTime() : 0);
	const newestFirst = [...rows].sort((a, b) => time(b) - time(a) || a.path.localeCompare(b.path));

	const boundary: Polygon[] = [];
	let boundaryLabel: string | null = null;
	let boundaryPath: string | null = null;
	const features = new Map<string, { id: LandLayerId; path: string; feature: LandFeature }>();

	for (const r of newestFirst) {
		const name = r.name?.trim();
		if (!name) continue;
		const coords = vertices(r.coordinates);

		if (isBoundary(name)) {
			if (r.geometryType !== 'Polygon' || coords.length < 3) continue;
			boundaryPath ??= r.path;
			if (r.path !== boundaryPath) continue;
			boundaryLabel ??= name;
			boundary.push([coords]);
			continue;
		}

		const id = landLayerOf(name, sourceOf(r.path));
		if (!id) continue;
		const key = `${id}\u0000${name}`;
		let entry = features.get(key);
		if (!entry) {
			entry = { id, path: r.path, feature: { name, note: r.description ?? '', points: [], lines: [], polygons: [] } };
			features.set(key, entry);
		}
		if (entry.path !== r.path) continue;
		if (r.geometryType === 'Point') entry.feature.points.push([r.longitude, r.latitude]);
		else if (r.geometryType === 'LineString' && coords.length >= 2) entry.feature.lines.push(coords);
		else if (r.geometryType === 'Polygon' && coords.length >= 3) entry.feature.polygons.push([coords]);
	}

	const landFeatures: LandLayers['landFeatures'] = {};
	const byName = [...features.values()].sort((a, b) => a.feature.name.localeCompare(b.feature.name, 'en', { numeric: true }));
	for (const { id, feature } of byName) {
		if (feature.points.length || feature.lines.length || feature.polygons.length) (landFeatures[id] ??= []).push(feature);
	}
	return { winklerBoundary: boundary, winklerBoundaryLabel: boundaryLabel, landFeatures, landAreas: landAreasFromPlaces(rows, sources, prospects) };
}

/**
 * The land without possible acquisitions (files marked as prospects, or folders that say
 * "possible acquisition"): what everyone but admins is sent. Prospects are deals LeaCo hasn't
 * made, so they stay with the people who manage the map.
 */
export function withoutProspects(land: LandLayers): LandLayers {
	return land.landAreas.some((a) => a.kind === 'possible') ? { ...land, landAreas: land.landAreas.filter((a) => a.kind !== 'possible') } : land;
}

/**
 * A page's data with fresher land from the server (/dashboard/land). In Amplified mode the land
 * comes from the synced KMZs, so it is replaced, except the XRI supply area, which no KMZ holds
 * (committed, fromAmplified.ts) and is kept; in report mode the Winkler layers come from the
 * local files and only the map-file land areas are replaced.
 */
export function withLand(ops: OpsData, land: LandLayers | null): OpsData {
	if (!land) return ops;
	if (ops.mode !== 'amplified') return { ...ops, landAreas: land.landAreas };
	const supply = ops.landFeatures.supply;
	return { ...ops, ...land, landFeatures: supply ? { ...land.landFeatures, supply } : land.landFeatures };
}
