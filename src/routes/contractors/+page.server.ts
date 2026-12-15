import { fail } from '@sveltejs/kit';
import { z } from 'zod';
import { hasPermission, requirePermissionApi, requirePermissionPage } from '$lib/server/auth/guards';
import { addContractor, ContractorInput, contractorRows, editContractor, removeContractor } from '$lib/server/dispatch/jobs';
import type { Actions, PageServerLoad } from './$types';

/**
 * The Contractors page: the people LeaCo texts about issues, with each one's status. Opens for See
 * or Manage contractors (the list shows phone numbers); only managers add, edit and remove, and
 * each change is audited in jobs.ts without the number. /issues/contractors redirects here.
 */
const SEE = ['CONTRACTORS_READ', 'CONTRACTORS_MANAGE'] as const;

const ContractorId = z.string().min(1).max(64);
const contractorFields = (data: FormData) => ({
	name: String(data.get('name') ?? ''),
	company: data.get('company') ? String(data.get('company')) : undefined,
	phone: String(data.get('phone') ?? ''),
	consent: String(data.get('consent') ?? '')
});
const INVALID = 'Enter a name, a mobile number and how they agreed to texts.';

export const load: PageServerLoad = async ({ locals, url }) => {
	requirePermissionPage(locals.user, [...SEE], url.pathname);
	return { rows: await contractorRows(), canManage: hasPermission(locals.user, 'CONTRACTORS_MANAGE') };
};

export const actions: Actions = {
	addContractor: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_MANAGE').id;
		const input = ContractorInput.safeParse(contractorFields(await request.formData()));
		if (!input.success) return fail(400, { message: INVALID });
		const r = await addContractor(input.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: `${input.data.name} added. They now show up in the Assign panel on the Issues page.` };
	},

	editContractor: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_MANAGE').id;
		const data = await request.formData();
		const id = ContractorId.safeParse(String(data.get('id') ?? ''));
		const input = ContractorInput.safeParse(contractorFields(data));
		if (!id.success || !input.success) return fail(400, { message: INVALID });
		const r = await editContractor(id.data, input.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: `${input.data.name} saved.` };
	},

	removeContractor: async ({ request, locals }) => {
		const actor = requirePermissionApi(locals.user, 'CONTRACTORS_MANAGE').id;
		const id = ContractorId.safeParse(String((await request.formData()).get('id') ?? ''));
		if (!id.success) return fail(400, { message: 'Pick a contractor.' });
		const r = await removeContractor(id.data, actor);
		if (!r.ok) return fail(409, { message: r.message });
		return { done: 'Removed.' };
	}
};
