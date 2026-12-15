import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { DispatchFacts } from '$lib/leaco/dispatch/facts';
import { MAX_DESCRIPTION, tripTemplate } from '$lib/leaco/dispatch/message';

/**
 * Drafts the description part of a contractor text with Claude (Sonnet 5.5) from the issue's
 * facts. The admin always sees and can edit it before sending; the location, reply request
 * and opt-out lines are added by code (message.ts), never by Claude. Any failure, refusal or
 * timeout falls back to the fixed template, so sending never depends on this call.
 *
 * Key: ANTHROPIC_API_KEY (optional). Nothing about the facts or the draft is logged.
 */
const MODEL = 'claude-sonnet-5-5';
const TIMEOUT_MS = 8_000;

const SYSTEM = `You write the opening of a text message from LeaCo, an oil and gas operator in New Mexico, to a field contractor about a problem at one of its wells or water injectors.

Rules:
- At most about 300 characters, plain words a field crew uses. One to three short sentences.
- Say which well it is and what kind (producing well or injector), what is happening, and why the dashboard flagged it (the "whyFlagged" rule), using the recent readings when they help.
- Use only facts given to you. Do not guess at causes or tell them how to fix it. Do not invent numbers or dates; write dates like "Nov 29".
- Do not name any LeaCo staff, and do not add a greeting, sign-off, location, link or opt-out line (those are added separately).
- Start with the well name. Do not start with "LeaCo:".
- When you are given several issues, they are one trip for the same contractor: cover each well briefly in the same message, at most about 450 characters in all.
- Do not say when the job is needed; that line is added separately.`;

const Draft = z.object({ message: z.string().trim().min(1).max(MAX_DESCRIPTION) });

export type DraftResult = { text: string; byClaude: true } | { text: string; byClaude: false; reason: 'not_set_up' | 'failed' };

export function draftingConfigured(): boolean {
	return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/** One issue, or several on one trip (the first is the one the panel opened on). */
export async function draftDescription(facts: DispatchFacts | DispatchFacts[]): Promise<DraftResult> {
	const list = Array.isArray(facts) ? facts : [facts];
	const fallback = (reason: 'not_set_up' | 'failed'): DraftResult => ({ text: tripTemplate(list), byClaude: false, reason });
	if (!draftingConfigured()) return fallback('not_set_up');

	// Location is added by code; Claude doesn't need it.
	const strip = ({ location: _location, ...rest }: DispatchFacts) => rest;
	const forClaude = list.length === 1 ? strip(list[0]) : { issues: list.map(strip) };
	try {
		const client = new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 0 });
		const response = await client.beta.messages.create({
			model: MODEL,
			max_tokens: 1024,
			betas: ['server-side-fallback-2026-07-01'],
			fallbacks: 'default',
			// No extended thinking: a short, factual rewrite. Low effort keeps it quick.
			thinking: { type: 'between_tools' },
			output_config: {
				effort: 'low',
				format: {
					type: 'json_schema',
					schema: {
						type: 'object',
						properties: { message: { type: 'string', description: 'The opening of the text, at most about 300 characters (450 for several issues).' } },
						required: ['message'],
						additionalProperties: false
					}
				}
			},
			system: SYSTEM,
			messages: [{ role: 'user', content: `Facts about the ${list.length === 1 ? 'issue' : 'issues on this trip'} (JSON):\n${JSON.stringify(forClaude, null, 2)}` }]
		});
		if (response.stop_reason !== 'end_turn') {
			console.warn(`[dispatch] draft not used: stop_reason ${response.stop_reason}`);
			return fallback('failed');
		}
		const text = response.content.find((b) => b.type === 'text');
		const parsed = text && text.type === 'text' ? Draft.safeParse(JSON.parse(text.text)) : null;
		if (!parsed?.success) {
			console.warn('[dispatch] draft not used: output did not match the schema');
			return fallback('failed');
		}
		return { text: parsed.data.message, byClaude: true };
	} catch (e) {
		console.warn(`[dispatch] draft failed: ${e instanceof Anthropic.APIError ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'error'}`);
		return fallback('failed');
	}
}
