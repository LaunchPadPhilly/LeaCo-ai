import { expect, test, type Page } from '@playwright/test';

/** The full map opens its Layers panel on wide screens; close it so it doesn't cover the drawer or buttons. */
async function closeLayers(page: Page) {
	if (await page.getByRole('region', { name: 'Map layers' }).isVisible()) await page.getByRole('button', { name: /^Layers/ }).click();
}

/**
 * Renders /dashboard signed in (local test session), fails on any console error, and saves
 * screenshots to .playwright/screenshots/ for review.
 */
test('home page shows the dashboard under the app header, without console errors', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text());
	});
	page.on('pageerror', (e) => errors.push(e.message));

	const res = await page.goto('/');
	expect(page.url(), 'redirected to sign-in: run `pnpm run dev:session` first').not.toContain('/api/auth/google');
	// The dashboard is the signed-in home page, under the normal app header.
	await expect(page.locator('header.site-header')).toBeVisible();
	// Phones fold the menu behind a button (DESIGN.md → Layout).
	await page.waitForLoadState('networkidle'); // hydrated, so the menu button responds
	const menu = page.getByRole('button', { name: 'Open menu' });
	if (info.project.name === 'phone') {
		await expect(menu).toBeVisible();
		await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-00-menu-closed.png` });
		await menu.click();
		await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-00-menu-open.png` });
	}
	await expect(page.locator('header.site-header').getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/');
	if (await page.getByRole('button', { name: 'Close menu' }).isVisible()) await page.getByRole('button', { name: 'Close menu' }).click();
	expect(res?.status()).toBe(200);

	// Direction A: today's date is the heading, then "Recent issues" and the period cards.
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^\w+day, \w{3} \d{1,2}$/);
	await expect(page.getByRole('heading', { name: 'Recent issues' })).toBeVisible();
	await expect(page.getByRole('heading', { name: /^Latest day · / })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Water injected' })).toBeVisible();
	// The Overview's map is a fixed picture of the properties: no search, layers or zoom buttons.
	const overviewMap = page.getByRole('img', { name: /Map of LeaCo’s properties/ });
	await expect(overviewMap).toBeVisible();
	await expect(page.getByRole('application')).toHaveCount(0);
	await expect(page.getByLabel('Find a well or injector')).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Layers/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
	await page.waitForTimeout(800); // let the initial fit settle
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-01-overview.png` });

	// Picking a property card flies the map to it; picking it again goes back to all of them.
	const transform = () => page.locator('svg.canvas > g').first().getAttribute('transform');
	const all = await transform();
	await page.getByRole('button', { name: 'Show Myers Langlie Mattix on the map' }).click();
	await page.waitForTimeout(900);
	expect(await transform()).not.toBe(all);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-02-mlmu.png` });
	await page.getByRole('button', { name: 'Show Myers Langlie Mattix on the map' }).click();
	await page.waitForTimeout(900);
	expect(await transform()).toBe(all);

	await page.getByRole('button', { name: '30 days' }).click();
	// A row's name opens that well's page; "Working yesterday" narrows the list.
	const firstAlert = page.locator('section[aria-labelledby="needs-title"] li a.name').first();
	if (await firstAlert.count()) await expect(firstAlert).toHaveAttribute('href', /^\/wells\//);
	await page.getByRole('button', { name: 'Working yesterday' }).click();
	await expect(page.getByRole('button', { name: 'Working yesterday' })).toHaveAttribute('aria-pressed', 'true');

	// Clicking a day's bar on a chart shows that day across the page.
	const waterBars = page.getByRole('group', { name: 'Water injected, one bar per day' }).getByRole('button');
	const pick = waterBars.nth(Math.max(0, (await waterBars.count()) - 4));
	// Find the bar again by its label afterwards: the chart redraws around the picked day.
	const label = (await pick.getAttribute('aria-label')) ?? '';
	await pick.click();
	await expect(waterBars.and(page.getByLabel(label, { exact: true }))).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('button', { name: 'Latest day' })).toHaveAttribute('aria-pressed', 'false');
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-03-picked-day.png` });

	// Ignore the favicon 404 the app shell already has; anything else is a failure.
	expect(errors.filter((e) => !/favicon/i.test(e))).toEqual([]);
});

test('needs and numbers on top, map below; period control; the map does not zoom', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/');
	await page.waitForTimeout(800);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-08-fullpage.png`, fullPage: true });

	// Layout order (direction A): needs, then the period cards, then properties, then the map.
	const top = async (name: string | RegExp) => (await page.getByRole('heading', { name }).first().boundingBox())!.y;
	const needsTop = await top('Recent issues');
	const periodTop = await top(/^Latest day · /);
	const propsTop = await top('Properties');
	const mapTop = await top(/^Map$/);
	expect(needsTop).toBeLessThan(periodTop);
	expect(periodTop).toBeLessThan(propsTop);
	expect(propsTop).toBeLessThan(mapTop);

	// The period control relabels the period section; "Dates…" opens the from/to pickers.
	await page.getByRole('button', { name: 'Last 7 days', exact: true }).click();
	await expect(page.getByRole('heading', { name: /^Last 7 days · / })).toBeVisible();
	await page.getByRole('button', { name: 'Dates…' }).click();
	await expect(page.getByLabel('From', { exact: true })).toBeVisible();

	if (info.project.name === 'desktop') {
		// The Overview's map can't be zoomed or dragged: a wheel over it scrolls the page.
		const mapEl = page.getByRole('img', { name: /Map of LeaCo’s properties/ });
		await mapEl.scrollIntoViewIfNeeded();
		const transform = () => page.locator('svg.canvas > g').first().getAttribute('transform');
		const before = await transform();
		const y0 = await page.evaluate(() => window.scrollY);
		const mb = (await mapEl.boundingBox())!;
		await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
		await page.mouse.wheel(0, -300); // up: the map sits at the foot of the page
		await page.waitForTimeout(400);
		expect(await transform()).toBe(before);
		expect(await page.evaluate(() => window.scrollY)).toBeLessThan(y0);
		await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
		await page.mouse.down();
		await page.mouse.move(mb.x + mb.width / 2 + 120, mb.y + mb.height / 2 + 40);
		await page.mouse.up();
		expect(await transform()).toBe(before);
	}
	expect(errors).toEqual([]);
});

test('layers panel turns routes, wells and other layers on and off', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.addInitScript(() => localStorage.removeItem('leaco:ops-layers')); // start from the Operations set
	await page.goto('/map');
	await page.waitForLoadState('networkidle');

	// The old Census street layer is gone; the background map shows roads now.
	await expect(page.locator('path.road')).toHaveCount(0);
	const routes = page.locator('path.route');
	const wells = page.locator('svg.canvas g.hit circle[r="5.2"]');
	await expect(routes).toHaveCount(4);
	await expect.poll(() => wells.count()).toBeGreaterThan(50);

	const panel = page.getByRole('region', { name: 'Map layers' });
	if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Layers/ }).click(); // wide screens start with it open
	await expect(panel).toBeVisible();
	await expect(panel.getByRole('checkbox', { name: /Public roads/ })).toHaveCount(0);

	// The panel never runs past the bottom of the map, and scrolls when it's taller.
	const frame = (await page.getByRole('application').boundingBox())!;
	const pb = (await panel.boundingBox())!;
	expect(pb.y + pb.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
	const overflow = await panel.evaluate((el) => el.scrollHeight > el.clientHeight);
	if (overflow) {
		await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
		await page.mouse.wheel(0, 600);
		await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	}
	// Layers sit in collapsible cards (one per property, then shared ones); open the ones used here.
	await panel.getByRole('button', { name: /^Reference/ }).click();
	const stateLine = panel.getByRole('checkbox', { name: /State line/ });
	await stateLine.uncheck();
	await expect(stateLine).not.toBeChecked();
	await stateLine.check();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-04-layers.png` });

	await panel.getByRole('checkbox', { name: /Driving routes/ }).uncheck();
	await expect(routes).toHaveCount(0);
	// Each operated lease has its own wells layer.
	for (const [key, title] of [['mlmu', 'Myers Langlie Mattix'], ['eeu', 'East Eumont'], ['rw', 'Rhodes & Wills']]) {
		await panel.getByRole('button', { name: new RegExp(`^${title}`) }).click();
		await panel.locator(`#ops-lg-body-${key}`).getByRole('checkbox', { name: /Producing wells/ }).uncheck();
	}
	await expect(wells).toHaveCount(0);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-05-routes-wells-off.png` });

	await panel.getByRole('button', { name: 'Operations' }).click();
	await expect(routes).toHaveCount(4);
	await page.getByRole('button', { name: /Layers/ }).click(); // close

	// Zoom to Winkler Ranch and open the route from Rhodes & Wills.
	await page.getByLabel('Go to').selectOption('winkler');
	await page.waitForTimeout(900);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-06-winkler.png` });
	await routes.first().dispatchEvent('click');
	await expect(page.getByRole('complementary').filter({ hasText: 'not confirmed with LeaCo' })).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-07-route-detail.png` });

	expect(errors).toEqual([]);
});

test('detail drawer sends someone to an injector with Google and Apple Maps', async ({ page, context }, info) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/map');
	// Wait for the page to finish loading its scripts before typing; an Enter
	// pressed earlier is a plain form submit that reloads the page.
	await page.waitForLoadState('networkidle');
	await closeLayers(page);

	const search = page.getByLabel('Find a well or injector');
	await search.scrollIntoViewIfNeeded();
	await search.fill('MLMU 141');
	await search.press('Enter');

	const drawer = page.getByRole('complementary').filter({ hasText: 'Send someone here' });
	await expect(drawer).toBeVisible();
	const google = drawer.getByRole('link', { name: 'Google Maps' });
	const apple = drawer.getByRole('link', { name: 'Apple Maps' });
	await expect(google).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=32\.\d{5},-103\.\d{5}$/);
	await expect(apple).toHaveAttribute('href', /^https:\/\/maps\.apple\.com\/\?daddr=32\.\d{5},-103\.\d{5}&q=Myers%20Langlie%20Mattix/);
	await expect(google).toHaveAttribute('target', '_blank');

	await drawer.getByRole('button', { name: 'Copy location' }).click();
	await expect(drawer.getByRole('status')).toContainText('Copied');
	const clip = await page.evaluate(() => navigator.clipboard.readText());
	expect(clip).toContain('Myers Langlie Mattix Unit 141');
	expect(clip).toContain('approximate');

	await drawer.scrollIntoViewIfNeeded();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-09-directions.png` });
	expect(errors).toEqual([]);
});

test('background map fills the view at any zoom and can be switched', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const tileStatus: number[] = [];
	page.on('response', (r) => {
		if (r.url().startsWith('https://basemap.nationalmap.gov/')) tileStatus.push(r.status());
	});
	// Clear saved choices once (not on the reload below, which checks they are remembered).
	await page.addInitScript(() => {
		if (sessionStorage.getItem('cleared')) return;
		sessionStorage.setItem('cleared', '1');
		localStorage.removeItem('leaco:ops-basemap');
		localStorage.removeItem('leaco:ops-layers');
	});
	await page.goto('/map');
	await page.waitForLoadState('networkidle');
	await closeLayers(page);

	const map = page.getByRole('application');
	await map.scrollIntoViewIfNeeded();
	const tiles = page.locator('svg.canvas image');
	await expect.poll(() => tiles.count()).toBeGreaterThan(4);
	await expect.poll(() => tileStatus.filter((s) => s === 200).length, { timeout: 15_000 }).toBeGreaterThan(4);
	await expect(page.getByText('Background: USGS The National Map (Topo)')).toBeVisible();

	// Zoom well out: the background should still cover the whole map.
	await map.click({ position: { x: 20, y: 200 } });
	for (let i = 0; i < 4; i++) await page.keyboard.press('-');
	await page.waitForTimeout(1500);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-10-zoomed-out-topo.png` });

	// The background is chosen in Settings → Map (owner decision A5), not on the map.
	await expect(page.getByRole('radio', { name: 'Aerial photo' })).toHaveCount(0);
	await page.goto('/settings');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('tab', { name: 'Topo', exact: true })).toHaveAttribute('aria-selected', 'true');
	await page.getByRole('tab', { name: 'Aerial photo' }).click();
	await page.goto('/map');
	await page.waitForLoadState('networkidle');
	await closeLayers(page);
	await page.getByRole('application').scrollIntoViewIfNeeded();
	await expect.poll(async () => (await tiles.first().getAttribute('href')) ?? '').toContain('USGSImageryOnly');
	await page.getByRole('button', { name: 'Show all areas' }).click();
	await page.waitForTimeout(1500);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-11-aerial.png` });

	await page.goto('/settings');
	await page.waitForLoadState('networkidle');
	await page.getByRole('tab', { name: 'None', exact: true }).click();
	await expect(page.getByRole('tab', { name: 'None', exact: true })).toHaveAttribute('aria-selected', 'true');
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-12-settings-map.png`, fullPage: true });

	// The choice is remembered on the map.
	await page.goto('/map');
	await page.waitForLoadState('networkidle');
	await expect(page.locator('svg.canvas image')).toHaveCount(0);

	// Back to the default for the other tests.
	await page.goto('/settings');
	await page.waitForLoadState('networkidle');
	await page.getByRole('tab', { name: 'Topo', exact: true }).click();

	expect(tileStatus.filter((s) => s >= 400)).toEqual([]);
	expect(errors).toEqual([]);
});

test('live Amplified panel shows current well status, and a linked well shows its live readings', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/');
	await page.waitForLoadState('networkidle');

	// Direction A: "Right now" beside "Recent issues"; the sync time is under the date.
	const panel = page.getByRole('region', { name: /Right now · live from Amplified/ });
	await expect(panel).toBeVisible();
	await expect(page.getByText(/Amplified synced/)).toBeVisible();
	await expect(panel).toContainText('Producing wells');
	await expect(panel).toContainText(/\d+ running/);
	await expect(panel).toContainText('Open Amplified tickets');
	await expect(panel.getByRole('alert')).toHaveCount(0); // no sync error
	await panel.screenshot({ path: `.playwright/screenshots/${info.project.name}-13-live-panel.png` });

	// East Eumont 21 is linked: its drawer (on the full map) shows live readings.
	await page.goto('/map');
	await page.waitForLoadState('networkidle');
	await closeLayers(page);
	const search = page.getByLabel('Find a well or injector');
	await search.scrollIntoViewIfNeeded();
	await search.fill('East Eumont Unit 21');
	await search.press('Enter');
	const box = page.getByRole('region', { name: /Live from Amplified ·/ });
	await expect(box).toContainText(/Right now: (Running|Idle|Shutdown|No reading)/);
	await expect(box).toContainText('Amplified asset EU-021-PRD');

	// WHRB #20, the old ID/name conflict, settled 2026-11-30: linked to asset 6851.
	await search.fill('W H Rhodes B Federal NCT-1 20');
	await search.press('Enter');
	await expect(page.getByRole('region', { name: /Live from Amplified ·/ })).toContainText('Amplified asset WHRB-020-PRD (#6851)');
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-14-whrb-20.png` });

	expect(errors).toEqual([]);
});

test('old /dashboard links land on the home page', async ({ page }) => {
	await page.goto('/dashboard');
	await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
	await expect(page.getByRole('heading', { name: 'Recent issues' })).toBeVisible();
});
