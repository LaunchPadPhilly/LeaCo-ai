import { prisma } from '$lib/server/prisma';
import { PROTECTED_GROUP_ID, PROTECTED_PERMISSIONS } from './permissions';
import type { SitePermission } from '../../../../prisma/generated/prisma/enums.ts';

/**
 * Group changes (Admin → Groups), with the lockout guards of
 * docs/decisions/0002-group-based-access-control.md section 3. Each refusal is an audit event
 * (`protected_group_guard_blocked`); the database triggers from the add_group_permissions
 * migration refuse the same changes made by hand.
 */
export type GroupResult = { ok: true } | { ok: false; message: string };

const refuse = async (actorId: string, groupId: string, attempted: string, reason: string, message: string): Promise<GroupResult> => {
	await prisma.auditEvent.create({
		data: { actorId, action: 'protected_group_guard_blocked', resource: 'Group', resourceId: groupId, metadata: { attempted, reason } }
	});
	return { ok: false, message };
};

const groupAudit = (actorId: string, action: string, groupId: string, metadata: Record<string, string>) =>
	prisma.auditEvent.create({ data: { actorId, action, resource: 'Group', resourceId: groupId, metadata } });

/** A stable key from the name; a number is added if it's taken. */
async function freeSlug(name: string) {
	const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'group';
	for (let n = 1; n < 100; n++) {
		const slug = n === 1 ? base : `${base}_${n}`;
		if (!(await prisma.group.findUnique({ where: { slug }, select: { id: true } }))) return slug;
	}
	return `${base}_${Date.now()}`;
}

export async function createGroup(name: string, description: string | null, actorId: string) {
	const group = await prisma.group.create({ data: { slug: await freeSlug(name), name, description, createdBy: actorId } });
	await groupAudit(actorId, 'group_created', group.id, { slug: group.slug, name: group.name });
	return group;
}

export async function updateGroup(groupId: string, name: string, description: string | null, actorId: string): Promise<GroupResult> {
	const group = await prisma.group.findUnique({ where: { id: groupId } });
	if (!group) return { ok: false, message: 'That group no longer exists.' };
	await prisma.group.update({ where: { id: groupId }, data: { name, description } });
	await groupAudit(actorId, 'group_updated', groupId, { slug: group.slug, name });
	return { ok: true };
}

export async function deleteGroup(groupId: string, actorId: string): Promise<GroupResult> {
	const group = await prisma.group.findUnique({ where: { id: groupId } });
	if (!group) return { ok: false, message: 'That group no longer exists.' };
	if (group.isSystem) return refuse(actorId, groupId, 'delete_group', 'protected', `The ${group.name} group can’t be deleted.`);
	// Memberships and grants go with it (cascade); the audit trail keeps what it held.
	await prisma.$transaction([prisma.group.delete({ where: { id: groupId } }), groupAudit(actorId, 'group_deleted', groupId, { slug: group.slug })]);
	return { ok: true };
}

export async function setGroupPermission(groupId: string, permission: SitePermission, on: boolean, actorId: string): Promise<GroupResult> {
	const group = await prisma.group.findUnique({ where: { id: groupId } });
	if (!group) return { ok: false, message: 'That group no longer exists.' };
	if (!on && group.isSystem && PROTECTED_PERMISSIONS.includes(permission)) {
		return refuse(actorId, groupId, 'revoke_permission', permission, `The ${group.name} group always keeps Manage users and Manage groups, so someone can always fix access.`);
	}
	if (on) {
		await prisma.groupPermissionGrant.upsert({
			where: { groupId_permission: { groupId, permission } },
			create: { groupId, permission, grantedBy: actorId },
			update: { revokedAt: null, revokedBy: null, grantedBy: actorId, grantedAt: new Date() }
		});
	} else {
		await prisma.groupPermissionGrant.updateMany({ where: { groupId, permission, revokedAt: null }, data: { revokedAt: new Date(), revokedBy: actorId } });
	}
	await groupAudit(actorId, on ? 'group_permission_granted' : 'group_permission_revoked', groupId, { permission });
	return { ok: true };
}

export async function addGroupMember(groupId: string, userId: string, actorId: string): Promise<GroupResult> {
	const [group, user] = await Promise.all([
		prisma.group.findUnique({ where: { id: groupId } }),
		prisma.user.findUnique({ where: { id: userId }, select: { status: true } })
	]);
	if (!group) return { ok: false, message: 'That group no longer exists.' };
	if (!user || user.status === 'DISABLED') return { ok: false, message: 'That person isn’t a user here. Invite them first.' };
	await prisma.groupMembership.upsert({
		where: { userId_groupId: { userId, groupId } },
		create: { userId, groupId, addedBy: actorId },
		update: { removedAt: null, removedBy: null, addedBy: actorId, addedAt: new Date() }
	});
	await prisma.auditEvent.create({
		data: { actorId, action: 'group_member_added', resource: 'User', resourceId: userId, metadata: { groupId, groupSlug: group.slug } }
	});
	return { ok: true };
}

export async function removeGroupMember(groupId: string, userId: string, actorId: string): Promise<GroupResult> {
	const group = await prisma.group.findUnique({ where: { id: groupId } });
	if (!group) return { ok: false, message: 'That group no longer exists.' };
	if (group.isSystem && userId === actorId) {
		return refuse(actorId, groupId, 'remove_member', 'self', `You can’t remove yourself from the ${group.name} group. Ask another member.`);
	}
	// Race-safe: lock the group row, then count, so two removals at once can't both pass.
	const left = await prisma.$transaction(async (tx) => {
		await tx.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${groupId} FOR UPDATE`;
		const active = await tx.groupMembership.count({ where: { groupId, removedAt: null } });
		const isMember = await tx.groupMembership.count({ where: { groupId, userId, removedAt: null } });
		if (!isMember) return 'not_member' as const;
		if (group.isSystem && active <= 1) return 'last' as const;
		await tx.groupMembership.update({ where: { userId_groupId: { userId, groupId } }, data: { removedAt: new Date(), removedBy: actorId } });
		await tx.auditEvent.create({
			data: { actorId, action: 'group_member_removed', resource: 'User', resourceId: userId, metadata: { groupId, groupSlug: group.slug } }
		});
		return 'removed' as const;
	});
	if (left === 'last') return refuse(actorId, groupId, 'remove_member', 'last_member', `The ${group.name} group can’t be left with nobody in it.`);
	return { ok: true };
}

/** True when this person is the only active member of the protected group (they can't be removed from the site). */
export async function isLastProtectedMember(userId: string) {
	const members = await prisma.groupMembership.findMany({ where: { groupId: PROTECTED_GROUP_ID, removedAt: null }, select: { userId: true }, take: 2 });
	return members.length === 1 && members[0].userId === userId;
}

/**
 * Break-glass (ADR 0002, section 3 layer 3): when INITIAL_ADMIN_EMAIL signs in and the protected
 * group has nobody in it (a restore, a reset, a database seeded before the backfill), that person
 * joins it. Does nothing while the group has a member, except on that person's first-ever sign-in
 * (`firstLogin`), which has always made them an admin.
 */
export async function ensureBootstrapAdmin(userId: string, firstLogin = false) {
	const group = await prisma.group.findUnique({ where: { id: PROTECTED_GROUP_ID }, select: { id: true, slug: true } });
	if (!group) {
		console.error('[auth] The protected Admin group is missing; recreate it (Play 14).');
		return;
	}
	const active = await prisma.groupMembership.count({ where: { groupId: group.id, removedAt: null } });
	if (active > 0 && !firstLogin) return;
	await prisma.groupMembership.upsert({
		where: { userId_groupId: { userId, groupId: group.id } },
		create: { userId, groupId: group.id, addedBy: 'system:bootstrap' },
		update: { removedAt: null, removedBy: null, addedBy: 'system:bootstrap', addedAt: new Date() }
	});
	await prisma.auditEvent.create({
		data: {
			actorId: userId,
			action: active > 0 ? 'group_member_added' : 'bootstrap_admin_self_heal',
			resource: 'User',
			resourceId: userId,
			metadata: { groupId: group.id, groupSlug: group.slug }
		}
	});
}
