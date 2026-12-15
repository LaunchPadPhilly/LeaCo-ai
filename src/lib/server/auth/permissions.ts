import type { SitePermission } from '../../../../prisma/generated/prisma/enums.ts';

/**
 * The site permissions a group can hold (docs/decisions/0002-group-based-access-control.md),
 * in the order Admin → Groups shows them, with the words it uses. Site permissions are never
 * wire-mapped and never reach OAuth or MCP: data access is the separate McpScope grant.
 */
export const permissionInfo: Record<SitePermission, { label: string; help: string; section: PermissionSection }> = {
	CONTRACTORS_READ: { section: 'ops', label: 'See contractors', help: 'Contractors page: the contractor list and each one’s jobs, status and text history' },
	CONTRACTORS_MANAGE: { section: 'ops', label: 'Manage contractors', help: 'Contractors page: add, edit and remove contractors; Admin › Texting: Twilio trial mode' },
	CONTRACTORS_TEXT: { section: 'ops', label: 'Text contractors', help: 'Assign issues to a contractor on the Issues page and text them; pick the repair report' },
	ISSUES_MANAGE: { section: 'ops', label: 'Manage issues', help: 'Change an issue’s status; edit issue rules' },
	MAP_MANAGE: { section: 'ops', label: 'Manage the map', help: 'Admin › Map: add, take off and ignore map files; mark prospects' },
	PROSPECTS_READ: { section: 'ops', label: 'See prospects', help: 'Places LeaCo may buy, on the home page and the map' },
	USERS_MANAGE: { section: 'site', label: 'Manage users', help: 'Invite people, give them data access, remove them, sign them out of connected apps' },
	GROUPS_MANAGE: { section: 'site', label: 'Manage groups', help: 'Create groups, choose their permissions, add and remove members. This can give any permission.' },
	AGENTS_MANAGE: { section: 'site', label: 'Manage agents', help: 'Create and revoke agent tokens. A token can carry any data access.' },
	CLIENTS_MANAGE: { section: 'site', label: 'Manage connected apps', help: 'Turn MCP clients on and off' },
	ACTIVITY_READ: { section: 'site', label: 'Read activity log', help: 'Open Admin › Activity log' }
};

export type PermissionSection = 'ops' | 'site';
export const sectionLabel: Record<PermissionSection, string> = { ops: 'Day-to-day operations', site: 'Running the site' };

export const allPermissions = Object.keys(permissionInfo) as SitePermission[];

export function isSitePermission(value: unknown): value is SitePermission {
	return typeof value === 'string' && value in permissionInfo;
}

/**
 * Admin's screens and the permission each needs (a list: any one of them). Admin opens for anyone
 * holding at least one of these; the other permissions (issues, texting, prospects, seeing
 * contractors) act on other pages. Contractors have their own page, /contractors.
 */
export const SCREEN_PERMISSION = {
	users: 'USERS_MANAGE',
	groups: 'GROUPS_MANAGE',
	map: 'MAP_MANAGE',
	texting: 'CONTRACTORS_MANAGE',
	agents: 'AGENTS_MANAGE',
	clients: 'CLIENTS_MANAGE',
	activity: 'ACTIVITY_READ'
} as const satisfies Record<string, SitePermission | readonly SitePermission[]>;

export type AdminScreen = keyof typeof SCREEN_PERMISSION;

/** The permissions that open one screen. */
export const screenPermissions = (screen: AdminScreen): readonly SitePermission[] => [SCREEN_PERMISSION[screen]].flat();

export const ADMIN_PERMISSIONS: readonly SitePermission[] = [...new Set((Object.keys(SCREEN_PERMISSION) as AdminScreen[]).flatMap(screenPermissions))];

/** The protected group's id, seeded by the add_group_permissions migration. */
export const PROTECTED_GROUP_ID = 'grp_admin';

/** Permissions the protected group must always keep, or nobody could manage people or groups. */
export const PROTECTED_PERMISSIONS: readonly SitePermission[] = ['GROUPS_MANAGE', 'USERS_MANAGE'];
