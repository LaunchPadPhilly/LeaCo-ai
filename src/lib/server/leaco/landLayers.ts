import { landFromPlaces, NO_LAND, type LandLayers } from '$lib/leaco/ops/landPlaces';
import { prisma } from '$lib/server/prisma';

/**
 * LeaCo's land layers for the deployed dashboard, read from the KMZ placemarks the scheduled
 * Dropbox document sync stores (every 15 min; Play 14 section L). Only files still in Dropbox
 * count. Held in server memory and re-read when older than READ_EVERY_MS, so a Dropbox change
 * reaches the map within one sync plus this interval. A failed read keeps the last good copy;
 * with none, the map says the layers aren't loaded.
 */
const READ_EVERY_MS = 5 * 60_000;

let cached: { at: number; land: LandLayers } | null = null;
let reading: Promise<LandLayers> | null = null;

async function read(): Promise<LandLayers> {
	const rows = await prisma.documentPlace.findMany({
		where: { document: { kind: 'KMZ', status: 'ACTIVE' } },
		select: {
			name: true,
			description: true,
			geometryType: true,
			latitude: true,
			longitude: true,
			coordinates: true,
			document: { select: { path: true, modifiedAt: true } }
		}
	});
	return landFromPlaces(rows.map(({ document, ...p }) => ({ ...p, path: document.path, modifiedAt: document.modifiedAt })));
}

export async function loadLandLayers(): Promise<LandLayers> {
	if (cached && Date.now() - cached.at < READ_EVERY_MS) return cached.land;
	reading ??= read()
		.then((land) => {
			cached = { at: Date.now(), land };
			return land;
		})
		.catch((err: unknown) => {
			console.error('[land] reading map places failed:', err instanceof Error ? err.message : 'unknown error');
			return cached?.land ?? NO_LAND;
		})
		.finally(() => {
			reading = null;
		});
	return reading;
}
