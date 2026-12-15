import { error, fail, redirect } from '@sveltejs/kit';
import { prisma } from '$lib/server/prisma';
import { scopeToWireFormat } from '$lib/server/mcp/scopes';
import { deriveAccountStatus } from '$lib/server/userStatus';
import { removeUser } from '$lib/server/userRemoval';
import { requirePermissionApi, requirePermissionPage } from '$lib/server/auth/guards';
import { isLastProtectedMember } from '$lib/server/auth/groups';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	requirePermissionPage(locals.user, 'USERS_MANAGE', url.pathname);
	const user = await prisma.user.findUnique({
		where: { id: params.id },
		include: {
			groupMemberships: { where: { removedAt: null }, include: { group: { select: { id: true, name: true } } } },
			mcpScopes: { orderBy: { grantedAt: 'desc' } },
			mcpTokens: {
				where: { revokedAt: null, expiresAt: { gt: new Date() } },
				orderBy: { createdAt: 'desc' },
				include: { client: { select: { clientId: true, clientName: true } } }
			}
		}
	});
	if (!user) throw error(404, 'User not found');

	const [auditEvents, hasValidSession] = await Promise.all([
		prisma.auditEvent.findMany({
			where: { resourceId: user.id, resource: 'User' },
			orderBy: { createdAt: 'desc' },
			take: 25
		}),
		prisma.authSession.findFirst({ where: { userId: user.id, expiresAt: { gt: new Date() } }, select: { id: true } })
	]);

	return {
		user: {
			id: user.id,
			email: user.email,
			displayName: user.displayName,
			status: deriveAccountStatus(user.status, Boolean(hasValidSession)),
			lastLoginAt: user.lastLoginAt,
			groups: user.groupMemberships.map((m) => ({ id: m.group.id, name: m.group.name })),
			isSelf: locals.user?.id === user.id
		},
		scopeHistory: user.mcpScopes.map((grant) => ({
			scope: scopeToWireFormat(grant.scope),
			grantedAt: grant.grantedAt,
			grantedBy: grant.grantedBy,
			revokedAt: grant.revokedAt,
			revokedBy: grant.revokedBy
		})),
		activeTokens: user.mcpTokens.map((token) => ({
			id: token.id,
			clientName: token.client.clientName ?? token.client.clientId,
			scope: token.scope.map(scopeToWireFormat),
			createdAt: token.createdAt,
			expiresAt: token.expiresAt,
			lastUsedAt: token.lastUsedAt
		})),
		auditEvents: auditEvents.map((event) => ({
			id: event.id,
			action: event.action,
			createdAt: event.createdAt,
			metadata: event.metadata
		}))
	};
};

export const actions: Actions = {
	revokeToken: async ({ request, locals, params }) => {
		const actingUserId = requireUserManager(locals);
		const data = await request.formData();
		const tokenId = data.get('tokenId');
		if (typeof tokenId !== 'string' || !tokenId) throw error(400, 'tokenId is required');

		await prisma.mcpAccessToken.updateMany({
			where: { id: tokenId, userId: params.id, revokedAt: null },
			data: { revokedAt: new Date() }
		});
		await prisma.auditEvent.create({
			data: {
				actorId: actingUserId,
				action: 'mcp_token_revoked',
				resource: 'User',
				resourceId: params.id,
				metadata: { tokenId }
			}
		});

		return { success: true };
	},

	revokeAllTokens: async ({ locals, params }) => {
		const actingUserId = requireUserManager(locals);

		const revoked = await prisma.mcpAccessToken.updateMany({
			where: { userId: params.id, revokedAt: null },
			data: { revokedAt: new Date() }
		});
		await prisma.mcpRefreshToken.updateMany({
			where: { userId: params.id, revokedAt: null },
			data: { revokedAt: new Date() }
		});
		await prisma.auditEvent.create({
			data: {
				actorId: actingUserId,
				action: 'mcp_all_tokens_revoked',
				resource: 'User',
				resourceId: params.id,
				metadata: { accessTokensRevoked: String(revoked.count) }
			}
		});

		return { success: true };
	},

	removeUser: async ({ locals, params }) => {
		const actingUserId = requireUserManager(locals);
		// Never yourself, which also means the site can never be left with no admin.
		if (params.id === actingUserId) return fail(400, { message: 'You cannot remove yourself.' });
		// The Admin group must keep someone (ADR 0002); a database trigger refuses it too.
		if (await isLastProtectedMember(params.id)) return fail(400, { message: 'This is the only person in the Admin group. Add someone else to Admin first.' });

		const user = await prisma.user.findUnique({ where: { id: params.id }, select: { status: true } });
		if (!user) throw error(404, 'User not found');
		if (user.status !== 'DISABLED') await removeUser(params.id, actingUserId);

		throw redirect(303, '/admin?screen=users');
	}
};

function requireUserManager(locals: App.Locals) {
	return requirePermissionApi(locals.user, 'USERS_MANAGE').id;
}
