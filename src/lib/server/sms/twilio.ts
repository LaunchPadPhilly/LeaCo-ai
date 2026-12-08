import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Twilio Programmable Messaging, server side only (Text contractor). Phone numbers, message
 * bodies and credentials never go to the logs.
 *
 * Keys (optional; without them the Issues page says texting isn't set up): TWILIO_ACCOUNT_SID,
 * TWILIO_AUTH_TOKEN, and a sender: TWILIO_MESSAGING_SERVICE_SID (preferred: carrier (A2P 10DLC)
 * registration attaches to a Messaging Service, which also handles STOP/START/HELP) or
 * TWILIO_FROM_NUMBER (LeaCo's Twilio number in E.164, enough for testing). The service wins
 * when both are set. Webhook URLs are built from MCP_OAUTH_ISSUER_URL, the web app's public origin.
 */

type Sender = { service: string } | { from: string };
type Config = { sid: string; token: string; sender: Sender; origin: string | null };

function config(): Config | null {
	const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
	const token = process.env.TWILIO_AUTH_TOKEN?.trim();
	const service = process.env.TWILIO_MESSAGING_SERVICE_SID?.trim();
	const from = process.env.TWILIO_FROM_NUMBER?.trim().replace(/[\s().-]/g, '');
	if (!sid || !token) return null;
	const sender: Sender | null = service ? { service } : from && /^\+[1-9]\d{7,14}$/.test(from) ? { from } : null;
	if (!sender) return null;
	return { sid, token, sender, origin: publicOrigin() };
}

function publicOrigin(): string | null {
	const raw = process.env.MCP_OAUTH_ISSUER_URL?.trim();
	if (!raw) return null;
	try {
		return new URL(raw).origin;
	} catch {
		return null;
	}
}

export function textingConfigured(): boolean {
	return config() !== null;
}

/**
 * Twilio trial accounts accept only these message bodies: the template's name, which Twilio
 * swaps for its sample text (error 572006 otherwise, even for a copy of that text).
 */
export const TRIAL_TEMPLATES = [
	'sms_appointment_reminders',
	'sms_internal_alerts',
	'sms_account_alerts',
	'sms_order_confirmation',
	'sms_delivery_updates',
	'sms_customer_support',
	'sms_event_notifications',
	'sms_feedback_surveys',
	'sms_marketing_promotions',
	'sms_2fa'
] as const;

/**
 * The trial template this message names, or null. Only used while trial mode is on (Admin →
 * Texting, textingTrial in settings.ts): such a message is sent bare, without the location or
 * STOP lines.
 */
export function trialTemplate(text: string): string | null {
	const t = text.trim();
	return (TRIAL_TEMPLATES as readonly string[]).includes(t) ? t : null;
}

export type SendResult = { ok: true; sid: string; status: string } | { ok: false; message: string };

/** Send one text. The status callback is set only when the public origin is https (Twilio needs to reach it). */
export async function sendText(to: string, body: string): Promise<SendResult> {
	const c = config();
	if (!c) return { ok: false, message: 'Texting isn’t set up on this server yet.' };
	const form = new URLSearchParams({ To: to, Body: body });
	if ('service' in c.sender) form.set('MessagingServiceSid', c.sender.service);
	else form.set('From', c.sender.from);
	if (c.origin?.startsWith('https://')) form.set('StatusCallback', `${c.origin}/api/sms/status`);
	try {
		const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(c.sid)}/Messages.json`, {
			method: 'POST',
			headers: {
				authorization: `Basic ${Buffer.from(`${c.sid}:${c.token}`).toString('base64')}`,
				'content-type': 'application/x-www-form-urlencoded'
			},
			body: form,
			signal: AbortSignal.timeout(15_000)
		});
		const data = (await res.json().catch(() => null)) as { sid?: string; status?: string; code?: number } | null;
		if (!res.ok || !data?.sid) {
			// Twilio's error code only: its message can repeat the phone number.
			console.warn(`[sms] send failed: HTTP ${res.status}${data?.code ? `, Twilio error ${data.code}` : ''}`);
			return { ok: false, message: twilioMessage(data?.code) };
		}
		return { ok: true, sid: data.sid, status: data.status ?? 'queued' };
	} catch (e) {
		console.warn(`[sms] send failed: ${e instanceof Error ? e.name : 'error'}`);
		return { ok: false, message: 'Couldn’t reach Twilio. The text was not sent; try again.' };
	}
}

/** Words for the Twilio errors an admin can do something about. */
function twilioMessage(code: number | undefined): string {
	if (code === 21610) return 'That number has replied STOP, so it can’t be texted until it replies START.';
	if (code === 21211 || code === 21614) return 'That doesn’t look like a number that can get texts. Check it and try again.';
	if (code === 21408) return 'Texting that country isn’t turned on for LeaCo’s Twilio account.';
	return 'Twilio didn’t accept the text. It was not sent; try again or check Twilio’s logs.';
}

/**
 * Twilio's request signature (X-Twilio-Signature): HMAC-SHA1 of the public URL followed by each
 * POST parameter's name and value, sorted by name, keyed by the auth token.
 */
export function twilioSignature(token: string, url: string, params: [string, string][]): string {
	const sorted = [...params].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	const data = url + sorted.map(([k, v]) => k + v).join('');
	return createHmac('sha1', token).update(data, 'utf8').digest('base64');
}

/**
 * Check a webhook request came from Twilio. `pathAndQuery` is the request's path and query;
 * the URL Twilio signed is rebuilt on the public origin, since the app sits behind the ALB.
 */
export function verifyTwilio(signature: string | null, pathAndQuery: string, params: [string, string][]): boolean {
	const c = config();
	if (!c || !c.origin || !signature) return false;
	const expected = Buffer.from(twilioSignature(c.token, c.origin + pathAndQuery, params));
	const given = Buffer.from(signature);
	return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Fetch a picture a contractor sent (Twilio media URLs need the account's credentials). */
export async function fetchMedia(url: string): Promise<Response | null> {
	const c = config();
	if (!c) return null;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	// Only Twilio's own media host: the stored URL came from a webhook, but never send credentials elsewhere.
	if (parsed.protocol !== 'https:' || parsed.hostname !== 'api.twilio.com') return null;
	try {
		const res = await fetch(parsed, {
			headers: { authorization: `Basic ${Buffer.from(`${c.sid}:${c.token}`).toString('base64')}` },
			signal: AbortSignal.timeout(15_000)
		});
		return res.ok ? res : null;
	} catch {
		return null;
	}
}

/** TwiML reply: one message, or nothing. */
export function twiml(message?: string): Response {
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	const xml = `<?xml version="1.0" encoding="UTF-8"?><Response>${message ? `<Message>${esc(message)}</Message>` : ''}</Response>`;
	return new Response(xml, { headers: { 'content-type': 'text/xml' } });
}
