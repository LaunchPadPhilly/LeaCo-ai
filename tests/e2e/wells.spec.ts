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

test('Wells shows every property side by side, and the filters narrow it', async ({ page }, info) => {
	const errors = watchErrors(page);
	await page.goto('/wells');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { level: 1, name: 'Wells' })).toBeVisible();
	const rows = page.locator('.board li');
	const all = await rows.count();
	expect(all).toBeGreaterThan(10);
	const boxes = page.locator('.board details.group');
	await expect(boxes).toHaveCount(3);
	if (info.project.name === 'desktop') {
		// The three properties sit in one row and each scrolls inside itself, so the page stays short.
		const tops = await boxes.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
		expect(new Set(tops).size).toBe(1);
		expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(1400);
	} else {
		// Phones start with every property folded: three headers, opened one at a time.
		for (const open of await boxes.evaluateAll((els) => els.map((e) => (e as HTMLDetailsElement).open))) expect(open).toBe(false);
		await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-30a-wells-folded.png`, fullPage: true });
		await boxes.first().locator('summary').click();
		await expect(boxes.first()).toHaveAttribute('open', '');
	}
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-30-wells.png`, fullPage: true });

	await page.getByRole('group', { name: 'Kind of well' }).getByRole('button', { name: /^Injectors/ }).click();
	await expect(page).toHaveURL(/kind=injector/);
	expect(await rows.count()).toBeLessThan(all);

	await page.getByRole('searchbox', { name: 'Search wells and leases' }).fill('zzz-no-such-well');
	await expect(page.getByRole('heading', { name: 'No wells match' })).toBeVisible();
	await page.getByRole('button', { name: 'Show every well' }).click();
	await expect(rows).toHaveCount(all);

	// "Show only" narrows the board to one property, and back.
	const firstName = (await boxes.first().locator('h2').textContent())?.trim() ?? '';
	await boxes.first().getByRole('button', { name: 'Show only' }).click();
	await expect(page).toHaveURL(/loc=/);
	await expect(boxes).toHaveCount(1);
	await expect(page.locator('.only')).toContainText(firstName);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-30b-wells-one.png`, fullPage: true });
	await page.getByRole('button', { name: 'All properties' }).click();
	await expect(boxes).toHaveCount(3);

	// A row opens its well page.
	const first = page.locator('.board li a.name').first();
	const name = (await first.textContent())?.trim() ?? '';
	await first.click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	expect(errors).toEqual([]);
});

test('the Reports page is gone', async ({ page }) => {
	const res = await page.goto('/reports');
	expect(res?.status()).toBe(404);
});
