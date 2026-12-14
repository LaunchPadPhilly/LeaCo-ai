import { fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { canSeeContractorThreads, hasGrantedScope, hasPermission, hasSomePermission, requirePermissionApi } from '$lib/server/auth/guards';
import { issueLease, locations } from '$lib/leaco/issues/locations';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import { readLiveSnapshot } from '$lib/server/leaco/amplifiedSync';
import { ArchiveInput, archiveIssue, bringBack, listIssues, markContractorSent, refreshIssues } from '$lib/server/leaco/issues';
import { fixedLines } from '$lib/leaco/dispatch/message';
import { draftDescription, draftingConfigured } from '$lib/server/dispatch/draft';
import { AssignInput, assignedTo, assignJob, type ContractorOption, factsForIssue, listContractors, markSeen, setReport, type Thread, threadsFor } from '$lib/server/dispatch/jobs';
import { MAX_TRIP } from '$lib/leaco/dispatch/assign';
import { textingTrial } from '$lib/server/settings';
import { textingConfigured } from '$lib/server/sms/twilio';
import type { Actions, PageServerLoad } from './$types';

/**
 * Issues (direction A phase 2). Everyone signed in can see them. Changing their status needs
 * Manage issues; texting contractors needs Text contractors; the text threads need See or Text
 * contractors (site permissions, guards.ts). Actions re-check and validate input with Zod.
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
	const canChange = hasPermission(locals.user, 'ISSUES_MANAGE');
	const canText = hasPermission(locals.user, 'CONTRACTORS_TEXT');
	const canSeeThreads = canSeeContractorThreads(locals.user);
	// Text threads and the contractor list carry phone numbers, so only for those permissions. A
	// database problem hides them, not the page.
	const [threads, contractors, assigned]: [Record<string, Thread[]>, ContractorOption[], Awaited<ReturnType<typeof assignedTo>>] = await Promise.all([
		canSeeThreads ? threadsFor(issues.map((i) => i.id)).catch(() => ({})) : {},
		canText ? listContractors().catch(() => []) : [],
		// Who each contractor-sent issue went to ("Assigned to …"): contractor names, like the threads.
		canSeeThreads ? assignedTo(issues.filter((i) => i.status === 'CONTRACTOR_SENT').map((i) => i.id)).catch(() => ({})) : {}
	]);
	return {
		issues,
		rules,
		locations: locations(snapshot, issues),
		canChange,
		canText,
		canSeeThreads,
		canSeeContractors: hasSomePermission(locals.user, ['CONTRACTORS_READ', 'CONTRACTORS_MANAGE']),
		// State notices link to their files on the Documents tab, which needs the documents grant.
		canReadDocs: hasGrantedScope(locals.user, 'DOCUMENTS_READ'),
		threads,
		contractors,
		assigned,
		texting: { sms: textingConfigured(), claude: draftingConfigured(), trial: canText && (await textingTrial()) }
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
	/**
	 * Assign panel: the message drafted by Claude (or the fixed wording) for the issue, or for
	 * several on one trip (`id` repeated, the panel's issue first), and the lines code adds after it.
	 */
	draft: async ({ request, locals }) => {
		requirePermissionApi(locals.user, 'CONTRACTORS_TEXT');
		const parsed = z.array(z.string().min(1).max(64)).min(1).max(MAX_TRIP).safeParse((await request.formData()).getAll('id').map(String));
		if (!parsed.success) return fail(400, { message: 'Pick an issue.' });
		const facts = (await Promise.all(parsed.data.map(factsForIssue))).filter((f) => f !== null);
		if (facts.length !== parsed.data.length) return fail(404, { message: 'An issue you picked no longer exists. Reload the page.' });
		const draft = await draftDescription(facts);
		return { draft: { issueIds: parsed.data, text: draft.text, byClaude: draft.byClaude, fixed: fixedLines(facts[0].location) } };
	},

	/**
	 * Assign: the issue (and any added to the same trip) goes to one contractor, needed today,
	 * tomorrow or this week; texted (`text=true`) or recorded without a text. Marks each issue
	 * contractor sent.
	 */
	assign: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_TEXT').id;
		const data = await request.formData();
		const field = (k: string) => (data.get(k) == null || data.get(k) === '' ? undefined : String(data.get(k)));
		const base = { issueIds: data.getAll('id').map(String), need: field('need'), text: field('text') === 'true', description: field('description') };
		const input = AssignInput.safeParse(
			field('contractorId')
				? { ...base, contractorId: field('contractorId') }
				: { ...base, name: field('name'), company: field('company'), phone: field('phone'), consent: field('consent') }
		);
		if (!input.success) {
			return fail(400, { message: 'Pick a contractor (or enter their name, mobile number and how they agreed to texts) and when it’s needed. The message can be up to 600 characters.' });
		}
		const r = await assignJob(input.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		const n = input.data.issueIds.length;
		const what = n === 1 ? 'Assigned' : `${n} issues assigned`;
		return {
			done: input.data.text
				? `${what} to ${r.contractor} and texted. Their reply will show on ${n === 1 ? 'the issue' : 'each issue'} under Contractor sent.`
				: `${what} to ${r.contractor}, without a text.`
		};
	},

	/** Someone opened an issue's text thread. */
	seen: async ({ request, locals }) => {
		requirePermissionApi(locals.user, ['CONTRACTORS_READ', 'CONTRACTORS_TEXT']);
		const id = issueId(await request.formData());
		if (id.success) await markSeen(id.data);
		return { seen: true };
	},

	/** Make a reply the job's repair report. */
	report: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_TEXT').id;
		const id = issueId(await request.formData());
		if (!id.success) return fail(400, { message: 'Pick a reply.' });
		const r = await setReport(id.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: 'Marked as the repair report.' };
	},

	contractor: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, ['ISSUES_MANAGE', 'CONTRACTORS_TEXT']).id;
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
		const actor = requirePermissionApi(locals.user, 'ISSUES_MANAGE').id;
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
		const actor = requirePermissionApi(locals.user, 'ISSUES_MANAGE').id;
		const parsed = ids(await request.formData());
		if (!parsed.success) return fail(400, { message: 'Pick at least one issue.' });
		for (const id of parsed.data) {
			const r = await bringBack(id, actor);
			if (!r.ok) return fail(409, { message: r.message });
		}
		return { done: 'Back on the open list.' };
	}
};
