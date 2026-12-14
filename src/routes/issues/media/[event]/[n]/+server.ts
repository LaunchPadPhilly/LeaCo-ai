import { error } from '@sveltejs/kit';
import { requirePermissionApi } from '$lib/server/auth/guards';
import { mediaUrl } from '$lib/server/dispatch/jobs';
import { fetchMedia } from '$lib/server/sms/twilio';
import type { RequestHandler } from './$types';

/** A picture a contractor texted, fetched from Twilio with the server's credentials. Only people who can see contractor threads. */
export const GET: RequestHandler = async ({ locals, params }) => {
	requirePermissionApi(locals.user, ['CONTRACTORS_READ', 'CONTRACTORS_TEXT']);
	const n = Number(params.n);
	if (!/^[a-z0-9]{1,64}$/i.test(params.event) || !Number.isInteger(n) || n < 0 || n > 9) throw error(404, 'Not found');
	const url = await mediaUrl(params.event, n);
	const res = url ? await fetchMedia(url) : null;
	const type = res?.headers.get('content-type') ?? '';
	// Pictures only: anything else Twilio stored (e.g. a vCard) isn't shown inline.
	if (!res || !/^image\/(jpeg|png|gif|webp|heic|heif)$/i.test(type)) throw error(404, 'Picture not available');
	return new Response(res.body, {
		headers: { 'content-type': type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' }
	});
};
