import { prisma } from '$lib/server/prisma';

/**
 * Site-wide switches admins change on the Admin page (AppSetting rows). Read on each use, never
 * cached, so a change applies on the next request.
 */

/**
 * Twilio trial mode (Admin → Texting). A trial account accepts only a template name as the
 * message body, so with this on the Send panel offers one and sends it bare (twilio.ts). Turn it
 * off once the Twilio account is upgraded, or contractors get Twilio's sample text.
 */
const TEXTING_TRIAL = 'texting.trial';

export async function textingTrial(): Promise<boolean> {
	const row = await prisma.appSetting.findUnique({ where: { key: TEXTING_TRIAL } }).catch(() => null);
	return row?.value === 'true';
}

export async function setTextingTrial(on: boolean, actorId: string): Promise<void> {
	const value = on ? 'true' : 'false';
	await prisma.$transaction([
		prisma.appSetting.upsert({ where: { key: TEXTING_TRIAL }, create: { key: TEXTING_TRIAL, value, updatedById: actorId }, update: { value, updatedById: actorId } }),
		prisma.auditEvent.create({ data: { actorId, action: on ? 'texting_trial_on' : 'texting_trial_off', resource: 'AppSetting', resourceId: TEXTING_TRIAL } })
	]);
}

/**
 * The KMZ files (or Dropbox folders holding them) the map's land comes from (Admin → Map):
 * owned land, surface use agreements, leases and the rest, sorted by their KML folders
 * (src/lib/leaco/ops/landAreas.ts). Paths are relative to the synced Dropbox root. They name the
 * client's folders, so they live here, never in the repository. Empty: no map-file land.
 */
const MAP_SOURCES = 'map.sources';
export const MAP_SOURCES_MAX = 50;

/** A stored list of Dropbox paths; anything malformed reads as empty. */
async function pathList(key: string, max: number): Promise<string[]> {
	const row = await prisma.appSetting.findUnique({ where: { key } }).catch(() => null);
	if (!row) return [];
	try {
		const list: unknown = JSON.parse(row.value);
		return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string' && s.length > 0).slice(0, max) : [];
	} catch {
		return [];
	}
}

export async function mapSources(): Promise<string[]> {
	return pathList(MAP_SOURCES, MAP_SOURCES_MAX);
}

/** Saves the list (already cleaned by the caller) and records who changed it; the paths stay out of the audit row. */
export async function setMapSources(list: string[], actorId: string): Promise<void> {
	const value = JSON.stringify(list);
	await prisma.$transaction([
		prisma.appSetting.upsert({ where: { key: MAP_SOURCES }, create: { key: MAP_SOURCES, value, updatedById: actorId }, update: { value, updatedById: actorId } }),
		prisma.auditEvent.create({ data: { actorId, action: 'map_sources_set', resource: 'AppSetting', resourceId: MAP_SOURCES, metadata: { count: list.length } } })
	]);
}

/**
 * Map files an admin marked as prospects (Admin → Map): places LeaCo may buy, not land it holds.
 * Their shapes are drawn as possible acquisitions in the map's Prospects group, and only admins
 * are sent them (landLayers.ts). Exact file paths; like the sources, never in the repository.
 */
const MAP_PROSPECTS = 'map.prospects';
export const MAP_PROSPECTS_MAX = 200;

export async function mapProspects(): Promise<string[]> {
	return pathList(MAP_PROSPECTS, MAP_PROSPECTS_MAX);
}

/**
 * Marks one file as a prospect, or clears it, and records who did it. The audit row names the
 * stored document's id, never its path (paths can name the client's folders).
 */
export async function setMapProspect(path: string, documentId: string, on: boolean, actorId: string): Promise<void> {
	const list = await mapProspects();
	const others = list.filter((p) => p.toLowerCase() !== path.toLowerCase());
	const next = on ? [...others, path] : others;
	if (next.length > MAP_PROSPECTS_MAX) throw new Error('too many prospects');
	const value = JSON.stringify(next);
	await prisma.$transaction([
		prisma.appSetting.upsert({ where: { key: MAP_PROSPECTS }, create: { key: MAP_PROSPECTS, value, updatedById: actorId }, update: { value, updatedById: actorId } }),
		prisma.auditEvent.create({ data: { actorId, action: on ? 'map_prospect_marked' : 'map_prospect_cleared', resource: 'Document', resourceId: documentId } })
	]);
}
