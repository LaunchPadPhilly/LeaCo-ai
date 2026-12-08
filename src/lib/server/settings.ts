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
