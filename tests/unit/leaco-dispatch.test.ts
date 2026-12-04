import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFacts, KIND_RULE, recentReadings, ruleSentence } from '../../src/lib/leaco/dispatch/facts';
import { composeText, fixedLines, NO_LOCATION_LINE, plainText, REPLY_LINE, STOP_LINE, templateDescription } from '../../src/lib/leaco/dispatch/message';
import { choicePrompt, keyword, parseChoice, phoneText, toE164 } from '../../src/lib/leaco/dispatch/replies';
import type { IssueKind } from '../../src/lib/leaco/issues/conditions';
import { defaultRules, mergeRules } from '../../src/lib/leaco/issues/rules';
import { sendText, textingConfigured, twilioSignature, verifyTwilio } from '../../src/lib/server/sms/twilio';

const KINDS = Object.keys(KIND_RULE) as IssueKind[];
const LOC = { lat: 32.512345678, lon: -103.198765432 };

const issue = (kind: IssueKind, over: Partial<{ assetName: string; detail: string }> = {}) => ({
	kind,
	assetName: over.assetName ?? 'MLM-204-INJ',
	property: 'Myers Langlie Mattix Unit',
	detail: over.detail ?? 'Took no water on Nov 29 after 980 bbl on Nov 26.',
	source: 'Amplified',
	firstSeenAt: '2026-11-29T06:00:00.000Z'
});

describe('dispatch facts', () => {
	it('states the rule that flagged every kind, with the threshold in force', () => {
		for (const kind of KINDS) {
			const s = ruleSentence(kind, defaultRules());
			expect(s, kind).toBeTruthy();
			expect(s).not.toMatch(/\{n\}|\{option\}/);
			expect(s).toMatch(/^The dashboard flags it /);
		}
		expect(ruleSentence('IDLE', defaultRules())).toBe('The dashboard flags it after it has been idle for 24 hours');
		const rules = mergeRules([{ key: 'well_idle', enabled: true, threshold: 48, option: null }]);
		expect(ruleSentence('IDLE', rules)).toContain('48 hours');
		expect(ruleSentence('TICKET', defaultRules())).toBe('The dashboard flags it for tickets of any priority');
		expect(ruleSentence('TICKET', mergeRules([{ key: 'ticket', enabled: true, threshold: null, option: 'p1' }]))).toBe('The dashboard flags it for tickets of priority P1 only');
	});

	it('keeps the last 3 complete days and says when a reading is missing', () => {
		const daily = [
			{ day: '2026-11-25', value: 900 },
			{ day: '2026-11-26', value: 980 },
			{ day: '2026-11-27', value: null },
			{ day: '2026-11-28', value: 0 }
		];
		const r = recentReadings({ daily, pressureDaily: [{ day: '2026-11-26', value: 1210.44 }] }, true);
		expect(r.map((d) => d.day)).toEqual(['2026-11-26', '2026-11-27', '2026-11-28']);
		expect(r[0].reading).toBe('980 bbl injected, average injection pressure 1210.4 psi');
		expect(r[1].reading).toBe('no volume reading');
		expect(r[2].reading).toBe('0 bbl injected');
		expect(recentReadings({ daily: [{ day: '2026-11-28', value: 37.5 }] }, false)[0].reading).toBe('ran 37.5% of the day');
		expect(recentReadings(null, false)).toEqual([]);
		expect(recentReadings({ daily: [] }, true)).toEqual([]);
	});

	it('builds facts with a location only when the asset has one', () => {
		const withLoc = buildFacts({ issue: issue('STUCK'), lease: 'Myers Langlie Mattix Unit', asset: { kind: 'injector', ...LOC }, live: null, rules: defaultRules() });
		expect(withLoc).toMatchObject({ well: 'MLM-204-INJ', wellKind: 'injector', issue: 'Not taking water', firstSeen: '2026-11-29', location: LOC });
		const noLoc = buildFacts({ issue: issue('SHUTDOWN', { assetName: 'EEU 14' }), lease: null, asset: { kind: 'well', lat: null, lon: null }, live: null, rules: defaultRules() });
		expect(noLoc.location).toBeNull();
		expect(noLoc.wellKind).toBe('producing well');
		const unknown = buildFacts({ issue: issue('OFFLINE', { assetName: 'Somewhere 3' }), lease: null, asset: null, live: null, rules: defaultRules() });
		expect(unknown.wellKind).toBeNull();
		expect(unknown.location).toBeNull();
	});
});

describe('dispatch message', () => {
	it('always ends with the location, reply request and opt-out, added by code', () => {
		const text = composeText('  MLM-204-INJ took no water on Nov 29.  ', LOC);
		const lines = text.split('\n');
		expect(lines[0]).toBe('LeaCo: MLM-204-INJ took no water on Nov 29.');
		expect(lines[1]).toBe('Location (approximate): 32.51235, -103.19877');
		expect(lines[2]).toBe('Map: https://www.google.com/maps/dir/?api=1&destination=32.51235,-103.19877');
		expect(lines.at(-2)).toBe(plainText(REPLY_LINE));
		expect(lines.at(-1)).toBe(STOP_LINE);
	});

	it('says the location is not on record when there is none', () => {
		expect(fixedLines(null)).toEqual([NO_LOCATION_LINE, REPLY_LINE, STOP_LINE]);
		expect(composeText('x', null)).toContain(NO_LOCATION_LINE);
	});

	it('adds the LeaCo prefix once, and sends plain characters', () => {
		expect(composeText('LeaCo: EEU 14 shut down.', null).startsWith('LeaCo: EEU 14')).toBe(true);
		const text = composeText('It’s “down” — since Nov 29…', null);
		expect(text).not.toMatch(/[‘’“”–—…]/);
		expect(text).toContain(`It's "down" - since Nov 29...`);
	});

	it('has a fixed template for when Claude cannot draft', () => {
		const f = buildFacts({ issue: issue('STUCK'), lease: 'Myers Langlie Mattix Unit', asset: { kind: 'injector', ...LOC }, live: null, rules: defaultRules() });
		const t = templateDescription(f);
		expect(t).toBe(
			'MLM-204-INJ, an injector on the Myers Langlie Mattix Unit: not taking water, took no water on Nov 29 after 980 bbl on Nov 26. First seen Nov 29. The dashboard flags it when the daily report shows it not taking water.'
		);
	});

	it('does not repeat the issue name the detail already gives, and says "as soon as" for a zero threshold', () => {
		const f = buildFacts({
			issue: { ...issue('SHUTDOWN', { assetName: 'Myers Langlie Mattix Unit 273', detail: 'Shut down right now (Amplified)' }), firstSeenAt: '2026-11-25T10:00:00Z' },
			lease: 'Myers Langlie Mattix Unit',
			asset: { kind: 'well', ...LOC },
			live: null,
			rules: defaultRules()
		});
		expect(templateDescription(f)).toBe(
			'Myers Langlie Mattix Unit 273, a producing well on the Myers Langlie Mattix Unit: shut down right now. First seen Nov 25. The dashboard flags it as soon as it is shut down.'
		);
		expect(ruleSentence('SHUTDOWN', mergeRules([{ key: 'well_shutdown', enabled: true, threshold: 6, option: null }]))).toBe('The dashboard flags it after it has been shut down for 6 hours');
	});
});

describe('contractor replies', () => {
	it('treats only a whole-message keyword as STOP/START/HELP', () => {
		expect(keyword('STOP')).toBe('stop');
		expect(keyword(' stop. ')).toBe('stop');
		expect(keyword('Unsubscribe')).toBe('stop');
		expect(keyword('start')).toBe('start');
		expect(keyword('help')).toBe('help');
		expect(keyword('Stopped the leak, replaced the packing')).toBeNull();
		expect(keyword('yes')).toBeNull();
	});

	it('asks which well and reads a numbered answer', () => {
		expect(choicePrompt(['MLM-204-INJ', 'EEU 14'])).toBe('Which well is your message about? Reply 1 for MLM-204-INJ, 2 for EEU 14.');
		expect(parseChoice('2', 2)).toBe(1);
		expect(parseChoice(' #1. ', 2)).toBe(0);
		expect(parseChoice('3', 2)).toBeNull();
		expect(parseChoice('0', 2)).toBeNull();
		expect(parseChoice('2 is fixed', 2)).toBeNull();
	});

	it('normalises phone numbers to E.164', () => {
		expect(toE164('(505) 555-0142')).toBe('+15055550142');
		expect(toE164('1 505 555 0142')).toBe('+15055550142');
		expect(toE164('+44 7700 900123')).toBe('+447700900123');
		expect(toE164('555-0142')).toBeNull();
		expect(toE164('call me')).toBeNull();
		expect(phoneText('+15055550142')).toBe('(505) 555-0142');
		expect(phoneText('+447700900123')).toBe('+447700900123');
	});
});

describe('Twilio signature', () => {
	const env = { ...process.env };
	afterEach(() => {
		process.env = { ...env };
	});

	it('signs the URL plus sorted parameters, whatever order they arrive in', () => {
		const a = twilioSignature('token', 'https://x.test/api/sms/inbound', [['To', '+1'], ['Body', 'hi'], ['From', '+2']]);
		const b = twilioSignature('token', 'https://x.test/api/sms/inbound', [['From', '+2'], ['To', '+1'], ['Body', 'hi']]);
		expect(a).toBe(b);
		expect(twilioSignature('other', 'https://x.test/api/sms/inbound', [['To', '+1'], ['Body', 'hi'], ['From', '+2']])).not.toBe(a);
	});

	it('accepts only requests signed for the public URL with the auth token', () => {
		process.env.TWILIO_ACCOUNT_SID = 'AC1';
		process.env.TWILIO_AUTH_TOKEN = 'secret';
		process.env.TWILIO_MESSAGING_SERVICE_SID = 'MG1';
		process.env.MCP_OAUTH_ISSUER_URL = 'https://leaco-uat.example.org';
		const params: [string, string][] = [['Body', 'Fixed it'], ['From', '+15055550142']];
		const good = twilioSignature('secret', 'https://leaco-uat.example.org/api/sms/inbound', params);
		expect(verifyTwilio(good, '/api/sms/inbound', params)).toBe(true);
		expect(verifyTwilio(good, '/api/sms/inbound', [['Body', 'Changed'], ['From', '+15055550142']])).toBe(false);
		expect(verifyTwilio(twilioSignature('wrong', 'https://leaco-uat.example.org/api/sms/inbound', params), '/api/sms/inbound', params)).toBe(false);
		expect(verifyTwilio(null, '/api/sms/inbound', params)).toBe(false);
		delete process.env.TWILIO_AUTH_TOKEN;
		expect(verifyTwilio(good, '/api/sms/inbound', params)).toBe(false);
	});
});

describe('Twilio sender', () => {
	const env = { ...process.env };
	afterEach(() => {
		process.env = { ...env };
		vi.unstubAllGlobals();
	});

	/** Send once with a fake Twilio and return the form it posted. */
	async function sentForm(): Promise<URLSearchParams> {
		let body = new URLSearchParams();
		vi.stubGlobal('fetch', async (_url: unknown, init: { body: URLSearchParams }) => {
			body = init.body;
			return new Response(JSON.stringify({ sid: 'SM1', status: 'queued' }), { status: 201 });
		});
		expect(await sendText('+15055550142', 'hi')).toEqual({ ok: true, sid: 'SM1', status: 'queued' });
		return body;
	}

	it('is not set up without a sender', () => {
		process.env.TWILIO_ACCOUNT_SID = 'AC1';
		process.env.TWILIO_AUTH_TOKEN = 'secret';
		delete process.env.TWILIO_MESSAGING_SERVICE_SID;
		delete process.env.TWILIO_FROM_NUMBER;
		expect(textingConfigured()).toBe(false);
		process.env.TWILIO_FROM_NUMBER = '555-0142';
		expect(textingConfigured()).toBe(false);
	});

	it('sends from the number when there is no Messaging Service', async () => {
		process.env.TWILIO_ACCOUNT_SID = 'AC1';
		process.env.TWILIO_AUTH_TOKEN = 'secret';
		delete process.env.TWILIO_MESSAGING_SERVICE_SID;
		process.env.TWILIO_FROM_NUMBER = '+1 (505) 555-0100';
		expect(textingConfigured()).toBe(true);
		const form = await sentForm();
		expect(form.get('From')).toBe('+15055550100');
		expect(form.get('MessagingServiceSid')).toBeNull();
	});

	it('prefers the Messaging Service when both are set', async () => {
		process.env.TWILIO_ACCOUNT_SID = 'AC1';
		process.env.TWILIO_AUTH_TOKEN = 'secret';
		process.env.TWILIO_MESSAGING_SERVICE_SID = 'MG1';
		process.env.TWILIO_FROM_NUMBER = '+15055550100';
		const form = await sentForm();
		expect(form.get('MessagingServiceSid')).toBe('MG1');
		expect(form.get('From')).toBeNull();
	});
});
