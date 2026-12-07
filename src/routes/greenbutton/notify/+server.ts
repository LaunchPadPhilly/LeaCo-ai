import { isBatchList, MAX_NOTIFY_BYTES, notificationResources } from '$lib/greenbutton/notify';
import type { RequestHandler } from './$types';

/**
 * Green Button Connect Notify URI (registered with Xcel Energy for production only). The
 * utility POSTs an ESPI BatchList here when a customer's new usage data is ready. Public: the
 * utility sends no session. Until LeaCo AI has Xcel client credentials there is nothing to
 * fetch, so the notice is acknowledged and only its size is logged, never the links (they
 * carry subscription ids).
 */
export const POST: RequestHandler = async ({ request }) => {
	const declared = Number(request.headers.get('content-length') ?? 0);
	if (declared > MAX_NOTIFY_BYTES) return new Response('Payload too large', { status: 413 });

	const body = await request.text();
	if (body.length > MAX_NOTIFY_BYTES) return new Response('Payload too large', { status: 413 });
	if (!isBatchList(body)) {
		console.warn('[greenbutton] notify: body is not an ESPI BatchList');
		return new Response('Expected an ESPI BatchList', { status: 400 });
	}

	const resources = notificationResources(body);
	console.info(`[greenbutton] notify: ${resources.length} resource link(s) received`);
	return new Response(null, { status: 200 });
};

/** A plain answer for anyone (or any registration check) that opens the URL. */
export const GET: RequestHandler = () =>
	new Response('Green Button notification endpoint. The utility POSTs an ESPI BatchList here.\n', {
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
	});
