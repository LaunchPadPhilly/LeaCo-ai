import { expect, test } from '@playwright/test';

/** Wells list and well page (direction A "Wells" and "Well detail" artboards), signed in as the local test user. */
const watchErrors = (page: import('@playwright/test').Page) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(m.text());
	});
	return errors;
};

test('a well page opens from the Issues page and shows status, history and IDs', async ({ page }, info) => {
	const errors = watchErrors(page);
	await page.goto('/issues');
	await page.waitForLoadState('networkidle');
	// The well's name opens its page.
	const first = page.locator('section.group li a.name').first();
	const name = (await first.textContent())?.trim() ?? '';
	await first.click();
	await expect(page).toHaveURL(/\/wells\//);
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Run and stop history' })).toBeVisible();
	await expect(page.getByRole('list', { name: 'Status by day' }).getByRole('listitem')).toHaveCount(14);
	if (info.project.name === 'desktop') await expect(page.getByRole('navigation', { name: 'On this page' })).toBeVisible(); // phones fold sections instead of a jump bar
	await expect(page.getByRole('heading', { name: 'Identifiers' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Issues and tickets' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Wells', exact: true }).last()).toBeVisible();
	if (info.project.name === 'phone') {
		// Sections after the charts start folded and open from their heading.
		const fold = page.getByRole('button', { name: /^Issues and tickets/ });
		await expect(fold).toHaveAttribute('aria-expanded', 'false');
		await expect(page.getByText('LeaCo issues')).toBeHidden();
		await fold.click();
		await expect(fold).toHaveAttribute('aria-expanded', 'true');
		await expect(page.getByText('LeaCo issues')).toBeVisible();
	}
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-31-well.png`, fullPage: true });
	expect(errors).toEqual([]);
});

test('an injector page shows its whole history day by day, with pressure', async ({ page }, info) => {
	const errors = watchErrors(page);
	await page.goto('/wells/MLMU-204');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Day by day' })).toBeVisible();
	const rows = page.locator('table.daytable tbody tr');
	expect(await rows.count()).toBeGreaterThanOrEqual(14);
	await expect(rows.filter({ hasText: /\d psi/ }).first()).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-32-injector.png`, fullPage: true });
	expect(errors).toEqual([]);
});

test('an unknown well is a 404, not an empty page', async ({ page }) => {
	const res = await page.goto('/wells/NOT-A-WELL');
	expect(res?.status()).toBe(404);
});

test('Wells lists every well by property, and the filters narrow it', async ({ page }, info) => {
	const errors = watchErrors(page);
	await page.goto('/wells');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { level: 1, name: 'Wells' })).toBeVisible();
	const all = await page.locator('li.row').count();
	expect(all).toBeGreaterThan(10);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-30-wells.png`, fullPage: true });

	await page.getByRole('group', { name: 'Kind of well' }).getByRole('button', { name: /^Injectors/ }).click();
	await expect(page).toHaveURL(/kind=injector/);
	const injectors = await page.locator('li.row').count();
	expect(injectors).toBeLessThan(all);
	await expect(page.locator('li.row .lbl.kw').first()).toHaveText('Injector');

	await page.getByRole('searchbox', { name: 'Search wells and leases' }).fill('zzz-no-such-well');
	await expect(page.getByRole('heading', { name: 'No wells match' })).toBeVisible();
	await page.getByRole('button', { name: 'Show every well' }).click();
	await expect(page.locator('li.row')).toHaveCount(all);

	// A row opens its well page.
	const first = page.locator('li.row .nm a').first();
	const name = (await first.textContent())?.trim() ?? '';
	await first.click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	expect(errors).toEqual([]);
});

test('the Reports page is gone', async ({ page }) => {
	const res = await page.goto('/reports');
	expect(res?.status()).toBe(404);
});
