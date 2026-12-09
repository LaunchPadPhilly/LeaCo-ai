import { expect, test } from '@playwright/test';

/** Full Map page: layers grouped by property (owned, planned, operated land), the Show filter, public records and the sidebar. */
test('Map page groups layers by property and draws the public-record layers', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(m.text());
	});
	await page.goto('/map');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('application')).toBeVisible();

	const panel = page.getByRole('region', { name: 'Map layers' });
	if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Layers/ }).click();
	const groups = ['Winkler Ranch', 'Crawford Ranch', 'Myers Langlie Mattix', 'East Eumont', 'Rhodes & Wills', 'Connections between properties', 'Reference', 'Public records (~5 mi)'];
	for (const group of groups) await expect(panel.getByRole('button', { name: new RegExp(`^${group.replace(/[()~]/g, '\\$&')}`) })).toBeVisible();
	await expect(panel.getByRole('button', { name: 'Land & rights' })).toBeVisible();
	await expect(panel.getByText('Public roads (U.S. Census)')).toHaveCount(0); // decision A6

	// Each property opens to its own layers.
	await panel.getByRole('button', { name: /^Winkler Ranch/ }).click();
	await expect(panel.getByLabel(/Planned roads/)).toBeVisible();
	await panel.getByRole('button', { name: /^Myers Langlie Mattix/ }).click();
	await expect(panel.locator('#ops-lg-body-mlmu').getByText('Producing wells')).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-40-map.png` });

	// Show land: only owned land keeps its card; the others are counted as hidden.
	await panel.getByRole('button', { name: 'Owned', exact: true }).click();
	await expect(panel.getByRole('button', { name: /^Crawford Ranch/ })).toHaveCount(0);
	await expect(panel.getByText(/properties are hidden/)).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-43-map-owned.png` });
	// Surface use: Crawford Ranch (others own the surface) stays; the operated leases go.
	await panel.getByRole('button', { name: 'Surface use', exact: true }).click();
	await expect(panel.getByRole('button', { name: /^Crawford Ranch/ })).toBeVisible();
	await expect(panel.getByRole('button', { name: /^Myers Langlie Mattix/ })).toHaveCount(0);
	await panel.getByRole('button', { name: 'All', exact: true }).click();

	// Public records load on first use, then show their counts.
	await panel.getByRole('button', { name: 'Everything' }).click();
	await panel.getByRole('button', { name: /^Public records/ }).click();
	await expect(panel.getByLabel(/TX survey sections/)).toBeChecked();
	await expect(panel.locator('label', { hasText: 'NM wells, other operators' }).locator('.ct')).toHaveText(/^\d+$/);
	await expect(panel.locator('label', { hasText: 'Texas pipelines, in service' }).locator('.ct')).toHaveText(/^\d+$/);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-42-map-everything.png` });
	await panel.getByRole('button', { name: 'Operations' }).click();

	if (info.project.name === 'phone') {
		await page.getByRole('button', { name: /^Layers/ }).click(); // close the panel
		await page.getByRole('button', { name: /Filters & list/ }).click();
		await expect(page.getByRole('heading', { name: 'Map', exact: true })).toBeInViewport();
		await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-41-map-sheet.png` });
	}

	const first = page.locator('ul.needs li button').first();
	if (await first.count()) {
		await first.click();
		await expect(page.getByRole('link', { name: /Open (well|injector) page/ })).toBeVisible();
	}
	expect(errors).toEqual([]);
});

test('an injector on the map shows only the last 7 days', async ({ page }, info) => {
	await page.goto('/map?asset=MLMU-204');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: /^Daily injection, last 7 days/ })).toBeVisible();
	const rows = page.locator('table.days tbody tr');
	expect(await rows.count()).toBe(7);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-23-map-injector.png`, fullPage: true });
});
