import { redirect } from '@sveltejs/kit';
import { loadDashboard } from '$lib/server/leaco/dashboardLoad';
import { refreshIssues, setAsideIssues } from '$lib/server/leaco/issues';
import type { PageServerLoad } from './$types';

/** The full Map page (direction A phase 4). Same data as the Overview. */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`);
	const dashboard = await loadDashboard();
	const setAside = await refreshIssues(dashboard)
		.then(setAsideIssues)
		.catch(() => ({ keys: [] as string[], archived: 0, contractorSent: 0 }));
	return { dashboard, setAside };
};
