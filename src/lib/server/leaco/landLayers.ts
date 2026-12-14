import { createHash } from 'node:crypto';
import { landFromPlaces, NO_LAND, withoutProspects, type LandLayers, type PlaceRow } from '$lib/leaco/ops/landPlaces';
import { prisma } from '$lib/server/prisma';
import { mapProspects, mapSources } from '$lib/server/settings';

/**
 * LeaCo's land for the dashboard and map, read from the KMZ placemarks the scheduled Dropbox
 * document sync stores (Play 14 section L): the Winkler Ranch layers from every KMZ (by placemark
 * name), and the land areas (owned, surface use, leases, …) from the files named in Admin → Map.
 * Only files still in Dropbox count. Held in server memory and re-read when older than
 * READ_EVERY_MS, so a Dropbox change reaches the map within one sync plus this interval, and an
 * open page picks it up on its next check (/dashboard/land, every minute). A failed read keeps
 * the last good copy; with none, the map says the layers aren't loaded.
 *
 * Two copies are kept: everything (for admins, who see prospects) and the same without
 * possible acquisitions (everyone else). Each has its own version, so the two never share one.
 */
const READ_EVERY_MS = 5 * 60_000;

export type LandCopy = { land: LandLayers; version: string };
type Copies = { all: LandCopy; shared: LandCopy };
/** Who the land is for: `prospects` only for those allowed to see them (canSeeProspects). */
export type LandViewer = { prospects: boolean };

const EMPTY: LandCopy = { land: NO_LAND, version: 'none' };
const NONE: Copies = { all: EMPTY, shared: EMPTY };
let cached: { at: number; copies: Copies } | null = null;
let reading: Promise<Copies> | null = null;

/** Every stored placemark of the map files still in Dropbox, with its file (the map's raw input). */
export async function readPlaceRows(): Promise<PlaceRow[]> {
	const rows = await prisma.documentPlace.findMany({
		where: { document: { kind: 'KMZ', status: 'ACTIVE' } },
		select: {
			name: true,
			description: true,
			kmlFolder: true,
			geometryType: true,
			latitude: true,
			longitude: true,
			coordinates: true,
			document: { select: { path: true, modifiedAt: true } }
		}
	});
	return rows.map(({ document, ...p }) => ({ ...p, path: document.path, modifiedAt: document.modifiedAt }));
}

// A short fingerprint of what's drawn, so an open page only downloads the land when it changed.
const copyOf = (land: LandLayers): LandCopy => ({ land, version: createHash('sha1').update(JSON.stringify(land)).digest('hex').slice(0, 16) });

async function read(): Promise<Copies> {
	const [rows, sources, prospects] = await Promise.all([readPlaceRows(), mapSources(), mapProspects()]);
	const land = landFromPlaces(rows, sources, prospects);
	return { all: copyOf(land), shared: copyOf(withoutProspects(land)) };
}

/** The land for one viewer. With no viewer, the copy without prospects. */
export async function loadLand(viewer: LandViewer = { prospects: false }): Promise<LandCopy> {
	const pick = (c: Copies) => (viewer.prospects ? c.all : c.shared);
	if (cached && Date.now() - cached.at < READ_EVERY_MS) return pick(cached.copies);
	reading ??= read()
		.then((copies) => {
			cached = { at: Date.now(), copies };
			return copies;
		})
		.catch((err: unknown) => {
			console.error('[land] reading map places failed:', err instanceof Error ? err.message : 'unknown error');
			return cached?.copies ?? NONE;
		})
		.finally(() => {
			reading = null;
		});
	return pick(await reading);
}

export async function loadLandLayers(viewer?: LandViewer): Promise<LandLayers> {
	return (await loadLand(viewer)).land;
}

/** Drops the copy so the next request re-reads (after an admin changes the map's sources). */
export function forgetLand(): void {
	cached = null;
}
