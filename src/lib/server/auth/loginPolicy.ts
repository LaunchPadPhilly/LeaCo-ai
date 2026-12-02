/**
 * Who may finish a Google sign-in. Pure, so it is unit-tested without Google or a database.
 *
 * Three ways in, all requiring Google to have verified the email address:
 * - a Google Workspace account whose signed `hd` claim is one of GOOGLE_ALLOWED_DOMAIN;
 * - a Google account whose verified email ends in one of GOOGLE_ALLOWED_EMAIL_DOMAINS. This is for
 *   a company whose mail is NOT on Google Workspace (LeaCo's leacooperating.com is on Microsoft
 *   365): its people make a Google sign-in for their work address, which carries no `hd` claim.
 *   Google only marks the email verified after a code sent to that mailbox is entered. Risk
 *   accepted (SECURITY.md): such an account outlives the person's job, so offboarding must use
 *   Remove user on the site;
 * - an address an admin invited by name (/admin "Invite a user"), which has a User row: other
 *   companies, Gmail, an Apple me.com address registered with Google.
 *
 * A DISABLED row (a person an admin removed, src/lib/server/userRemoval.ts) is refused on every
 * path, including a Workspace account on an allowed domain.
 */
export type LoginDecision = 'domain' | 'email_domain' | 'invited' | 'rejected';

export type ExistingUserStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

/**
 * Public webmail domains: anyone in the world can make an address there, so allowing one would let
 * anyone in. They are ignored in GOOGLE_ALLOWED_EMAIL_DOMAINS (invite those people by address).
 */
export const PUBLIC_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
	'gmail.com',
	'googlemail.com',
	'me.com',
	'icloud.com',
	'mac.com',
	'outlook.com',
	'hotmail.com',
	'live.com',
	'msn.com',
	'yahoo.com',
	'aol.com',
	'proton.me',
	'protonmail.com',
	'gmx.com',
	'mail.com',
	'zoho.com'
]);

const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** GOOGLE_ALLOWED_EMAIL_DOMAINS → usable domains, plus the entries ignored and why (never a value that is secret). */
export function parseEmailDomains(raw: string | undefined): { domains: string[]; ignored: string[] } {
	const domains: string[] = [];
	const ignored: string[] = [];
	for (const entry of (raw ?? '').split(',')) {
		const d = entry.trim().toLowerCase().replace(/^@/, '');
		if (!d) continue;
		if (!DOMAIN.test(d) || PUBLIC_EMAIL_DOMAINS.has(d)) ignored.push(d);
		else if (!domains.includes(d)) domains.push(d);
	}
	return { domains, ignored };
}

export function isAllowedHostedDomain(hostedDomain: string | null, allowedDomains: string[]) {
	if (!hostedDomain) return false;
	return allowedDomains.includes(hostedDomain.toLowerCase());
}

/** Exact domain after the last "@": sub.leacooperating.com does not match leacooperating.com. */
export function emailDomainOf(email: string | undefined): string | null {
	const at = email?.lastIndexOf('@') ?? -1;
	return at > 0 && email ? email.slice(at + 1).trim().toLowerCase() || null : null;
}

export function loginDecision(
	identity: { emailVerified: boolean; hostedDomain: string | null; email?: string },
	allowedDomains: string[],
	existingStatus: ExistingUserStatus | null,
	allowedEmailDomains: string[] = []
): LoginDecision {
	if (!identity.emailVerified || existingStatus === 'DISABLED') return 'rejected';
	if (isAllowedHostedDomain(identity.hostedDomain, allowedDomains)) return 'domain';
	const emailDomain = emailDomainOf(identity.email);
	if (emailDomain && allowedEmailDomains.includes(emailDomain)) return 'email_domain';
	if (existingStatus === 'INVITED' || existingStatus === 'ACTIVE') return 'invited';
	return 'rejected';
}
