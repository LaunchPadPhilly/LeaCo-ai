import { error, fail } from '@sveltejs/kit';
import { prisma } from '$lib/server/prisma';
import { hasPermission, hasSomePermission, requireMapManagerApi, requirePermissionApi } from '$lib/server/auth/guards';
import { SCREEN_PERMISSION, allPermissions, isSitePermission, permissionInfo, screenPermissions, sectionLabel, type AdminScreen } from '$lib/server/auth/permissions';
import { addGroupMember, createGroup, deleteGroup, removeGroupMember, setGroupPermission, updateGroup } from '$lib/server/auth/groups';
import { createAgentToken } from '$lib/server/mcp/agentTokens';
import { allScopes, isMcpScope, scopeToWireFormat } from '$lib/server/mcp/scopes';
import { sendInviteEmail } from '$lib/server/email';
import { deriveAccountStatus } from '$lib/server/userStatus';
import { MAP_PROSPECTS_MAX, MAP_SOURCES_MAX, mapProspects, mapSources, setMapProspect, setMapSources, setTextingTrial, textingTrial } from '$lib/server/settings';
import { forgetLand, loadLand } from '$lib/server/leaco/landLayers';
import { inSources, isProspect } from '$lib/leaco/ops/landAreas';
import { fileVersion } from '$lib/leaco/ops/mapSuggest';
import { fileLand } from '$lib/leaco/ops/mapFileLand';
import { suggestMapFiles, suggestionsConfigured } from '$lib/server/leaco/mapSuggest';
import { z } from 'zod';
import { textingConfigured } from '$lib/server/sms/twilio';
import type { Actions, PageServerLoad } from './$types';

const securityActions = [
	'admin_access_denied',
	'mcp_token_rejected',
	'mcp_agent_token_rejected',
	'login_rejected_domain',
	'protected_group_guard_blocked',
	'bootstrap_admin_self_heal'
];

const ranges = {
	'24h': 24 * 60 * 60 * 1000,
	'7d': 7 * 24 * 60 * 60 * 1000,
	'30d': 30 * 24 * 60 * 60 * 1000
} as const;

type RangeKey = keyof typeof ranges | 'all';

function serializeEvent(event: {
	id: string;
	action: string;
	resource: string;
	createdAt: Date;
	metadata: unknown;
	actor: { email: string } | null;
}) {
	return {
		id: event.id,
		action: event.action,
		resource: event.resource,
		createdAt: event.createdAt,
		actorEmail: event.actor?.email ?? null,
		metadata: event.metadata ? JSON.stringify(event.metadata) : null
	};
}

/**
 * Admin is one route with client-side screens switched by ?screen= (see +page.svelte). Opening
 * it needs the permission for at least one screen (+layout.server.ts); each screen needs its own, and this load
 * fetches only the screens the viewer may see (the rest come back empty). Only
 * /admin/users/[id] is a separate route, since it needs a user's id.
 */
const none = <T>(value: T) => Promise.resolve(value);


export const load: PageServerLoad = async ({ url, locals }) => {
	const can = Object.fromEntries(
		(Object.keys(SCREEN_PERMISSION) as AdminScreen[]).map((screen) => [screen, hasSomePermission(locals.user, screenPermissions(screen))])
	) as Record<AdminScreen, boolean>;

	const rangeParam = url.searchParams.get('range') ?? '7d';
	const range: RangeKey = rangeParam in ranges || rangeParam === 'all' ? (rangeParam as RangeKey) : '7d';
	const since = range === 'all' ? undefined : new Date(Date.now() - ranges[range]);
	const activityWhere = since ? { createdAt: { gte: since } } : {};

	const [
		agents,
		clients,
		activeCounts,
		users,
		usersWithValidSessions,
		byAction,
		totalEvents,
		securityEvents,
		recentEvents,
		activeAgents,
		activeUserTokens,
		activeClients,
		usersWithScopes,
		trial
	] = await Promise.all([
		can.agents ? prisma.agentToken.findMany({ orderBy: { createdAt: 'desc' } }) : none([]),
		can.clients ? prisma.mcpOAuthClient.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { accessTokens: true } } } }) : none([]),
		can.clients
			? prisma.mcpAccessToken.groupBy({
					by: ['clientId'],
					where: { revokedAt: null, expiresAt: { gt: new Date() } },
					_count: { _all: true }
				})
			: none([]),
		// Removed people (src/lib/server/userRemoval.ts) leave the list. Their row is kept, DISABLED,
		// only so they can't sign straight back in with an allowed address; inviting them again
		// brings them back.
		// Users and Groups both list people (Groups to add them to a group).
		can.users || can.groups
			? prisma.user.findMany({
					where: { status: { not: 'DISABLED' } },
					orderBy: { createdAt: 'asc' },
					include: {
						mcpScopes: { where: { revokedAt: null } },
						groupMemberships: { where: { removedAt: null }, include: { group: { select: { id: true, name: true } } } }
					}
				})
			: none([]),
		// "Active" vs "Inactive" (see deriveAccountStatus) reads whether a user is
		// logged in right now, not just whether their account is enabled.
		can.users ? prisma.authSession.findMany({ where: { expiresAt: { gt: new Date() } }, distinct: ['userId'], select: { userId: true } }) : none([]),
		can.activity
			? prisma.auditEvent.groupBy({
					by: ['action'],
					where: activityWhere,
					_count: { _all: true },
					orderBy: { _count: { action: 'desc' } }
				})
			: none([]),
		can.activity ? prisma.auditEvent.count({ where: activityWhere }) : none(0),
		can.activity
			? prisma.auditEvent.findMany({
					where: { ...activityWhere, action: { in: securityActions } },
					orderBy: { createdAt: 'desc' },
					take: 25,
					include: { actor: { select: { email: true } } }
				})
			: none([]),
		can.activity
			? prisma.auditEvent.findMany({
					where: activityWhere,
					orderBy: { createdAt: 'desc' },
					take: 40,
					include: { actor: { select: { email: true } } }
				})
			: none([]),
		can.activity ? prisma.agentToken.count({ where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }) : none(0),
		can.activity ? prisma.mcpAccessToken.count({ where: { revokedAt: null, expiresAt: { gt: new Date() } } }) : none(0),
		can.activity ? prisma.mcpOAuthClient.count({ where: { disabledAt: null } }) : none(0),
		can.activity ? prisma.user.count({ where: { mcpScopes: { some: { revokedAt: null } } } }) : none(0),
		can.texting ? textingTrial() : none(false)
	]);

	const activeByClient = new Map(activeCounts.map((row) => [row.clientId, row._count._all]));
	const loggedInUserIds = new Set(usersWithValidSessions.map((row) => row.userId));
	const securityCount = byAction
		.filter((row) => securityActions.includes(row.action))
		.reduce((total, row) => total + row._count._all, 0);

	return {
		can,
		// The site permission vocabulary, in the order and sections the Groups screen shows.
		permissionOptions: allPermissions.map((p) => ({ value: p, ...permissionInfo[p], sectionLabel: sectionLabel[permissionInfo[p].section] })),
		groups: can.groups ? await groupsScreen() : [],
		// The scope vocabulary, so the UI renders one checkbox/column per scope and
		// never hardcodes a name — add a scope in scopes.ts and it appears here.
		scopeOptions: allScopes.map((scope) => ({ value: scope, label: scopeToWireFormat(scope) })),
		agents: agents.map((agent) => ({
			id: agent.id,
			name: agent.name,
			description: agent.description,
			tokenPrefix: agent.tokenPrefix,
			scope: agent.scope.map(scopeToWireFormat),
			createdAt: agent.createdAt,
			expiresAt: agent.expiresAt,
			revokedAt: agent.revokedAt,
			lastUsedAt: agent.lastUsedAt
		})),
		clients: clients.map((client) => ({
			id: client.id,
			clientId: client.clientId,
			clientName: client.clientName,
			redirectUris: client.redirectUris,
			createdAt: client.createdAt,
			disabledAt: client.disabledAt,
			activeTokens: activeByClient.get(client.clientId) ?? 0
		})),
		users: users.map((user) => ({
			id: user.id,
			email: user.email,
			displayName: user.displayName,
			status: deriveAccountStatus(user.status, loggedInUserIds.has(user.id)),
			lastLoginAt: user.lastLoginAt,
			groups: user.groupMemberships.map((m) => ({ id: m.group.id, name: m.group.name })),
			scopes: user.mcpScopes.map((grant) => grant.scope)
		})),
		texting: { trial, configured: textingConfigured() },
		map: can.map ? await mapScreen() : emptyMap,
		activity: {
			range,
			totals: {
				events: totalEvents,
				securityEvents: securityCount,
				activeAgents,
				activeUserTokens,
				activeClients,
				usersWithScopes
			},
			byAction: byAction.map((row) => ({ action: row.action, count: row._count._all })),
			securityEvents: securityEvents.map(serializeEvent),
			recentEvents: recentEvents.map(serializeEvent)
		}
	};
};

/** What the Map screen gets when the viewer can't manage the map: nothing. */
const emptyMap: Awaited<ReturnType<typeof mapScreen>> = { sources: [], files: [], suggest: { configured: false, candidates: 0, judged: 0 } };

/** Admin → Groups: every group with its active permissions and members. */
async function groupsScreen() {
	const groups = await prisma.group.findMany({
		orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
		include: {
			permissionGrants: { where: { revokedAt: null }, select: { permission: true } },
			memberships: {
				where: { removedAt: null },
				orderBy: { addedAt: 'asc' },
				include: { user: { select: { id: true, email: true, displayName: true } } }
			}
		}
	});
	// Who added each member: show a name, not an id ('system:…' for the migration and break-glass).
	const adderIds = [...new Set(groups.flatMap((g) => g.memberships.map((m) => m.addedBy)).filter((id): id is string => !!id && !id.startsWith('system:')))];
	const adders = new Map((await prisma.user.findMany({ where: { id: { in: adderIds } }, select: { id: true, email: true, displayName: true } })).map((u) => [u.id, u.displayName ?? u.email]));
	return groups.map((g) => ({
		id: g.id,
		name: g.name,
		description: g.description,
		isSystem: g.isSystem,
		permissions: g.permissionGrants.map((p) => p.permission),
		members: g.memberships.map((m) => ({
			id: m.user.id,
			email: m.user.email,
			displayName: m.user.displayName,
			addedAt: m.addedAt,
			addedBy: m.addedBy?.startsWith('system:') ? 'set up automatically' : (adders.get(m.addedBy ?? '') ?? null)
		}))
	}));
}

/**
 * Admin → Map: which KMZ files the map's land comes from, every KMZ the Dropbox sync has stored
 * (to pick from), and how many shapes each chosen file puts on the map.
 */
async function mapScreen() {
	const [files, shapes, sources, { land }, suggestions, marks, prospects] = await Promise.all([
		prisma.document.findMany({
			where: { kind: 'KMZ', status: 'ACTIVE' },
			select: { id: true, path: true, contentHash: true, modifiedAt: true, firstSeenAt: true, _count: { select: { places: true } } }
		}),
		// Lines and polygons per file: a file of only pins holds no land outlines.
		prisma.documentPlace.groupBy({
			by: ['documentId'],
			where: { geometryType: { not: 'Point' }, document: { kind: 'KMZ', status: 'ACTIVE' } },
			_count: { _all: true }
		}),
		mapSources(),
		// Every shape, prospects included: the screen counts what each file draws.
		loadLand({ prospects: true }),
		prisma.mapFileSuggestion.findMany({
			select: { documentId: true, contentHash: true, verdict: true, property: true, reason: true, olderCopyOfId: true, decision: true, decidedAt: true, createdAt: true }
		}),
		// Each placemark's name and KML folder (no coordinates): what kinds of land and which properties a file holds.
		prisma.documentPlace.groupBy({
			by: ['documentId', 'kmlFolder', 'name', 'geometryType'],
			where: { document: { kind: 'KMZ', status: 'ACTIVE' } }
		}),
		mapProspects()
	]);
	const pathOf = new Map(files.map((f) => [f.id, f.path]));
	const suggestionOf = new Map(suggestions.map((s) => [s.documentId, s]));
	const shapeCount = new Map(shapes.map((s) => [s.documentId, s._count._all]));
	const landOf = fileLand(marks.map((m) => ({ path: pathOf.get(m.documentId) ?? '', name: m.name, kmlFolder: m.kmlFolder, geometryType: m.geometryType })));
	const drawn = new Map<string, number>();
	for (const a of land.landAreas) drawn.set(a.file, (drawn.get(a.file) ?? 0) + 1);
	const time = (d: Date | null) => d?.getTime() ?? 0;
	return {
		sources,
		// Newest first, so a file that just arrived is at the top.
		files: files
			.sort((a, b) => time(b.modifiedAt) - time(a.modifiedAt) || a.path.localeCompare(b.path))
			.map((f) => ({
				id: f.id,
				path: f.path,
				places: f._count.places,
				shapes: shapeCount.get(f.id) ?? 0,
				used: inSources(f.path, sources),
				listed: sources.some((s) => s.toLowerCase() === f.path.toLowerCase()),
				drawn: drawn.get(f.path) ?? 0,
				modifiedAt: f.modifiedAt?.toISOString() ?? null,
				firstSeenAt: f.firstSeenAt.toISOString(),
				suggestion: suggestionView(suggestionOf.get(f.id), fileVersion(f), pathOf),
				prospect: isProspect(f.path, prospects),
				// A prospect's shapes are all drawn as possible acquisitions, whatever its folders say.
				land: isProspect(f.path, prospects) ? { kinds: ['possible' as const], properties: [] } : (landOf.get(f.path) ?? { kinds: [], properties: [] })
			})),
		suggest: {
			configured: suggestionsConfigured(),
			// Files Claude would look at: outlines, not on the map. How many it has judged at their current version.
			candidates: files.filter((f) => (shapeCount.get(f.id) ?? 0) > 0 && !inSources(f.path, sources)).length,
			judged: files.filter((f) => (shapeCount.get(f.id) ?? 0) > 0 && !inSources(f.path, sources) && suggestionOf.get(f.id)?.contentHash === fileVersion(f)).length
		}
	};
}

type StoredSuggestion = {
	contentHash: string;
	verdict: 'LAND' | 'NOT_LAND' | 'OLDER_COPY' | 'UNSURE';
	property: string | null;
	reason: string;
	olderCopyOfId: string | null;
	decision: 'PENDING' | 'ADDED' | 'IGNORED';
	decidedAt: Date | null;
	createdAt: Date;
};

/** Claude's suggestion for one file, as the screen shows it; `stale` when the file changed since. */
function suggestionView(s: StoredSuggestion | undefined, version: string, pathOf: Map<string, string>) {
	if (!s) return null;
	return {
		verdict: s.verdict,
		property: s.property,
		reason: s.reason,
		olderCopyOf: s.olderCopyOfId ? (pathOf.get(s.olderCopyOfId) ?? null) : null,
		decision: s.decision,
		stale: s.contentHash !== version,
		at: s.createdAt.toISOString()
	};
}

/**
 * After the map's list changes: a suggested file now on the map is ADDED; one taken off the map
 * is IGNORED (so it isn't suggested again unless it changes). Each is an audit event (file id
 * only; paths can name client folders).
 */
async function settleSuggestions(before: string[], after: string[], actorId: string) {
	const rows = await prisma.mapFileSuggestion.findMany({ select: { documentId: true, verdict: true, decision: true, document: { select: { path: true } } } });
	const now = new Date();
	for (const r of rows) {
		const was = inSources(r.document.path, before);
		const is = inSources(r.document.path, after);
		const decision = !was && is && r.decision !== 'ADDED' ? 'ADDED' : was && !is && r.decision === 'ADDED' ? 'IGNORED' : null;
		if (!decision) continue;
		await prisma.$transaction([
			prisma.mapFileSuggestion.update({ where: { documentId: r.documentId }, data: { decision, decidedById: actorId, decidedAt: now } }),
			prisma.auditEvent.create({
				data: { actorId, action: decision === 'ADDED' ? 'map_source_added' : 'map_source_ignored', resource: 'MapFileSuggestion', resourceId: r.documentId, metadata: { verdict: r.verdict } }
			})
		]);
	}
}

/** One file, or several ticked together (Admin → Map's selection): `documentId` repeated. */
const suggestionAction = z.object({ documentIds: z.array(z.string().min(1).max(64)).min(1).max(200) });
const suggestionIds = (form: FormData) => suggestionAction.safeParse({ documentIds: [...new Set(form.getAll('documentId').map(String))] });

const prospectAction = z.object({ documentId: z.string().min(1).max(64), on: z.enum(['true', 'false']) });

/** One Dropbox path per line: a KMZ, or a folder holding them. */
const mapSourcesInput = z
	.string()
	.max(20_000)
	.transform((text) => [...new Set(text.split(/\r?\n/).map((l) => l.trim().replace(/^\/+|\/+$/g, '')).filter(Boolean))])
	.pipe(z.array(z.string().max(300)).max(MAP_SOURCES_MAX));

export const actions: Actions = {
	// --- Map screen ---
	setMapSources: async ({ request, locals }) => {
		const actingUserId = requireMapManagerApi(locals.user).id;
		const parsed = mapSourcesInput.safeParse((await request.formData()).get('sources') ?? '');
		if (!parsed.success) return fail(400, { screen: 'map', message: `List up to ${MAP_SOURCES_MAX} paths, one per line, each under 300 characters.` });
		const before = await mapSources();
		await setMapSources(parsed.data, actingUserId);
		forgetLand();
		await settleSuggestions(before, parsed.data, actingUserId);
		return { screen: 'map', success: true };
	},

	/**
	 * Marks a map file as a prospect (a place LeaCo may buy), or clears it. Its shapes then draw
	 * as possible acquisitions in the map's Prospects group, shown to admins only. By document id,
	 * so only a stored map file can be named.
	 */
	setMapProspect: async ({ request, locals }) => {
		const actingUserId = requireMapManagerApi(locals.user).id;
		const form = await request.formData();
		const parsed = prospectAction.safeParse({ documentId: form.get('documentId'), on: form.get('on') });
		if (!parsed.success) return fail(400, { screen: 'map', message: 'That file is no longer there.' });
		const doc = await prisma.document.findFirst({ where: { id: parsed.data.documentId, kind: 'KMZ', status: 'ACTIVE' }, select: { id: true, path: true } });
		if (!doc) return fail(404, { screen: 'map', message: 'That file is no longer there.' });
		const on = parsed.data.on === 'true';
		const list = await mapProspects();
		if (on && !isProspect(doc.path, list) && list.length >= MAP_PROSPECTS_MAX) return fail(400, { screen: 'map', message: `Up to ${MAP_PROSPECTS_MAX} files can be marked as prospects.` });
		await setMapProspect(doc.path, doc.id, on, actingUserId);
		forgetLand();
		return { screen: 'map', prospect: on ? 'marked' : 'cleared' };
	},

	/** Claude's suggestions set aside (one file or several): not shown again unless the file changes. One audit event per file. */
	ignoreMapSuggestion: async ({ request, locals }) => {
		const actingUserId = requireMapManagerApi(locals.user).id;
		const parsed = suggestionIds(await request.formData());
		if (!parsed.success) return fail(400, { screen: 'map', message: 'That suggestion is no longer there.' });
		const found = await prisma.mapFileSuggestion.findMany({ where: { documentId: { in: parsed.data.documentIds } }, select: { documentId: true, verdict: true } });
		if (found.length !== parsed.data.documentIds.length) return fail(404, { screen: 'map', message: 'A suggestion you picked is no longer there. Nothing was changed.' });
		const now = new Date();
		await prisma.$transaction(
			found.flatMap((f) => [
				prisma.mapFileSuggestion.update({ where: { documentId: f.documentId }, data: { decision: 'IGNORED', decidedById: actingUserId, decidedAt: now } }),
				prisma.auditEvent.create({ data: { actorId: actingUserId, action: 'map_source_ignored', resource: 'MapFileSuggestion', resourceId: f.documentId, metadata: { verdict: f.verdict } } })
			])
		);
		return { screen: 'map', ignored: found.length };
	},

	/** Undo an Ignore (one file or several): the suggestions are shown again. */
	undoMapSuggestion: async ({ request, locals }) => {
		const actingUserId = requireMapManagerApi(locals.user).id;
		const parsed = suggestionIds(await request.formData());
		if (!parsed.success) return fail(400, { screen: 'map', message: 'That suggestion is no longer there.' });
		const found = await prisma.mapFileSuggestion.findMany({ where: { documentId: { in: parsed.data.documentIds } }, select: { documentId: true, decision: true } });
		if (found.length !== parsed.data.documentIds.length || found.some((f) => f.decision !== 'IGNORED')) {
			return fail(409, { screen: 'map', message: 'Only ignored suggestions can be undone here. Nothing was changed.' });
		}
		const now = new Date();
		await prisma.$transaction(
			found.flatMap((f) => [
				prisma.mapFileSuggestion.update({ where: { documentId: f.documentId }, data: { decision: 'PENDING', decidedById: actingUserId, decidedAt: now } }),
				prisma.auditEvent.create({ data: { actorId: actingUserId, action: 'map_source_unignored', resource: 'MapFileSuggestion', resourceId: f.documentId } })
			])
		);
		return { screen: 'map', unignored: found.length };
	},

	/** Run the suggester now instead of waiting for the 15-minute timer (at most 10 files). */
	checkMapSuggestions: async ({ locals }) => {
		requireMapManagerApi(locals.user);
		if (!suggestionsConfigured()) return fail(400, { screen: 'map', message: 'Suggestions need ANTHROPIC_API_KEY on the web service.' });
		const judged = await suggestMapFiles();
		return { screen: 'map', checked: judged };
	},

	// --- Texting screen ---
	setTextingTrial: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'CONTRACTORS_MANAGE').id;
		const on = (await request.formData()).get('on') === 'true';
		await setTextingTrial(on, actingUserId);
		return { screen: 'texting', success: true };
	},

	// --- Agents screen ---
	create: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'AGENTS_MANAGE').id;
		const data = await request.formData();

		const name = data.get('name');
		if (typeof name !== 'string' || !name.trim()) {
			return fail(400, { screen: 'agents', message: 'Name is required.' });
		}

		const description = data.get('description');
		const scope = allScopes.filter((candidate) => data.get(candidate) === 'on');
		if (scope.length === 0) {
			return fail(400, {
				screen: 'agents',
				message: 'Select at least one scope — an agent with no scopes cannot do anything.'
			});
		}

		const expiresInDays = Number(data.get('expiresInDays'));
		const expiresAt =
			Number.isFinite(expiresInDays) && expiresInDays > 0
				? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
				: null;

		const { token, record } = await createAgentToken({
			name: name.trim(),
			description: typeof description === 'string' && description.trim() ? description.trim() : null,
			scope,
			createdBy: actingUserId,
			expiresAt
		});

		await prisma.auditEvent.create({
			data: {
				actorId: actingUserId,
				action: 'agent_token_created',
				resource: 'AgentToken',
				resourceId: record.id,
				metadata: { name: record.name, scope: scope.join(' ') }
			}
		});

		// Returned exactly once — it is stored only as a hash and cannot be shown again.
		return { screen: 'agents', createdToken: token, createdName: record.name };
	},

	revoke: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'AGENTS_MANAGE').id;
		const data = await request.formData();
		const agentId = data.get('agentId');
		if (typeof agentId !== 'string' || !agentId) throw error(400, 'agentId is required');

		await prisma.agentToken.updateMany({
			where: { id: agentId, revokedAt: null },
			data: { revokedAt: new Date(), revokedBy: actingUserId }
		});
		await prisma.auditEvent.create({
			data: { actorId: actingUserId, action: 'agent_token_revoked', resource: 'AgentToken', resourceId: agentId }
		});

		return { screen: 'agents', success: true };
	},

	// --- Connected Apps screen ---
	disable: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'CLIENTS_MANAGE').id;
		const clientId = await readClientId(request);

		await prisma.mcpOAuthClient.update({ where: { clientId }, data: { disabledAt: new Date() } });
		// Disabling a client should also cut off anything it already holds.
		await prisma.mcpAccessToken.updateMany({ where: { clientId, revokedAt: null }, data: { revokedAt: new Date() } });
		await prisma.mcpRefreshToken.updateMany({ where: { clientId, revokedAt: null }, data: { revokedAt: new Date() } });

		await prisma.auditEvent.create({
			data: { actorId: actingUserId, action: 'mcp_client_disabled', resource: 'McpOAuthClient', resourceId: clientId }
		});
		return { screen: 'clients', success: true };
	},

	enable: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'CLIENTS_MANAGE').id;
		const clientId = await readClientId(request);

		await prisma.mcpOAuthClient.update({ where: { clientId }, data: { disabledAt: null } });
		await prisma.auditEvent.create({
			data: { actorId: actingUserId, action: 'mcp_client_enabled', resource: 'McpOAuthClient', resourceId: clientId }
		});
		return { screen: 'clients', success: true };
	},

	// --- Users screen ---
	inviteUser: async ({ request, locals, url }) => {
		const actingUser = requirePermissionApi(locals.user, 'USERS_MANAGE');
		const data = await request.formData();

		const emailRaw = data.get('email');
		if (typeof emailRaw !== 'string' || !emailRaw.trim()) {
			return fail(400, { screen: 'users', message: 'Email is required.' });
		}
		const email = emailRaw.trim().toLowerCase();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			return fail(400, { screen: 'users', message: 'Enter a valid email address.' });
		}

		// Any address may be invited: the invite itself is what lets someone outside
		// GOOGLE_ALLOWED_DOMAIN sign in (src/lib/server/auth/loginPolicy.ts). They still need
		// a Google account for that exact address, and the OAuth client must be External
		// and published (Play 03).
		const existing = await prisma.user.findUnique({ where: { email } });
		if (existing && existing.status !== 'DISABLED') {
			return fail(400, {
				screen: 'users',
				message: `${email} is already a user here (status: ${existing.status.toLowerCase()}).`
			});
		}

		// Inviting a removed person (src/lib/server/userRemoval.ts) restores sign-in, with no access
		// until an admin grants it.
		const invited = existing
			? await prisma.user.update({ where: { id: existing.id }, data: { status: 'INVITED' } })
			: await prisma.user.create({ data: { email, status: 'INVITED' } });
		await logAudit(actingUser.id, existing ? 'user_reinvited' : 'user_invited', invited.id, { email });

		const signInUrl = new URL('/api/auth/google/login', url.origin).toString();
		const result = await sendInviteEmail({ to: email, invitedByEmail: actingUser.email, signInUrl });

		return {
			screen: 'users',
			invitedEmail: email,
			emailSent: result.sent,
			signInUrl
		};
	},

	grantScope: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'USERS_MANAGE').id;
		const data = await request.formData();
		const { userId, scope } = parseScopeAction(data);

		await prisma.mcpUserScopeGrant.upsert({
			where: { userId_scope: { userId, scope } },
			create: { userId, scope, grantedBy: actingUserId },
			update: { revokedAt: null, revokedBy: null, grantedBy: actingUserId, grantedAt: new Date() }
		});

		await logAudit(actingUserId, 'grant_scope', userId, { scope });
		return { screen: 'users', success: true };
	},

	revokeScope: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'USERS_MANAGE').id;
		const data = await request.formData();
		const { userId, scope } = parseScopeAction(data);

		await prisma.mcpUserScopeGrant.updateMany({
			where: { userId, scope, revokedAt: null },
			data: { revokedAt: new Date(), revokedBy: actingUserId }
		});

		await logAudit(actingUserId, 'revoke_scope', userId, { scope });
		return { screen: 'users', success: true };
	},

	// --- Groups screen (all need Manage groups; the lockout guards are in groups.ts) ---
	createGroup: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'GROUPS_MANAGE').id;
		const parsed = groupFields.safeParse(Object.fromEntries(await request.formData()));
		if (!parsed.success) return fail(400, { screen: 'groups', message: 'Give the group a name (up to 60 characters). A description can be up to 300.' });
		const group = await createGroup(parsed.data.name, parsed.data.description || null, actingUserId);
		return { screen: 'groups', groupId: group.id, done: `Created ${group.name}. Choose what it can do, then add people.` };
	},

	updateGroup: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'GROUPS_MANAGE').id;
		const parsed = groupFields.extend({ groupId: Id }).safeParse(Object.fromEntries(await request.formData()));
		if (!parsed.success) return fail(400, { screen: 'groups', message: 'Give the group a name (up to 60 characters). A description can be up to 300.' });
		return groupResult(await updateGroup(parsed.data.groupId, parsed.data.name, parsed.data.description || null, actingUserId), parsed.data.groupId, 'Saved.');
	},

	deleteGroup: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'GROUPS_MANAGE').id;
		const groupId = Id.safeParse((await request.formData()).get('groupId'));
		if (!groupId.success) return fail(400, { screen: 'groups', message: 'Pick a group.' });
		const r = await deleteGroup(groupId.data, actingUserId);
		return r.ok ? { screen: 'groups', done: 'Group deleted. Its people keep any other groups they’re in.' } : fail(409, { screen: 'groups', groupId: groupId.data, message: r.message });
	},

	setGroupPermission: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'GROUPS_MANAGE').id;
		const form = await request.formData();
		const groupId = Id.safeParse(form.get('groupId'));
		const permission = form.get('permission');
		if (!groupId.success || !isSitePermission(permission)) return fail(400, { screen: 'groups', message: 'Pick a group and a permission.' });
		return groupResult(await setGroupPermission(groupId.data, permission, form.get('on') === 'true', actingUserId), groupId.data);
	},

	addGroupMember: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'GROUPS_MANAGE').id;
		const form = await request.formData();
		const groupId = Id.safeParse(form.get('groupId'));
		const userId = Id.safeParse(form.get('userId'));
		if (!groupId.success || !userId.success) return fail(400, { screen: 'groups', message: 'Pick a person to add.' });
		return groupResult(await addGroupMember(groupId.data, userId.data, actingUserId), groupId.data);
	},

	removeGroupMember: async ({ request, locals }) => {
		const actingUserId = requirePermissionApi(locals.user, 'GROUPS_MANAGE').id;
		const form = await request.formData();
		const groupId = Id.safeParse(form.get('groupId'));
		const userId = Id.safeParse(form.get('userId'));
		if (!groupId.success || !userId.success) return fail(400, { screen: 'groups', message: 'Pick a person to remove.' });
		return groupResult(await removeGroupMember(groupId.data, userId.data, actingUserId), groupId.data);
	}
};

const Id = z.string().min(1).max(64);
const groupFields = z.object({ name: z.string().trim().min(1).max(60), description: z.string().trim().max(300).optional() });

function groupResult(r: Awaited<ReturnType<typeof updateGroup>>, groupId: string, done?: string) {
	return r.ok ? { screen: 'groups', groupId, done } : fail(409, { screen: 'groups', groupId, message: r.message });
}

async function readClientId(request: Request) {
	const data = await request.formData();
	const clientId = data.get('clientId');
	if (typeof clientId !== 'string' || !clientId) throw error(400, 'clientId is required');
	return clientId;
}

function requireUserId(data: FormData) {
	const userId = data.get('userId');
	if (typeof userId !== 'string' || !userId) throw error(400, 'userId is required');
	return userId;
}

function parseScopeAction(data: FormData) {
	const userId = requireUserId(data);
	const scope = data.get('scope');
	if (!isMcpScope(scope)) throw error(400, 'Invalid scope');
	return { userId, scope };
}

function logAudit(actorId: string, action: string, resourceId: string, metadata?: Record<string, string>) {
	return prisma.auditEvent.create({
		data: { actorId, action, resource: 'User', resourceId, metadata }
	});
}
