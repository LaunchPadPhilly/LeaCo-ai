import { z } from 'zod';

/**
 * Plain-words descriptions in place of file lists: what a group of files (workovers, permits,
 * daily reports…) says about one well, one property as a whole, or nothing in particular.
 * Claude writes one per subject and group from the files' stored text; it is kept and written
 * again only when a file in it changes. Pure: the server part is
 * `src/lib/server/leaco/topicSummaries.ts`.
 *
 * A subject is a well key, `property:<key>` (files about a property that name none of its
 * wells, as on the Documents board) or `none` (files tied to no property).
 */

export type Subject = string;
export const NO_PROPERTY: Subject = 'none';
export const propertySubject = (key: string): Subject => `property:${key}`;

/** The group key a topic is stored under: a Documents group, or "other" for files in none. */
export type TopicGroup = string;
export const OTHER_GROUP: TopicGroup = 'other';

/** The subjects a file is described under, matching the Documents board's boxes. */
export function topicSubjects(doc: { wells: string[]; properties: string[] }, areaOf: (wellKey: string) => string | undefined): Subject[] {
	if (!doc.properties.length) return [NO_PROPERTY];
	const out = new Set<Subject>();
	for (const p of doc.properties) {
		const mine = doc.wells.filter((k) => areaOf(k) === p);
		if (mine.length) for (const k of mine) out.add(k);
		else out.add(propertySubject(p));
	}
	return [...out];
}

/** Text from each file (newest first) that Claude reads; a long file gives its start. */
export const TOPIC_CHARS = 60_000;
export const TOPIC_FILE_CHARS = 12_000;
export const MAX_POINTS = 6;

export type TopicFile = { name: string; folder: string; modifiedAt: string | null; readable: boolean; text: string };

export function topicInput(subject: string, group: string, files: TopicFile[], budget = TOPIC_CHARS, perFile = TOPIC_FILE_CHARS): { text: string; filesRead: number } {
	const parts: string[] = [];
	let used = 0;
	let filesRead = 0;
	const skipped: string[] = [];
	for (const f of files) {
		const head = `=== File: ${f.name} (folder: ${f.folder || 'top folder'}; last changed ${f.modifiedAt?.slice(0, 10) ?? 'unknown'}) ===`;
		if (!f.readable || !f.text.trim()) {
			skipped.push(f.name);
			continue;
		}
		const room = Math.min(perFile, budget - used);
		if (room < 500) {
			skipped.push(f.name);
			continue;
		}
		const text = f.text.trim().slice(0, room);
		parts.push(`${head}\n${text}${f.text.trim().length > text.length ? '\n[…rest of the file not included]' : ''}`);
		used += text.length;
		filesRead++;
	}
	const note = skipped.length ? `\n\n${skipped.length} more file(s) not included (unreadable scans or images, or over the length limit): ${skipped.slice(0, 20).join('; ')}` : '';
	return { text: `Subject: ${subject}\nCategory: ${group}\n\n${parts.join('\n\n')}${note}`, filesRead };
}

export const TOPIC_SYSTEM = `You explain LeaCo's stored files to its owners and field staff. LeaCo is an oil and gas operator in southeast New Mexico; its people are not technical and want to know, without opening any file, what is going on.

You are given the files of one category (for example workovers and repairs, permits, violations, daily reports, well files) about one subject: a single well or injector, a whole property, or files tied to no property. Write:
- "summary": two to four short sentences in plain words: what these files show about the subject, what happened most recently and when, and anything still open or asked of LeaCo (with the deadline).
- "points": up to ${MAX_POINTS} short dated points, newest first, each "Mon D, YYYY: what happened" (or "Undated: …"). For violations, one point per violation: when, what was cited, the due date, and whether LeaCo answered if the files show it. For tests, the date, the test and the result.

Rules:
- Only what concerns the subject. A file may cover several wells: leave out what it says about the others.
- Use only what the text says. Never guess, and never fill a gap with what such files usually say. Copy numbers, names and dates exactly.
- Several files can be copies or versions of one document: describe it once.
- If the files are too thin or garbled to tell, say so plainly in the summary and give no points.
- No headings, no markdown, no file names unless needed to tell two documents apart, no advice.`;

/** JSON schema for structured output (output_config.format). */
export const TOPIC_SCHEMA = {
	type: 'object',
	properties: {
		summary: { type: 'string' },
		points: { type: 'array', items: { type: 'string' } }
	},
	required: ['summary', 'points'],
	additionalProperties: false
} as const;

export const TopicOutput = z.object({
	summary: z.string().trim().min(1).max(2_000),
	points: z.array(z.string().trim().max(400)).transform((p) => p.filter(Boolean).slice(0, MAX_POINTS))
});
export type TopicOutput = z.infer<typeof TopicOutput>;

/** Bumped when the prompt changes, so every description is written again. */
export const TOPIC_PROMPT = 'v1';

/** What a stored description was written from: the prompt and each file's version, in a fixed order. */
export function topicFingerprint(files: { id: string; version: string }[]): string {
	return [TOPIC_PROMPT, ...files.map((f) => `${f.id}:${f.version}`).sort()].join('|');
}
