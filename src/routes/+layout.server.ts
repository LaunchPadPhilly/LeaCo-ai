import { prisma } from '$lib/server/prisma';
import { unreadReplies } from '$lib/server/dispatch/jobs';
import type { LayoutServerLoad } from './$types';

/** Open issues for the header's Issues badge (DESIGN.md direction A). A database hiccup hides the badge, never the page. */
async function openIssueCount(): Promise<number | null> {
	try {
		return await prisma.leacoIssue.count({ where: { status: 'OPEN' } });
	} catch {
		return null;
	}
}

export const load: LayoutServerLoad = async ({ locals }) => {
	if (!locals.user) return { user: null, openIssues: null, newReplies: null };

	// Build the nav from granted scopes, not the admin role, so it mirrors exactly what
	// requireScopePage will allow — showing a link that 403s is worse than hiding it.
	// A domain page gated on a scope belongs here as `canRead<Thing>: activeScopes.has('…')`.
	const activeScopes = new Set(
		locals.user.mcpScopes.filter((grant) => grant.revokedAt === null).map((grant) => grant.scope)
	);

	const isAdmin = locals.user.roles.some((userRole) => userRole.role.name === 'ADMIN');
	return {
		user: {
			email: locals.user.email,
			displayName: locals.user.displayName,
			isAdmin,
			scopes: [...activeScopes]
		},
		openIssues: await openIssueCount(),
		// Contractor replies are admin-only, like the threads they come from.
		newReplies: isAdmin ? await unreadReplies().catch(() => null) : null
	};
};
