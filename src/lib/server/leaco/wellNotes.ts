import { operatorNotes } from '$lib/server/amplified/operations';

/**
 * One well's pumper notes from Amplified, for the well page (`src/lib/leaco/wells/notes.ts`).
 * One GET per well, kept 5 minutes so reloading the page doesn't ask again. Returns null when
 * Amplified can't be read (no key, unknown asset, request failed); the page then shows the
 * latest note from the sync. Note text never goes to logs.
 */

const DAYS = 1098; // the longest window Amplified's notes tool reads (3 years)
const MAX = 500;
const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; notes: Note[] | null }>();

type Note = { at: string | null; author: string | null; text: string };

export async function notesForWell(customerAssetId: string): Promise<Note[] | null> {
	const hit = cache.get(customerAssetId);
	if (hit && Date.now() - hit.at < TTL_MS) return hit.notes;
	let notes: Note[] | null;
	try {
		const r = await operatorNotes({ ids: [customerAssetId], days: DAYS, maxNotes: MAX, includeActivity: false });
		notes = r.errors.length ? null : r.notes.map((n) => ({ at: n.at, author: n.author, text: n.text }));
	} catch (err) {
		console.error('[well notes] not read:', err instanceof Error ? err.name : 'unknown error');
		notes = null;
	}
	cache.set(customerAssetId, { at: Date.now(), notes });
	if (cache.size > 500) cache.delete(cache.keys().next().value!);
	return notes;
}
