import { error, redirect } from '@sveltejs/kit';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import { injectorPeriod, wellStatus } from '$lib/leaco/ops/status';
import { dailyStatus, lastDays } from '$lib/leaco/wells/history';
import { isAdmin } from '$lib/server/auth/guards';
import { loadDashboard } from '$lib/server/leaco/dashboardLoad';
import { issuesForAsset, refreshIssues } from '$lib/server/leaco/issues';
import { statusHistory } from '$lib/server/leaco/statusHistory';
import type { PageServerLoad } from './$types';

/**
 * One well or injector (direction A phase 3): status, readings, history, issues, notes,
 * location and IDs. Everything comes from the same sources as the Overview; anything a
 * source doesn't give reads "No data".
 */
export const load: PageServerLoad = async ({ locals, params, url }) => {
	if (!locals.user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname)}`);
	const key = params.key;
	if (!/^[A-Za-z0-9_.#-]{1,120}$/.test(key)) throw error(404, 'No well with that ID');

	const dashboard = await loadDashboard();
	void refreshIssues(dashboard);
	const ops = dashboard.ops;
	const snap = dashboard.live.status === 'ok' ? dashboard.live.snapshot : dashboard.live.status === 'error' ? dashboard.live.snapshot : null;
	const asset = ops?.assets.find((a) => a.key === key) ?? null;
	const live = snap?.wells[key] ?? null;
	if (!asset && !live) throw error(404, 'No well or injector with that ID');

	// The whole history on hand: every day the dashboard has (30 in Amplified mode), at least 14.
	const now = Date.now();
	const shown = Math.max(14, ops?.dates.length ?? 0);
	const days = lastDays(shown, now);
	const [events, issues] = await Promise.all([
		statusHistory(key, new Date(Date.parse(`${days[0]}T00:00:00Z`))).catch(() => []),
		issuesForAsset(key).catch(() => [])
	]);

	// Day by day for every day on hand: the daily reports (report mode) or Amplified (injectors).
	const reportDays =
		ops && asset && asset.days.some((d) => d.status !== null || d.pressure !== null)
			? ops.dates.map((date, i) => {
					const p = { s: i, e: i };
					const day = asset.days[i];
					return {
						date,
						status: asset.kind === 'well' ? wellStatus(asset, p) : injectorPeriod(asset, p).status,
						volume: day?.volumeSource === 'reading' ? day.volume : null,
						pressure: day?.pressure ?? null
					};
				})
			: null;

	const area = asset?.area ?? null;
	const production =
		ops && area
			? ops.dates.map((date, i) => {
					const row = ops.areas[area][i];
					return { date, oil: row?.oil ?? null, producedWater: row?.producedWater ?? null, water: row?.water ?? null };
				})
			: null;

	const notes = asset
		? asset.days
				.map((d, i) => ({ date: ops!.dates[i], notes: d.notes }))
				.filter((d) => d.notes.length)
				.slice(-6)
				.reverse()
		: [];

	return {
		key,
		canChange: isAdmin(locals.user),
		syncedAt: snap?.syncedAt ?? null,
		mode: ops?.mode ?? null,
		asset: asset
			? {
					name: asset.name,
					kind: asset.kind,
					property: PROPERTIES[asset.area].name,
					area: asset.area,
					lat: asset.lat,
					lon: asset.lon,
					api: asset.api,
					stateName: asset.stateName,
					operator: asset.operator,
					landType: asset.landType,
					amplifiedId: asset.amplifiedId,
					customerId: asset.customerId,
					idNote: asset.idNote,
					pumperNote: asset.pumperNote
				}
			: null,
		live: live
			? {
					name: live.name,
					leaseName: live.leaseName,
					status: live.status,
					runtimeYesterday: live.runtimeYesterday,
					tubingPressure: live.tubingPressure,
					casingPressure: live.casingPressure,
					injectionPressure: live.injectionPressure ?? null,
					casingSensor: live.casingSensor,
					lastConnection: live.lastConnection,
					tickets: live.tickets,
					link: live.link,
					linkNote: live.linkNote,
					customerAssetId: live.customerAssetId,
					amplifiedId: live.amplifiedId
				}
			: null,
		notLinked: snap?.notLinked[key] ?? null,
		days,
		recorded: dailyStatus(events, days),
		reportDays,
		production,
		notes,
		issues
	};
};
