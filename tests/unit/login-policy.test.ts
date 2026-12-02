import { describe, expect, it } from 'vitest';
import { isAllowedHostedDomain, loginDecision } from '../../src/lib/server/auth/loginPolicy.ts';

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
