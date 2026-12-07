import type { PageServerLoad } from './$types';

/**
 * Green Button Connect callback (redirect URI, registered with Xcel Energy for production only).
 * After a customer approves sharing their usage data at Xcel, Xcel sends their browser here with
 * an authorization code (or an error). Exchanging the code needs the client id and secret Xcel
 * issues after registration, so for now the page only confirms what came back. The code is never
 * logged or stored: it is single-use and expires within minutes.
 */
export const load: PageServerLoad = ({ url, setHeaders }) => {
	// The URL holds the code: keep it out of caches and out of the Referer of any later request.
	setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });

	const error = url.searchParams.get('error');
	if (error) {
		console.warn(`[greenbutton] callback: authorization refused (${error.slice(0, 40)})`);
		return { outcome: 'refused' as const, error: error.slice(0, 80) };
	}
	if (url.searchParams.get('code')) {
		console.info('[greenbutton] callback: authorization code received');
		return { outcome: 'received' as const, error: null };
	}
	return { outcome: 'empty' as const, error: null };
};
