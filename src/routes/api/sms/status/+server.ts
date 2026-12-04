import { updateDelivery } from '$lib/server/dispatch/jobs';
import { verifyTwilio } from '$lib/server/sms/twilio';
import type { RequestHandler } from './$types';

/** Twilio's delivery-status callback for texts LeaCo sent. Public; signature-checked. */
export const POST: RequestHandler = async ({ request, url }) => {
	const form = await request.formData();
	const params = [...form.entries()].map(([k, v]) => [k, String(v)] as [string, string]);
	if (!verifyTwilio(request.headers.get('x-twilio-signature'), url.pathname + url.search, params)) {
		return new Response('Forbidden', { status: 403 });
	}
	const sid = String(form.get('MessageSid') ?? '');
	const status = String(form.get('MessageStatus') ?? '');
	if (sid && status) await updateDelivery(sid, status).catch(() => undefined);
	return new Response(null, { status: 204 });
};
