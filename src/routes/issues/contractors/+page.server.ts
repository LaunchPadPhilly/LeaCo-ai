import { fail } from '@sveltejs/kit';
import { z } from 'zod';
import { hasPermission, requirePermissionApi, requirePermissionPage } from '$lib/server/auth/guards';
import { addContractor, ContractorInput, contractorRows, editContractor, removeContractor } from '$lib/server/dispatch/jobs';
import type { Actions, PageServerLoad } from './$types';

/**
 * Contractors (Issues → Contractors): the people LeaCo texts about issues. Only people who can
 * see or manage contractors, because the page shows phone numbers; only managers change it.
 * Everyone added here appears in "Send to contractor".
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	requirePermissionPage(locals.user, ['CONTRACTORS_READ', 'CONTRACTORS_MANAGE'], url.pathname);
	return { contractors: await contractorRows(), canManage: hasPermission(locals.user, 'CONTRACTORS_MANAGE') };
};

const Id = z.string().min(1).max(64);
const fields = (data: FormData) => ({
	name: String(data.get('name') ?? ''),
	company: data.get('company') ? String(data.get('company')) : undefined,
	phone: String(data.get('phone') ?? ''),
	consent: String(data.get('consent') ?? '')
});
const INVALID = 'Enter a name, a mobile number and how they agreed to texts.';

export const actions: Actions = {
	add: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_MANAGE').id;
		const input = ContractorInput.safeParse(fields(await request.formData()));
		if (!input.success) return fail(400, { message: INVALID });
		const r = await addContractor(input.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: `${input.data.name} added. They now show up in “Send to contractor”.` };
	},

	edit: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_MANAGE').id;
		const data = await request.formData();
		const id = Id.safeParse(String(data.get('id') ?? ''));
		const input = ContractorInput.safeParse(fields(data));
		if (!id.success || !input.success) return fail(400, { message: INVALID });
		const r = await editContractor(id.data, input.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: `${input.data.name} saved.` };
	},

	remove: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_MANAGE').id;
		const id = Id.safeParse(String((await request.formData()).get('id') ?? ''));
		if (!id.success) return fail(400, { message: 'Pick a contractor.' });
		const r = await removeContractor(id.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: 'Removed.' };
	}
};
