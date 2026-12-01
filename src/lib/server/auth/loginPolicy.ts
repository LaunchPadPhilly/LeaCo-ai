/**
 * Who may finish a Google sign-in. Pure, so it is unit-tested without Google or a database.
 *
 * Two ways in, both requiring Google to have verified the email address:
 * - a Google Workspace account whose signed `hd` claim is one of GOOGLE_ALLOWED_DOMAIN, or
 * - an address an admin invited by name (/admin "Invite a user"), which has a User row. This is
 *   how people outside the allowed domains get in: another company's Workspace, or a personal
 *   Google account such as a Gmail or an Apple me.com address registered with Google. Consumer
 *   accounts carry no `hd` claim, so the domain list can never admit them.
 *
 * A DISABLED row never admits anyone through the invite path.
 */
export type LoginDecision = 'domain' | 'invited' | 'rejected';

export type ExistingUserStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

export function isAllowedHostedDomain(hostedDomain: string | null, allowedDomains: string[]) {
	if (!hostedDomain) return false;
	return allowedDomains.includes(hostedDomain.toLowerCase());
}

export function loginDecision(
	identity: { emailVerified: boolean; hostedDomain: string | null },
	allowedDomains: string[],
	existingStatus: ExistingUserStatus | null
): LoginDecision {
	if (!identity.emailVerified) return 'rejected';
	if (isAllowedHostedDomain(identity.hostedDomain, allowedDomains)) return 'domain';
	if (existingStatus === 'INVITED' || existingStatus === 'ACTIVE') return 'invited';
	return 'rejected';
}
