import type { LiveSnapshot } from '$lib/leaco/ops/live';
import type { RecordedStatus, StatusEvent } from '$lib/leaco/wells/history';
import { prisma } from '$lib/server/prisma';

/**
 * Well status history (direction A phase 3). Amplified keeps only the current status, so the
 * app records a row whenever a well's status differs from the last one recorded. Called from
 * refreshIssues with a fresh snapshot only, so a failed Amplified pull never writes anything.
 */
let last: Map<string, RecordedStatus> | null = null;

const recorded = (s: LiveSnapshot['wells'][string]['status']): RecordedStatus => s ?? 'None';

export async function recordStatuses(live: LiveSnapshot): Promise<number> {
	if (!last) {
		const rows = await prisma.$queryRaw<{ assetKey: string; status: string }[]>`
			SELECT DISTINCT ON ("assetKey") "assetKey", "status"
			FROM "LeacoStatusEvent"
			ORDER BY "assetKey", "observedAt" DESC`;
		last = new Map(rows.map((r) => [r.assetKey, r.status as RecordedStatus]));
	}
	const at = new Date(live.syncedAt);
	const changes = Object.values(live.wells)
		.map((w) => ({ assetKey: w.key, status: recorded(w.status) }))
		.filter((c) => last!.get(c.assetKey) !== c.status);
	if (!changes.length) return 0;
	await prisma.leacoStatusEvent.createMany({ data: changes.map((c) => ({ ...c, observedAt: at })) });
	for (const c of changes) last.set(c.assetKey, c.status);
	return changes.length;
}

/** Recorded changes for one well since `since`, plus the one in effect at `since`. */
export async function statusHistory(assetKey: string, since: Date): Promise<StatusEvent[]> {
	const [before, during] = await Promise.all([
		prisma.leacoStatusEvent.findFirst({ where: { assetKey, observedAt: { lt: since } }, orderBy: { observedAt: 'desc' } }),
		prisma.leacoStatusEvent.findMany({ where: { assetKey, observedAt: { gte: since } }, orderBy: { observedAt: 'asc' } })
	]);
	return [...(before ? [before] : []), ...during].map((e) => ({ status: e.status as RecordedStatus, observedAt: e.observedAt.toISOString() }));
}

/**
 * Asset key → when the dashboard first saw its current Shutdown status (ISO), for wells whose
 * latest recorded status is Shutdown. For the status-mismatch issue rule.
 */
export async function shutdownSince(): Promise<Record<string, string>> {
	const rows = await prisma.$queryRaw<{ assetKey: string; status: string; observedAt: Date }[]>`
		SELECT DISTINCT ON ("assetKey") "assetKey", "status", "observedAt"
		FROM "LeacoStatusEvent"
		ORDER BY "assetKey", "observedAt" DESC`;
	return Object.fromEntries(rows.filter((r) => r.status === 'Shutdown').map((r) => [r.assetKey, new Date(r.observedAt).toISOString()]));
}
