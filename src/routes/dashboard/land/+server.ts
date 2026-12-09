import { error, json } from '@sveltejs/kit';
import { loadLand } from '$lib/server/leaco/landLayers';
import type { RequestHandler } from './$types';

/**
 * LeaCo's land for an open dashboard or map page, which asks every minute. `?v=` is the version
 * the page already has: when it still matches, only the version comes back, so the land (all of
 * the map files' shapes) is downloaded only when something in Dropbox changed. Same access as
 * the dashboard: any signed-in user.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) throw error(401, 'Authentication required');
	const { land, version } = await loadLand();
	const same = url.searchParams.get('v') === version;
	return json({ version, land: same ? null : land }, { headers: { 'cache-control': 'no-store' } });
};
