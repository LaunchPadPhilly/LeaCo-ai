import '$lib/server/load-local-env';

import type { Handle, ServerInit } from '@sveltejs/kit';
import { sessionCookieName, getSessionUser } from '$lib/server/auth/session';
import { LIVE_STALE_MS } from '$lib/leaco/ops/live';
import { startAmplifiedSchedule } from '$lib/server/leaco/amplifiedSync';
import { startDocumentBriefs } from '$lib/server/leaco/documentBriefs';
import { warmLibrary } from '$lib/server/leaco/documentLibrary';
import { warmNotices } from '$lib/server/leaco/violationNotices';
import { refreshIssues } from '$lib/server/leaco/issues';
import { startMapSuggestSchedule } from '$lib/server/leaco/mapSuggest';
import { startPermitReading } from '$lib/server/leaco/wellPermits';
import { startWellTestReading } from '$lib/server/leaco/wellTests';

/**
 * Runs once per server process: start the 15-min Amplified refresh for the dashboard, and
 * check issues on the same beat (a minute later, so it reads the fresh copy). Issue durations
 * ("idle for 24 h") count from these checks as well as from page loads. Pressure-test and permit
 * files are read for the well page and the MIT and permit-pressure issue rules on the same beat, and Claude's map file suggestions for Admin → Map run every
 * 15 min, as do the short file descriptions under each file name on the Documents pages (all
 * only with ANTHROPIC_API_KEY).
 */
export const init: ServerInit = () => {
	startAmplifiedSchedule();
	startWellTestReading();
	startPermitReading();
	startMapSuggestSchedule();
	startDocumentBriefs();
	warmLibrary();
	warmNotices();
	setTimeout(() => {
		void refreshIssues();
		setInterval(() => void refreshIssues(), LIVE_STALE_MS).unref?.();
	}, 60_000).unref?.();
};

export const handle: Handle = async ({ event, resolve }) => {
	const token = event.cookies.get(sessionCookieName);
	event.locals.user = await getSessionUser(token);
	return resolve(event);
};
