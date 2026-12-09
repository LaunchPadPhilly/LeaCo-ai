import { opsFromAmplified } from '$lib/leaco/ops/fromAmplified';
import type { DashboardLoad } from '$lib/leaco/ops/live';
import { getLiveState, readLiveSnapshot } from './amplifiedSync';
import { loadLand } from './landLayers';
import { loadOpsData } from './opsData';

export type { DashboardLoad };

/**
 * Data for the LeaCo dashboard (the signed-in home page). Callers check sign-in first.
 *
 * - Local, with the private daily reports: the report view, plus the saved Amplified copy
 *   (the page refreshes it in the background when stale).
 * - No private files (UAT, production): everything from the Amplified API (production, water
 *   injected, wells running, injectors taking water), with public state records filling
 *   locations, and LeaCo's land layers from the Dropbox KMZs the document sync stores. The
 *   first request after a deploy waits for one Amplified pull.
 */
export async function loadDashboard(): Promise<DashboardLoad> {
	const result = await loadOpsData();
	if (result.status === 'ok') {
		// The report files hold the Winkler layers; the map files' land areas come from the database.
		const [live, { land, version }] = await Promise.all([readLiveSnapshot(), loadLand()]);
		return { state: 'ok', ops: { ...result.data, landAreas: land.landAreas }, reason: null, live, landVersion: version };
	}
	if (result.status === 'invalid') return { state: 'invalid', ops: null, reason: result.reason, live: await readLiveSnapshot() };

	const [live, { land, version }] = await Promise.all([getLiveState(), loadLand()]);
	const snapshot = live.status === 'ok' ? live.snapshot : live.status === 'error' ? live.snapshot : null;
	if (snapshot) return { state: 'ok', ops: opsFromAmplified(snapshot, land), reason: null, live, landVersion: version };
	return { state: 'missing', ops: null, reason: live.status === 'none' || live.status === 'error' ? live.reason : null, live };
}
