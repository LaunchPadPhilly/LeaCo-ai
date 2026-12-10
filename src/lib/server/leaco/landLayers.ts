import { createHash } from 'node:crypto';
import { landFromPlaces, NO_LAND, type LandLayers, type PlaceRow } from '$lib/leaco/ops/landPlaces';
import { prisma } from '$lib/server/prisma';
import { mapSources } from '$lib/server/settings';

/**
 * LeaCo's land for the dashboard and map, read from the KMZ placemarks the scheduled Dropbox
 * document sync stores (Play 14 section L): the Winkler Ranch layers from every KMZ (by placemark
 * name), and the land areas (owned, surface use, leases, …) from the files named in Admin → Map.
 * Only files still in Dropbox count. Held in server memory and re-read when older than
 * READ_EVERY_MS, so a Dropbox change reaches the map within one sync plus this interval, and an
 * open page picks it up on its next check (/dashboard/land, every minute). A failed read keeps
 * the last good copy; with none, the map says the layers aren't loaded.
 */
const READ_EVERY_MS = 5 * 60_000;

export type LandCopy = { land: LandLayers; version: string };

const EMPTY: LandCopy = { land: NO_LAND, version: 'none' };
let cached: { at: number; copy: LandCopy } | null = null;
let reading: Promise<LandCopy> | null = null;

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

async function read(): Promise<LandCopy> {
	const [rows, sources] = await Promise.all([readPlaceRows(), mapSources()]);
	const land = landFromPlaces(rows, sources);
	// A short fingerprint of what's drawn, so an open page only downloads the land when it changed.
	const version = createHash('sha1').update(JSON.stringify(land)).digest('hex').slice(0, 16);
	return { land, version };
}

export async function loadLand(): Promise<LandCopy> {
	if (cached && Date.now() - cached.at < READ_EVERY_MS) return cached.copy;
	reading ??= read()
		.then((copy) => {
			cached = { at: Date.now(), copy };
			return copy;
		})
		.catch((err: unknown) => {
			console.error('[land] reading map places failed:', err instanceof Error ? err.message : 'unknown error');
			return cached?.copy ?? EMPTY;
		})
		.finally(() => {
			reading = null;
		});
	return reading;
}

export async function loadLandLayers(): Promise<LandLayers> {
	return (await loadLand()).land;
}

/** Drops the copy so the next request re-reads (after an admin changes the map's sources). */
export function forgetLand(): void {
	cached = null;
}
