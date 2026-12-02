import { describe, expect, it } from 'vitest';
import { isAllowedHostedDomain, loginDecision, parseEmailDomains } from '../../src/lib/server/auth/loginPolicy.ts';

// Who may finish a Google sign-in (SECURITY.md; Play 03).
const domains = ['launchpadphilly.org', 'gccap.com'];
const workspace = (hd: string) => ({ emailVerified: true, hostedDomain: hd });
const personal = { emailVerified: true, hostedDomain: null }; // Gmail, or an @me.com Google account

describe('loginDecision', () => {
	it('admits any Workspace account on an allowed domain, invited or not', () => {
		expect(loginDecision(workspace('gccap.com'), domains, null)).toBe('domain');
		expect(loginDecision(workspace('LaunchPadPhilly.org'), domains, 'ACTIVE')).toBe('domain');
	});
	it('admits a personal or outside account only when its address was invited', () => {
		expect(loginDecision(personal, domains, 'INVITED')).toBe('invited');
		expect(loginDecision(personal, domains, 'ACTIVE')).toBe('invited');
		expect(loginDecision(workspace('otherco.com'), domains, 'INVITED')).toBe('invited');
	});
	it('rejects an uninvited outsider and a disabled invite', () => {
		expect(loginDecision(personal, domains, null)).toBe('rejected');
		expect(loginDecision(workspace('otherco.com'), domains, null)).toBe('rejected');
		expect(loginDecision(personal, domains, 'DISABLED')).toBe('rejected');
	});
	it('rejects a removed person even on an allowed Workspace domain', () => {
		expect(loginDecision(workspace('launchpadphilly.org'), domains, 'DISABLED')).toBe('rejected');
		expect(loginDecision(workspace('gccap.com'), domains, 'DISABLED')).toBe('rejected');
	});
	it('rejects an unverified email on every path', () => {
		expect(loginDecision({ emailVerified: false, hostedDomain: 'gccap.com' }, domains, null)).toBe('rejected');
		expect(loginDecision({ emailVerified: false, hostedDomain: null }, domains, 'INVITED')).toBe('rejected');
	});
});

describe('isAllowedHostedDomain', () => {
	it('never matches an account with no hd claim', () => {
		expect(isAllowedHostedDomain(null, [...domains, 'me.com'])).toBe(false);
	});
});

describe('verified-email domains (GOOGLE_ALLOWED_EMAIL_DOMAINS)', () => {
	// leacooperating.com is on Microsoft 365: its people sign in with a Google account for their work address (no hd claim).
	// Addresses are assembled so no real-looking address is committed (template:check).
	const addr = (local: string, domain = 'leacooperating.com') => [local, domain].join('@');
	const lea = (email: string, emailVerified = true) => ({ emailVerified, hostedDomain: null, email });
	const emailDomains = ['leacooperating.com'];

	it('admits a verified address on the list without an invite', () => {
		expect(loginDecision(lea(addr('pumper')), domains, null, emailDomains)).toBe('email_domain');
		expect(loginDecision(lea(addr('Office', 'LeaCoOperating.com')), domains, null, emailDomains)).toBe('email_domain');
	});
	it('rejects an unverified address, a look-alike domain, a subdomain, and a removed person', () => {
		expect(loginDecision(lea(addr('pumper'), false), domains, null, emailDomains)).toBe('rejected');
		expect(loginDecision(lea(addr('pumper', 'leacooperating.com.evil.io')), domains, null, emailDomains)).toBe('rejected');
		expect(loginDecision(lea(addr('pumper', 'notleacooperating.com')), domains, null, emailDomains)).toBe('rejected');
		expect(loginDecision(lea(addr('pumper', 'mail.leacooperating.com')), domains, null, emailDomains)).toBe('rejected');
		expect(loginDecision(lea(addr('pumper')), domains, 'DISABLED', emailDomains)).toBe('rejected');
	});
	it('changes nothing when the list is empty', () => {
		expect(loginDecision(lea(addr('pumper')), domains, null)).toBe('rejected');
		expect(loginDecision(lea(addr('pumper')), domains, 'INVITED')).toBe('invited');
	});
});

describe('parseEmailDomains', () => {
	it('keeps company domains and ignores public webmail and junk, so a typo can never let everyone in', () => {
		expect(parseEmailDomains(' LeaCoOperating.com, @gccap.com,leacooperating.com ')).toEqual({ domains: ['leacooperating.com', 'gccap.com'], ignored: [] });
		expect(parseEmailDomains('gmail.com, me.com,outlook.com, *, com, leacooperating.com')).toEqual({
			domains: ['leacooperating.com'],
			ignored: ['gmail.com', 'me.com', 'outlook.com', '*', 'com']
		});
		expect(parseEmailDomains(undefined)).toEqual({ domains: [], ignored: [] });
	});
});
