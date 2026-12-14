import { error, redirect } from '@sveltejs/kit';
import { prisma } from '$lib/server/prisma';
import { canOpenAdmin } from '$lib/server/auth/guards';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	if (!locals.user) {
		throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname)}`);
	}

	// Anyone with the permission for at least one Admin screen; each screen and action checks its own.
	if (!canOpenAdmin(locals.user)) {
		await prisma.auditEvent
			.create({
				data: {
					actorId: locals.user.id,
					action: 'admin_access_denied',
					resource: 'AdminUI',
					metadata: { path: url.pathname }
				}
			})
			.catch(() => {});
		throw error(403, 'You don’t have permission to see Admin.');
	}

	return { user: { email: locals.user.email, displayName: locals.user.displayName } };
};
