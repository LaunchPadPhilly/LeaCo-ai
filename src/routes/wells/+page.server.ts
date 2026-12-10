import { redirect } from '@sveltejs/kit';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import { wellRows } from '$lib/leaco/wells/list';
import { loadDashboard } from '$lib/server/leaco/dashboardLoad';
import { dormantNow, listIssues, refreshIssues } from '$lib/server/leaco/issues';
import type { PageServerLoad } from './$types';

/**
 * Wells (direction A, "Wells" artboard): every producing well and injector, grouped by
 * property, with its status, the latest complete day's runtime or water, its last check-in
 * and any open issue or ticket. Same sources as the Overview; filtering happens in the page.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname)}`);

	const dashboard = await loadDashboard();
	void refreshIssues(dashboard);
	const snap = dashboard.live.status === 'ok' || dashboard.live.status === 'error' ? dashboard.live.snapshot : null;
	const issues = await listIssues()
		.then((r) => r.issues.filter((i) => i.visible && (i.status === 'OPEN' || i.status === 'CONTRACTOR_SENT')))
		.catch(() => []);
	const now = Date.now();
	const dormant = await dormantNow(snap, now).catch(() => null);

	return {
		now,
		rows: wellRows(dashboard.ops, snap, issues, now, dormant).map(({ lon: _lon, lat: _lat, ...r }) => r),
		latestDay: dashboard.ops?.dates.at(-1) ?? null,
		syncedAt: snap?.syncedAt ?? null,
		liveProblem: dashboard.live.status === 'error' ? 'Amplified couldn’t be reached; showing the last copy.' : null,
		properties: (['mlmu', 'eeu', 'rw'] as const).map((key) => ({ key, name: PROPERTIES[key].name })),
		problem: dashboard.state === 'ok' ? null : (dashboard.reason ?? 'No well data is available yet.')
	};
};
