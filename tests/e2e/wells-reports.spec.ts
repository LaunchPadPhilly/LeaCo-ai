import { expect, test } from '@playwright/test';

/** Well page and Daily reports page (direction A phase 3), signed in as the local test user. */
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
	await expect(page.getByRole('heading', { name: /^Status, last \d+ days$/ })).toBeVisible();
	// The whole history on hand: every dashboard day (30 in Amplified mode), at least 14.
	const days = await page.getByRole('list', { name: 'Status by day' }).getByRole('listitem').count();
	expect(days).toBeGreaterThanOrEqual(14);
	expect(days).toBeLessThanOrEqual(31);
	await expect(page.getByRole('heading', { name: 'Identifiers' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Issue history' })).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-30-well.png`, fullPage: true });
	expect(errors).toEqual([]);
});

test('an injector page shows its whole history day by day, with pressure', async ({ page }, info) => {
	const errors = watchErrors(page);
	await page.goto('/wells/MLMU-204');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Day by day' })).toBeVisible();
	const rows = page.locator('table.daytable tbody tr');
	const strip = await page.getByRole('list', { name: 'Status by day' }).getByRole('listitem').count();
	expect(await rows.count()).toBe(strip);
	await expect(rows.filter({ hasText: /\d psi/ }).first()).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-32-injector.png`, fullPage: true });
	expect(errors).toEqual([]);
});

test('an unknown well is a 404, not an empty page', async ({ page }) => {
	const res = await page.goto('/wells/NOT-A-WELL');
	expect(res?.status()).toBe(404);
});

test('Daily reports shows the calendar and the recent reports with their checks', async ({ page }, info) => {
	const errors = watchErrors(page);
	await page.goto('/reports');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Daily reports', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Recent reports' })).toBeVisible();
	await expect(page.locator('table tbody tr').first()).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-31-reports.png`, fullPage: true });
	expect(errors).toEqual([]);
});
