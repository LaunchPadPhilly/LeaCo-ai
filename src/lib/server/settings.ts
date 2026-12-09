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

export async function mapSources(): Promise<string[]> {
	const row = await prisma.appSetting.findUnique({ where: { key: MAP_SOURCES } }).catch(() => null);
	if (!row) return [];
	try {
		const list: unknown = JSON.parse(row.value);
		return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string' && s.length > 0).slice(0, MAP_SOURCES_MAX) : [];
	} catch {
		return [];
	}
}

/** Saves the list (already cleaned by the caller) and records who changed it; the paths stay out of the audit row. */
export async function setMapSources(list: string[], actorId: string): Promise<void> {
	const value = JSON.stringify(list);
	await prisma.$transaction([
		prisma.appSetting.upsert({ where: { key: MAP_SOURCES }, create: { key: MAP_SOURCES, value, updatedById: actorId }, update: { value, updatedById: actorId } }),
		prisma.auditEvent.create({ data: { actorId, action: 'map_sources_set', resource: 'AppSetting', resourceId: MAP_SOURCES, metadata: { count: list.length } } })
	]);
}
