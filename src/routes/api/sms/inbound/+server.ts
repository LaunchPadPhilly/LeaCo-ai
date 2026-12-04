import { receiveText } from '$lib/server/dispatch/jobs';
import { twiml, verifyTwilio } from '$lib/server/sms/twilio';
import type { RequestHandler } from './$types';

/**
 * Twilio's incoming-message webhook (Text contractor): a contractor's reply in the text thread.
 * Public, so every request must carry a valid X-Twilio-Signature. Logs never hold the number
 * or the text.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const form = await request.formData();
	const params = [...form.entries()].map(([k, v]) => [k, String(v)] as [string, string]);
	if (!verifyTwilio(request.headers.get('x-twilio-signature'), url.pathname + url.search, params)) {
		return new Response('Forbidden', { status: 403 });
	}
	const get = (k: string) => String(form.get(k) ?? '');
	const count = Math.min(10, Number(get('NumMedia')) || 0);
	const media = Array.from({ length: count }, (_, i) => get(`MediaUrl${i}`)).filter(Boolean);
	try {
		const reply = await receiveText({ from: get('From'), body: get('Body'), sid: get('MessageSid'), media });
		return twiml(reply ?? undefined);
	} catch (e) {
		console.error(`[sms] inbound failed: ${e instanceof Error ? e.name : 'error'}`);
		// 500 makes Twilio retry; the message SID keeps a retry from filing it twice.
		return new Response('Error', { status: 500 });
	}
};
