import { saysShutIn } from '../issues/conditions';
import type { LiveNote } from '../ops/live';

/**
 * A well's pumper notes for the well page: every note Amplified holds for it, newest first.
 * Amplified keeps the history, so nothing is stored here; when the history can't be read the
 * latest note from the sync stands in. Pure: no server imports.
 */
export type PumperNote = {
	/** ISO time, or null if Amplified gave none. */
	at: string | null;
	author: string | null;
	text: string;
	/** Says to keep the well off (the note-conflict rule's reading). */
	shutIn: boolean;
};

export type PumperNotes = {
	notes: PumperNote[];
	/** False when only the latest note could be read. */
	complete: boolean;
};

type RawNote = { at: string | null; author: string | null; text: string | null };

export function pumperNotes(history: RawNote[] | null, latest: LiveNote | null | undefined): PumperNotes {
	const source: RawNote[] = history ?? (latest ? [latest] : []);
	const seen = new Set<string>();
	const notes: PumperNote[] = [];
	for (const n of source) {
		const text = n.text?.trim();
		if (!text) continue;
		const id = `${n.at ?? ''}|${text}`;
		if (seen.has(id)) continue;
		seen.add(id);
		notes.push({ at: n.at, author: n.author?.trim() || null, text, shutIn: saysShutIn(text) });
	}
	notes.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
	return { notes, complete: history !== null };
}
