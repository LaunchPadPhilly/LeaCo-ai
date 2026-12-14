import { redirect } from '@sveltejs/kit';
import { canSeeProspects } from '$lib/server/auth/guards';
import { loadDashboard } from '$lib/server/leaco/dashboardLoad';
import { refreshIssues, setAsideIssues } from '$lib/server/leaco/issues';
import type { PageServerLoad } from './$types';

/** The full Map page (direction A phase 4). Same data as the Overview. */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`);
	const dashboard = await loadDashboard({ prospects: canSeeProspects(locals.user) });
	// The issue check runs in the background (it also runs every 15 min from `init`): the page
	// shows the stored issues straight away instead of waiting for it.
	void refreshIssues(dashboard);
	const setAside = await setAsideIssues()
		.catch(() => ({ keys: [] as string[], archived: 0, contractorSent: 0 }));
	return { dashboard, setAside };
};
