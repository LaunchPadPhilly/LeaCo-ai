import { error, redirect } from '@sveltejs/kit';
import { scopeToWireFormat } from '$lib/server/mcp/scopes';
import { ADMIN_PERMISSIONS } from './permissions';
import type { McpScope, SitePermission } from '../../../../prisma/generated/prisma/enums.ts';

/**
 * What the signed-in person may do on the site. Site permissions come only from groups: an active
 * membership in a group with an active grant (docs/decisions/0002-group-based-access-control.md).
 * The session reloads the person on every request (hooks.server.ts), so a change applies on
 * their next page load.
 */
export function hasPermission(user: App.Locals['user'], permission: SitePermission) {
	return Boolean(user?.groupMemberships.some((m) => m.group.permissionGrants.some((g) => g.permission === permission)));
}

/** Any of these permissions. */
export function hasSomePermission(user: App.Locals['user'], permissions: readonly SitePermission[]) {
	return permissions.some((p) => hasPermission(user, p));
}

/** The permission for at least one Admin screen: who may open /admin (each screen and action checks its own). */
export function canOpenAdmin(user: App.Locals['user']) {
	return hasSomePermission(user, ADMIN_PERMISSIONS);
}

/** Every site permission the person holds, deduplicated. */
export function permissionsOf(user: App.Locals['user']): SitePermission[] {
	return [...new Set(user?.groupMemberships.flatMap((m) => m.group.permissionGrants.map((g) => g.permission)) ?? [])];
}

export function hasGrantedScope(user: App.Locals['user'], scope: McpScope) {
	return Boolean(user?.mcpScopes.some((grant) => grant.scope === scope && grant.revokedAt === null));
}

/**
 * For browser-facing routes: send anonymous users to Google login, then bounce back. Signed-in
 * people without the permission get a 403 rather than a redirect loop.
 */
export function requirePermissionPage(user: App.Locals['user'], permission: SitePermission | readonly SitePermission[], returnTo: string) {
	if (!user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(returnTo)}`);
	if (!hasSomePermission(user, typeof permission === 'string' ? [permission] : permission)) throw error(403, 'You don’t have permission to see this page.');
	return user;
}

/** For actions and JSON endpoints: no redirects, just status codes. A list means any of them. */
export function requirePermissionApi(user: App.Locals['user'], permission: SitePermission | readonly SitePermission[]) {
	if (!user) throw error(401, 'Authentication required');
	if (!hasSomePermission(user, typeof permission === 'string' ? [permission] : permission)) throw error(403, 'You don’t have permission to do this.');
	return user;
}

/**
 * For pages gated on a granted MCP data scope rather than the admin role.
 *
 * Being an admin does NOT imply data access. Scopes are explicit, auditable, revocable
 * grants; the admin role only confers the ability to hand them out. An admin who has not
 * been granted a scope cannot read that scope's data — they must grant it to themselves
 * through /admin?screen=users, which leaves an AuditEvent behind. That trail is the whole point
 * of keeping scopes separate from roles, and an implicit admin bypass would erase it.
 */
export function requireScopePage(user: App.Locals['user'], scope: McpScope, returnTo: string) {
	if (!user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(returnTo)}`);
	if (!hasGrantedScope(user, scope)) {
		throw error(403, `This page requires the ${scopeToWireFormat(scope)} scope.`);
	}
	return user;
}

/** Who may change the map's land files (Admin → Map), preview a change and mark prospects. */
export const requireMapManagerApi = (user: App.Locals['user']) => requirePermissionApi(user, 'MAP_MANAGE');

/** Who sees the map's prospects (places LeaCo may buy). */
export const canSeeProspects = (user: App.Locals['user']) => hasPermission(user, 'PROSPECTS_READ');

/** Who sees contractor threads (texts and replies): anyone who can see contractors or text them. */
export const canSeeContractorThreads = (user: App.Locals['user']) => hasSomePermission(user, ['CONTRACTORS_READ', 'CONTRACTORS_TEXT']);
