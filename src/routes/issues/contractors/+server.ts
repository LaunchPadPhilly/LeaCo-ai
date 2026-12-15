import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** The contractor list moved to its own page, /contractors; old links and bookmarks land there. */
export const GET: RequestHandler = () => {
	throw redirect(308, '/contractors');
};
