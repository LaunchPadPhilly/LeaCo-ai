import { prisma } from '$lib/server/prisma';

/**
 * Removes a person's access to the site and the MCP server, at once and completely.
 *
 * The row is kept and marked DISABLED rather than deleted. A deleted row would let anyone on an
 * allowed Workspace domain sign straight back in and get a fresh account, and would orphan the
 * audit trail. DISABLED is refused at Google sign-in on every path and on every session lookup
 * (src/lib/server/auth/loginPolicy.ts, session.ts). Inviting the address again restores sign-in,
 * with no scopes until an admin grants them.
 *
 * One transaction: the account is either fully cut off or not touched.
 */
export async function removeUser(userId: string, actingUserId: string) {
	const now = new Date();
	await prisma.$transaction([
		prisma.user.update({ where: { id: userId }, data: { status: 'DISABLED' } }),
		// Signs them out of the site everywhere.
		prisma.authSession.deleteMany({ where: { userId } }),
		// Disconnects their AI apps: current tokens, the means to get new ones, and pending sign-ins.
		prisma.mcpAccessToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } }),
		prisma.mcpRefreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } }),
		prisma.mcpAuthorizationCode.deleteMany({ where: { userId, consumedAt: null } }),
		// Data access and the old admin role, so restoring the account later starts from nothing.
		prisma.mcpUserScopeGrant.updateMany({
			where: { userId, revokedAt: null },
			data: { revokedAt: now, revokedBy: actingUserId }
		}),
		prisma.userRole.deleteMany({ where: { userId } }),
		// Every group, so restoring the account later starts with no site permissions. The caller
		// refuses the last member of the Admin group first (a database trigger would also refuse).
		prisma.groupMembership.updateMany({ where: { userId, removedAt: null }, data: { removedAt: now, removedBy: actingUserId } }),
		prisma.auditEvent.create({
			data: { actorId: actingUserId, action: 'user_removed', resource: 'User', resourceId: userId }
		})
	]);
}
