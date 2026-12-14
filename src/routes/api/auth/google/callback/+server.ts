import { redirect, type RequestHandler } from '@sveltejs/kit';
import { verifyOAuthState } from '$lib/server/oauthState';
import {
	exchangeGoogleAuthorizationCode,
	getGoogleAuthConfig,
	googleOAuthStateCookie,
	googleRedirectCookie
} from '$lib/server/auth/google';
import { loginDecision } from '$lib/server/auth/loginPolicy';
import { createSession, sessionCookieName } from '$lib/server/auth/session';
import { prisma } from '$lib/server/prisma';
import { allScopes, defaultScope } from '$lib/server/mcp/scopes';
import { ensureBootstrapAdmin } from '$lib/server/auth/groups';

export const GET: RequestHandler = async ({ url, cookies }) => {
	const redirectTo = cookies.get(googleRedirectCookie.name) ?? '/';
	cookies.delete(googleRedirectCookie.name, { path: googleRedirectCookie.path });

	const error = url.searchParams.get('error');
	if (error) throw redirect(303, '/login?status=error');

	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const stateValid = verifyOAuthState(cookies, googleOAuthStateCookie, state);
	if (!code || !stateValid) throw redirect(303, '/login?status=error');

	const config = getGoogleAuthConfig();

	let identity;
	try {
		identity = await exchangeGoogleAuthorizationCode(code);
	} catch {
		throw redirect(303, '/login?status=error');
	}

	// Invites are stored lowercased; match case-insensitively so an invited address finds its row.
	const existingUser = await prisma.user.findFirst({
		where: { email: { equals: identity.email, mode: 'insensitive' } }
	});

	// A Workspace account on GOOGLE_ALLOWED_DOMAIN, a verified email on GOOGLE_ALLOWED_EMAIL_DOMAINS,
	// or an address an admin invited by name (src/lib/server/auth/loginPolicy.ts). Anyone else is turned away before a row is created.
	if (loginDecision(identity, config.allowedDomains, existingUser?.status ?? null, config.allowedEmailDomains) === 'rejected') {
		await prisma.auditEvent.create({
			data: {
				action: 'login_rejected_domain',
				resource: 'User',
				metadata: { hostedDomain: identity.hostedDomain ?? 'none', emailVerified: identity.emailVerified }
			}
		});
		throw redirect(303, '/login?status=not_allowed');
	}

	const email = existingUser?.email ?? identity.email;
	const isFirstEverLogin = existingUser === null;

	// Someone invited (e.g. via /admin's "Invite a user", or the developer CSV seed)
	// has a User row already, sitting at status INVITED until they actually show up.
	// A real login is exactly that "showing up" — flip them to ACTIVE. Never touch
	// status the other direction here: an already-ACTIVE user stays ACTIVE, and a
	// DISABLED one (not currently settable anywhere in the UI, but defined in the
	// schema) doesn't get silently reactivated just by successfully authenticating.
	const user = await prisma.user.upsert({
		where: { email },
		create: {
			email,
			displayName: identity.displayName,
			status: 'ACTIVE',
			lastLoginAt: new Date()
		},
		update: {
			lastLoginAt: new Date(),
			displayName: identity.displayName,
			status: existingUser?.status === 'INVITED' ? 'ACTIVE' : undefined
		}
	});

	await prisma.authAccount.upsert({
		where: { provider_providerAccountId: { provider: 'google', providerAccountId: identity.sub } },
		create: { userId: user.id, provider: 'google', providerAccountId: identity.sub },
		update: { userId: user.id }
	});

	await prisma.auditEvent.create({
		data: { actorId: user.id, action: 'login', resource: 'User', resourceId: user.id }
	});

	// INITIAL_ADMIN_EMAIL is a standing break-glass (ADR 0002): on every sign-in it rejoins the
	// Admin group if that group has nobody in it. Compared case-insensitively.
	const isInitialAdmin = identity.email.toLowerCase() === config.initialAdminEmail.trim().toLowerCase();
	if (isFirstEverLogin) {
		if (isInitialAdmin) {
			await bootstrapInitialAdmin(user.id);
		} else {
			await grantDefaultScope(user.id);
		}
	} else if (isInitialAdmin) {
		await ensureBootstrapAdmin(user.id);
	}

	const { token } = await createSession(user.id);
	cookies.set(sessionCookieName, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: process.env.NODE_ENV === 'production',
		maxAge: 60 * 60 * 24 * 30
	});

	throw redirect(303, redirectTo);
};

/**
 * Every new user (other than the initial admin, who gets every scope via
 * bootstrapInitialAdmin) starts with `defaultScope` and nothing else. Every other
 * scope needs an explicit grant, and every site permission a group. Runs
 * only on isFirstEverLogin, so there's no prior grant row to conflict with — a plain
 * create, not an upsert.
 */
async function grantDefaultScope(userId: string) {
	await prisma.mcpUserScopeGrant.create({
		data: { userId, scope: defaultScope, grantedBy: 'system:default' }
	});

	await prisma.auditEvent.create({
		data: {
			actorId: userId,
			action: 'default_scope_granted',
			resource: 'User',
			resourceId: userId,
			metadata: { scope: defaultScope }
		}
	});
}

/** The initial admin's first sign-in: the Admin group and every data scope. */
async function bootstrapInitialAdmin(userId: string) {
	await ensureBootstrapAdmin(userId, true);

	await prisma.$transaction(
		allScopes.map((scope) =>
			prisma.mcpUserScopeGrant.upsert({
				where: { userId_scope: { userId, scope } },
				create: { userId, scope, grantedBy: 'system:bootstrap' },
				update: { revokedAt: null, revokedBy: null, grantedBy: 'system:bootstrap' }
			})
		)
	);

	await prisma.auditEvent.create({
		data: { actorId: userId, action: 'bootstrap_initial_admin', resource: 'User', resourceId: userId }
	});
}
