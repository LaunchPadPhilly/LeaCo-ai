import { redirect } from '@sveltejs/kit';
import { reportDays } from '$lib/leaco/reportsCalendar';
import type { DailyReport } from '$lib/leaco/dailyReport';
import { loadDailyReports } from '$lib/server/leaco/dailyReports';
import { loadDropboxReports } from '$lib/server/leaco/dropboxReports';
import type { PageServerLoad } from './$types';

/**
 * Daily reports (direction A phase 3): which LeaCo Daily Reports are on hand, which are
 * missing, and which don't add up. Locally (report mode) they come from the private kit file;
 * deployed, from the Dropbox documents the sync stored. Numbers are shown as reported.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname)}`);

	let reports: DailyReport[] = [];
	let source: 'kit' | 'dropbox' = 'dropbox';
	let skipped: { name: string; reason: string }[] = [];
	let problem: string | null = null;

	const local = process.env.LEACO_KIT === 'off' ? ({ status: 'missing' } as const) : await loadDailyReports().catch(() => ({ status: 'missing' }) as const);
	if (local.status === 'ok') {
		reports = local.reports;
		source = 'kit';
	} else if (local.status === 'invalid') {
		problem = `The local report file couldn’t be read: ${local.reason}`;
	} else {
		const state = await loadDropboxReports();
		reports = state.reports;
		skipped = state.skipped;
		problem = state.error;
	}

	const days = reportDays(reports, Date.now());
	return { days: days.slice().reverse(), source, skipped, problem, reportCount: reports.length };
};
