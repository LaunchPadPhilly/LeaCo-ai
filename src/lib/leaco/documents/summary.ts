import { z } from 'zod';

/**
 * "What's in this file" on the Documents file page: what Claude is given and what it must
 * return. Pure, so it can be tested without the API. The server part is
 * `src/lib/server/documents/summarize.ts`.
 */

/** About 30k tokens of text: enough for nearly every file; a longer one is read from the start. */
export const SUMMARY_CHARS = 120_000;
export const MAX_FACTS = 8;

export type SummaryDoc = {
	name: string;
	folder: string;
	kind: string;
	pageCount: number;
	email: { subject: string | null; from: string | null; sentAt: string | null } | null;
};

const KIND: Record<string, string> = {
	PDF: 'PDF',
	DOCX: 'Word document',
	MSG: 'email',
	KMZ: 'map file (placemark names and descriptions)',
	SPREADSHEET: 'spreadsheet (one part per sheet)',
	PRESENTATION: 'slide deck (one part per slide)',
	OTHER: 'file'
};

/** The text Claude reads: a short header, then the pages from the start until the budget runs out. */
export function summaryInput(doc: SummaryDoc, pages: { n: number; text: string }[], budget = SUMMARY_CHARS): { text: string; pagesRead: number } {
	const head = [
		`File name: ${doc.name}`,
		`Folder: ${doc.folder || '(top folder)'}`,
		`Kind: ${KIND[doc.kind] ?? 'file'}`,
		...(doc.email?.subject ? [`Email subject: ${doc.email.subject}`] : []),
		...(doc.email?.from ? [`Email from: ${doc.email.from}`] : []),
		...(doc.email?.sentAt ? [`Email sent: ${doc.email.sentAt}`] : [])
	].join('\n');
	const parts: string[] = [];
	let used = 0;
	let pagesRead = 0;
	for (const p of pages) {
		const text = p.text.trim();
		if (!text) {
			pagesRead++;
			continue;
		}
		if (used + text.length > budget) {
			// Always give at least part of the first page.
			if (!parts.length) {
				parts.push(`[Part ${p.n}]\n${text.slice(0, budget)}`);
				pagesRead++;
			}
			break;
		}
		parts.push(`[Part ${p.n}]\n${text}`);
		used += text.length;
		pagesRead++;
	}
	const partial = pagesRead < Math.max(doc.pageCount, pages.length);
	const note = partial ? `\n\nOnly the first ${pagesRead} of ${Math.max(doc.pageCount, pages.length)} parts are included.` : '';
	return { text: `${head}${note}\n\n${parts.join('\n\n')}`, pagesRead };
}

export const SUMMARY_SYSTEM = `You explain stored files to the owners and field staff of LeaCo, an oil and gas operator in southeast New Mexico. They are not technical and want to know, without reading it, what a file is and what it says.

Write:
- "summary": two to four short sentences in plain words. Say what kind of document it is, who it is from and to (when shown), what it is about, and anything someone at LeaCo is asked to do, with the deadline if there is one.
- "facts": up to ${MAX_FACTS} short key facts as "Label: value", the ones an owner would look for: wells (name and number, or API number), lease or property, dates and deadlines, amounts, volumes or prices, the other party, permit or order numbers, and the result of a test or inspection. Leave out anything the text doesn't give.

Rules:
- Use only what the text says. Never guess, and never fill a gap with what such documents usually say.
- Copy numbers, names and dates exactly. Write dates like "Dec 9, 2025".
- If only part of the file was included, describe that part and don't speculate about the rest.
- If the text is too thin or garbled to tell what the file is, say so plainly in the summary and give no facts.
- No headings, no markdown, no advice, and no opinion on whether anything is good or bad.`;

/** JSON schema for structured output (output_config.format). */
export const SUMMARY_SCHEMA = {
	type: 'object',
	properties: {
		summary: { type: 'string', description: 'Two to four short sentences in plain words.' },
		facts: { type: 'array', items: { type: 'string' }, description: `Up to ${MAX_FACTS} key facts as "Label: value".` }
	},
	required: ['summary', 'facts'],
	additionalProperties: false
} as const;

export const SummaryOutput = z.object({
	summary: z.string().trim().min(1).max(2_000),
	facts: z
		.array(z.string().trim().max(300))
		.transform((f) => f.filter(Boolean).slice(0, MAX_FACTS))
});
export type SummaryOutput = z.infer<typeof SummaryOutput>;

/** The file version a stored summary belongs to: the content hash, or the last change time. */
export function summaryVersion(doc: { contentHash: string | null; updatedAt: Date }): string {
	return (doc.contentHash ?? `t:${doc.updatedAt.toISOString()}`).slice(0, 120);
}
