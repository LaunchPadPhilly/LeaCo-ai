import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import pg from 'pg';

/**
 * Admin screens (direction A phase 5). Uses its own LOCAL test user in the Admin group
 * (the shared test user stays role-less) and its own session per run, deleted afterwards, so
 * the desktop and phone runs never interfere. Like dev:session, it refuses any database that
 * isn't on localhost.
 */
const ADMIN_EMAIL = 'playwright-admin@example.org'; // example.org passes template:check; the session is inserted directly
const COOKIE_NAME = 'leaco_session'; // sessionCookieName in src/lib/appConfig.ts

function databaseUrl(): string {
	let url = process.env.DATABASE_URL ?? '';
	try {
		url = /^DATABASE_URL=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? url;
	} catch {
		/* no .env.local: use the environment */
	}
	let host = '';
	try {
		host = new URL(url).hostname;
	} catch {
		/* invalid URL: refused below */
	}
	if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error('admin.spec only runs against a localhost database.');
	return url;
}

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
	const client = new pg.Client({ connectionString: databaseUrl() });
	await client.connect();
	try {
		return await fn(client);
	} finally {
		await client.end();
	}
}

let token = '';

test.beforeAll(async () => {
	token = randomBytes(32).toString('base64url');
	const tokenHash = createHash('sha256').update(token).digest('hex'); // same as src/lib/server/auth/session.ts
	await withDb(async (c) => {
		await c.query(
			`INSERT INTO "User" (id, email, "displayName", status, "updatedAt") VALUES ($1, $2, 'Playwright admin (local test)', 'ACTIVE', now()) ON CONFLICT (email) DO NOTHING`,
			[randomUUID(), ADMIN_EMAIL]
		);
		// The protected Admin group (seeded by the add_group_permissions migration) holds every site permission.
		await c.query(
			`INSERT INTO "GroupMembership"(id, "userId", "groupId", "addedBy") SELECT 'gm_' || u.id, u.id, 'grp_admin', 'system:e2e' FROM "User" u WHERE u.email = $1
			 ON CONFLICT ("userId", "groupId") DO UPDATE SET "removedAt" = NULL, "removedBy" = NULL`,
			[ADMIN_EMAIL]
		);
		await c.query(`INSERT INTO "AuthSession" (id, "userId", "tokenHash", "expiresAt") SELECT $1, id, $2, now() + interval '1 hour' FROM "User" WHERE email = $3`, [
			randomUUID(),
			tokenHash,
			ADMIN_EMAIL
		]);
	});
});

test.afterAll(async () => {
	const tokenHash = createHash('sha256').update(token).digest('hex');
	await withDb((c) => c.query(`DELETE FROM "AuthSession" WHERE "tokenHash" = $1`, [tokenHash]));
});

test('admin screens: users with switches, agents, connected apps, activity log', async ({ page, context }, info) => {
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(m.text());
	});

	await page.goto('/admin');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Admin', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible();
	// Group chips replaced the Admin switch (site permissions come from groups, ADR 0002).
	await expect(page.locator('a.gchip:visible', { hasText: /^Admin$/ }).first()).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-50-admin-users.png`, fullPage: true });

	if (info.project.name === 'desktop') {
		// A switch really changes access (same grant/revoke actions as before), then back.
		const sw = page.getByRole('switch', { name: 'reports:read for Playwright (local test)' });
		await expect(sw).toHaveAttribute('aria-checked', 'false');
		await sw.click();
		await expect(sw).toHaveAttribute('aria-checked', 'true');
		await sw.click();
		await expect(sw).toHaveAttribute('aria-checked', 'false');
	}

	const nav = page.getByRole('navigation', { name: 'Admin screens' });
	await nav.getByRole('button', { name: /^Agents/ }).click();
	await expect(page.getByRole('heading', { name: 'New agent token' })).toBeVisible();
	await expect(page).toHaveURL(/screen=agents/);
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-51-admin-agents.png`, fullPage: true });

	await nav.getByRole('button', { name: /^Connected apps/ }).click();
	await expect(page.getByRole('heading', { name: 'How someone connects an app' })).toBeVisible();

	await nav.getByRole('button', { name: /^Activity log/ }).click();
	await expect(page.getByRole('navigation', { name: 'Period' })).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-52-admin-activity.png`, fullPage: true });

	expect(errors).toEqual([]);
});

test('Admin → Map previews what a map file adds or takes off, without saving', async ({ page, context }, info) => {
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		// The USGS background is outside our control; a missing tile isn't a page error.
		if (m.type() === 'error' && !/favicon|nationalmap\.gov/i.test(m.text())) errors.push(m.text());
	});

	await page.goto('/admin?screen=map');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Map land files' })).toBeVisible();
	const listBefore = await page.locator('#map-sources').inputValue();

	// Whatever this database holds: a file not on the map (add) or a listed one (removal).
	const add = page.getByRole('button', { name: /^Preview adding / }).first();
	const remove = page.getByRole('button', { name: /^Preview taking / }).first();
	const button = (await add.count()) ? add : (await remove.count()) ? remove : null;
	test.skip(!button, 'No map files are stored in this local database.');

	await button!.click();
	const panel = page.getByRole('complementary', { name: /^(Add to|Take off) the map\?$/ });
	await expect(panel).toBeVisible();
	await expect(panel.getByRole('heading', { name: 'What changes' })).toBeVisible({ timeout: 15_000 });
	await expect(panel.getByRole('img', { name: /^Map of what this change does/ }).or(panel.getByText('no shapes the map can place'))).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-53-admin-map-preview.png`, fullPage: false });

	// Cancel saves nothing.
	await panel.getByRole('button', { name: 'Cancel' }).click();
	await expect(panel).toBeHidden();
	await page.reload();
	await expect(page.locator('#map-sources')).toHaveValue(listBefore);
	expect(errors).toEqual([]);
});

test('Admin → Map lists Claude’s suggestions; Ignore and Undo move one aside and back', async ({ page, context }, info) => {
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !/favicon|nationalmap\.gov/i.test(m.text())) errors.push(m.text());
	});

	await page.goto('/admin?screen=map');
	await page.waitForLoadState('networkidle');
	const tabs = page.getByRole('group', { name: 'Show' });
	const list = page.getByRole('region', { name: 'Map files' });
	await tabs.getByRole('button', { name: /^Suggested/ }).click();
	await expect(tabs.getByRole('button', { name: /^Suggested/ })).toHaveAttribute('aria-pressed', 'true');
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-54-admin-map-suggested.png`, fullPage: false });

	// Whatever this database holds: with a pending suggestion, ignore it and undo. Desktop only: both
	// sizes run at once against one database, and would ignore the same suggestion under each other.
	test.skip(info.project.name !== 'desktop', 'Ignore and Undo run once, on desktop.');
	const ignore = list.getByRole('button', { name: /^Ignore / }).first();
	test.skip(!(await ignore.count()), 'No pending suggestions in this local database.');
	const file = (await ignore.getAttribute('aria-label'))!.replace(/^Ignore /, '');
	await ignore.click();
	await expect(list.getByRole('button', { name: `Ignore ${file}` })).toHaveCount(0);
	await tabs.getByRole('button', { name: /^Ignored/ }).click();
	const undo = list.getByRole('button', { name: `Undo ignoring ${file}` });
	await expect(undo).toBeVisible();
	await undo.click();
	await tabs.getByRole('button', { name: /^Suggested/ }).click();
	await expect(list.getByRole('button', { name: `Ignore ${file}` })).toBeVisible();

	// Preview, docked beside the list, shows Claude's reason above the map.
	await list.getByRole('button', { name: `Preview adding ${file}` }).click();
	const panel = page.getByRole('complementary', { name: 'Add to the map?' });
	await expect(panel.getByText(/^Claude: /)).toBeVisible();
	await expect(panel.getByRole('heading', { name: 'What changes' })).toBeVisible({ timeout: 15_000 });
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-55-admin-map-suggested-preview.png`, fullPage: false });
	await panel.getByRole('button', { name: 'Cancel' }).click();
	expect(errors).toEqual([]);
});

test('Admin → Map filters, groups and previews ticked files together, without saving', async ({ page, context }, info) => {
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !/favicon|nationalmap\.gov/i.test(m.text())) errors.push(m.text());
	});

	await page.goto('/admin?screen=map');
	await page.waitForLoadState('networkidle');
	const tabs = page.getByRole('group', { name: 'Show' });
	const list = page.getByRole('region', { name: 'Map files' });
	const listBefore = await page.locator('#map-sources').inputValue();

	// Whichever tab has a file that can be ticked: not on the map (add) or listed on it (take off).
	const selectAll = list.getByRole('checkbox', { name: /^Select all \d+ files? shown$/ });
	let found = false;
	for (const name of [/^Not on the map/, /^On the map/]) {
		await tabs.getByRole('button', { name }).click();
		if (await selectAll.count()) {
			found = true;
			break;
		}
	}
	test.skip(!found, 'No map files that can be ticked in this local database.');

	// Grouping and a kind filter: the chip names the filter, and clearing brings the list back.
	await list.getByRole('combobox', { name: 'Group by' }).selectOption('property');
	const kind = list.getByRole('combobox', { name: 'Kind of land' });
	const kinds = await kind.locator('option').allTextContents();
	if (kinds.length > 1) {
		await kind.selectOption({ label: kinds[1] });
		await expect(list.getByRole('button', { name: `Remove filter ${kinds[1]}` })).toBeVisible();
		await list.getByRole('button', { name: 'Clear filters' }).click();
		await expect(list.getByRole('button', { name: `Remove filter ${kinds[1]}` })).toHaveCount(0);
	}

	await selectAll.check();
	const bar = page.getByRole('region', { name: 'Selected files' });
	await expect(bar).toBeVisible();
	await bar.getByRole('button', { name: /^Preview (adding|taking) \d+/ }).click();
	const panel = page.getByRole('complementary', { name: /(Add|Take) .*the map\?$/ });
	await expect(panel.getByRole('heading', { name: 'What changes' })).toBeVisible({ timeout: 15_000 });
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-56-admin-map-selected.png`, fullPage: false });

	// Cancel saves nothing; clearing the selection hides the bar.
	await panel.getByRole('button', { name: 'Cancel' }).click();
	await expect(panel).toBeHidden();
	await bar.getByRole('button', { name: 'Clear selection' }).click();
	await expect(bar).toBeHidden();
	await page.reload();
	await expect(page.locator('#map-sources')).toHaveValue(listBefore);
	expect(errors).toEqual([]);
});
