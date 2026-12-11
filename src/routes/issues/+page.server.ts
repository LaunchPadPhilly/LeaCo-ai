import { fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { hasGrantedScope, isAdmin, requireAdminApi } from '$lib/server/auth/guards';
import { issueLease, locations } from '$lib/leaco/issues/locations';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import { readLiveSnapshot } from '$lib/server/leaco/amplifiedSync';
import { ArchiveInput, archiveIssue, bringBack, listIssues, markContractorSent, refreshIssues } from '$lib/server/leaco/issues';
import { fixedLines } from '$lib/leaco/dispatch/message';
import { draftDescription, draftingConfigured } from '$lib/server/dispatch/draft';
import { type ContractorOption, DispatchInput, factsForIssue, listContractors, markSeen, sendDispatch, setReport, type Thread, threadsFor } from '$lib/server/dispatch/jobs';
import { textingTrial } from '$lib/server/settings';
import { textingConfigured } from '$lib/server/sms/twilio';
import type { Actions, PageServerLoad } from './$types';

/**
 * Issues (direction A phase 2). Everyone signed in can see them; only admins change their
 * status (owner decision A3). Actions re-check the admin role and validate input with Zod.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`);
	// The issue check runs in the background (it also runs every 15 min from `init`): the page
	// lists the stored issues straight away instead of waiting for it.
	void refreshIssues();
	const { issues: rows, rules } = await listIssues();
	// Each issue's lease comes from Amplified's current copy (no extra API call); without one,
	// issues still group by property and the lease reads "not known".
	const live = await readLiveSnapshot();
	const snapshot = live.status === 'none' ? null : live.snapshot;
	// A well the dashboard hasn't matched to a state record has no property on its issue; its
	// Amplified lease still says which property it's on.
	const leaseProperty = new Map((snapshot?.leases ?? []).map((l) => [l.name, PROPERTIES[l.area].name]));
	const issues = rows.map((r) => {
		const lease = issueLease(r.assetKey, snapshot);
		return { ...r, lease, property: r.property ?? (lease ? (leaseProperty.get(lease) ?? null) : null) };
	});
	const canChange = isAdmin(locals.user);
	// Text threads carry contractors' phone numbers: admins only. A database problem hides them, not the page.
	const [threads, contractors]: [Record<string, Thread[]>, ContractorOption[]] = canChange
		? await Promise.all([threadsFor(issues.map((i) => i.id)).catch(() => ({})), listContractors().catch(() => [])])
		: [{}, []];
	return {
		issues,
		rules,
		locations: locations(snapshot, issues),
		canChange,
		// State notices link to their files on the Documents tab, which needs the documents grant.
		canReadDocs: hasGrantedScope(locals.user, 'DOCUMENTS_READ'),
		threads,
		contractors,
		texting: { sms: textingConfigured(), claude: draftingConfigured(), trial: canChange && (await textingTrial()) }
	};
};

const ids = (data: FormData) =>
	z
		.array(z.string().min(1).max(64))
		.min(1)
		.max(200)
		.safeParse(data.getAll('id').map(String));

const issueId = (data: FormData) => z.string().min(1).max(64).safeParse(String(data.get('id') ?? ''));

export const actions: Actions = {
	/** Text contractor: the description drafted by Claude (or the fixed template), and the lines code adds after it. */
	draft: async ({ request, locals }) => {
		requireAdminApi(locals.user);
		const id = issueId(await request.formData());
		if (!id.success) return fail(400, { message: 'Pick an issue.' });
		const facts = await factsForIssue(id.data);
		if (!facts) return fail(404, { message: 'That issue no longer exists.' });
		const draft = await draftDescription(facts);
		return { draft: { issueId: id.data, text: draft.text, byClaude: draft.byClaude, fixed: fixedLines(facts.location) } };
	},

	/** Text contractor: send it, file the job, and mark the issue contractor sent. */
	text: async ({ request, locals }) => {
		const actor = requireAdminApi(locals.user).id;
		const data = await request.formData();
		const field = (k: string) => (data.get(k) == null ? undefined : String(data.get(k)));
		const input = DispatchInput.safeParse(
			field('contractorId')
				? { issueId: field('id'), description: field('description'), contractorId: field('contractorId') }
				: { issueId: field('id'), description: field('description'), name: field('name'), company: field('company'), phone: field('phone'), consent: field('consent') }
		);
		if (!input.success) return fail(400, { message: 'Pick a contractor, or enter their name, mobile number and how they agreed to texts. The message can be up to 600 characters.' });
		const r = await sendDispatch(input.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: 'Texted. Their reply will show on this issue under Contractor sent.' };
	},

	/** An admin opened an issue's text thread. */
	seen: async ({ request, locals }) => {
		requireAdminApi(locals.user);
		const id = issueId(await request.formData());
		if (id.success) await markSeen(id.data);
		return { seen: true };
	},

	/** Make a reply the job's repair report. */
	report: async ({ request, locals }) => {
		const actor = requireAdminApi(locals.user).id;
		const id = issueId(await request.formData());
		if (!id.success) return fail(400, { message: 'Pick a reply.' });
		const r = await setReport(id.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: 'Marked as the repair report.' };
	},

	contractor: async ({ request, locals }) => {
		const actor = requireAdminApi(locals.user).id;
		const data = await request.formData();
		const parsed = ids(data);
		if (!parsed.success) return fail(400, { message: 'Pick at least one issue.' });
		const note = z.string().trim().max(500).safeParse(String(data.get('note') ?? ''));
		for (const id of parsed.data) {
			const r = await markContractorSent(id, actor, note.success && note.data ? note.data : null);
			if (!r.ok) return fail(409, { message: r.message });
		}
		return { done: parsed.data.length === 1 ? 'Marked as contractor sent.' : `${parsed.data.length} issues marked as contractor sent.` };
	},

	archive: async ({ request, locals }) => {
		const actor = requireAdminApi(locals.user).id;
		const data = await request.formData();
		const parsed = ids(data);
		if (!parsed.success) return fail(400, { message: 'Pick at least one issue.' });
		for (const id of parsed.data) {
			const input = ArchiveInput.safeParse({
				id,
				reason: data.get('reason'),
				returnOn: data.get('returnOn') ? String(data.get('returnOn')) : undefined,
				note: data.get('note') ? String(data.get('note')) : undefined
			});
			if (!input.success) return fail(400, { message: 'Choose why it doesn’t need attention now. A note can be up to 500 characters.' });
			const r = await archiveIssue(input.data, actor);
			if (!r.ok) return fail(409, { message: r.message });
		}
		return { done: parsed.data.length === 1 ? 'Archived. It comes back if it gets worse.' : `${parsed.data.length} issues archived.` };
	},

	back: async ({ request, locals }) => {
		const actor = requireAdminApi(locals.user).id;
		const parsed = ids(await request.formData());
		if (!parsed.success) return fail(400, { message: 'Pick at least one issue.' });
		for (const id of parsed.data) {
			const r = await bringBack(id, actor);
			if (!r.ok) return fail(409, { message: r.message });
		}
		return { done: 'Back on the open list.' };
	}
};
