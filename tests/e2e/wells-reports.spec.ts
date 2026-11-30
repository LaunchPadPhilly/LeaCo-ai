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

test('a well page opens from Needs a contractor and shows status, history and IDs', async ({ page }, info) => {
	const errors = watchErrors(page);
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	// The well's name opens its page (on phones too, where "Details" folds away).
	const first = page.locator('section[aria-labelledby="needs-title"] li a.name').first();
	const name = (await first.textContent())?.trim() ?? '';
	await first.click();
	await expect(page).toHaveURL(/\/wells\//);
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Status, last 14 days' })).toBeVisible();
	// Up to 14 days: from the daily reports on hand, or recorded from Amplified.
	const days = await page.getByRole('list', { name: 'Status by day' }).getByRole('listitem').count();
	expect(days).toBeGreaterThan(0);
	expect(days).toBeLessThanOrEqual(14);
	await expect(page.getByRole('heading', { name: 'Identifiers' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Issue history' })).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-30-well.png`, fullPage: true });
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
