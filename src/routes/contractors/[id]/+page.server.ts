import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { canSeeContractorThreads, hasPermission, requirePermissionPage } from '$lib/server/auth/guards';
import { contractorDetail } from '$lib/server/dispatch/jobs';
import type { PageServerLoad } from './$types';

/**
 * One contractor (Contractors → a name): status and current jobs, every job and how it
 * ended, and their texts across all jobs. Opens for See or Manage contractors, like the list; the
 * texts and photos need See or Text contractors (canSeeContractorThreads), as on the Issues page.
 * Read-only: nothing here marks a reply as seen.
 */
export const load: PageServerLoad = async ({ params, locals, url }) => {
	requirePermissionPage(locals.user, ['CONTRACTORS_READ', 'CONTRACTORS_MANAGE'], url.pathname);
	if (!z.string().min(1).max(64).safeParse(params.id).success) throw error(404, 'No such contractor');
	const canReadTexts = canSeeContractorThreads(locals.user);
	const detail = await contractorDetail(params.id, canReadTexts);
	if (!detail) throw error(404, 'No such contractor');
	return { ...detail, canReadTexts, canManage: hasPermission(locals.user, 'CONTRACTORS_MANAGE'), now: Date.now() };
};
