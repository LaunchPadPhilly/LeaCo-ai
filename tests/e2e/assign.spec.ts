import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import pg from 'pg';

/**
 * Assigning a contractor on the Issues page. A LOCAL test user whose only group holds Text
 * contractors, and a test contractor (Twilio's magic test number, never texted: the test assigns
 * without texting). Desktop only, since it changes an issue; afterwards the issue goes back to
 * Open and the test's jobs, contractor, group and session are deleted. Refuses any database that
 * isn't on localhost.
 */
const COOKIE_NAME = 'leaco_session'; // sessionCookieName in src/lib/appConfig.ts
const EMAIL = 'playwright-texter@example.org';
const GROUP = 'grp_e2e_texter';
const CONTRACTOR = 'E2E Contractor (local test)';
const PHONE = '+15005550006'; // Twilio's test number; never texted here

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
	if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error('assign.spec only runs against a localhost database.');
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

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
let token = '';
let assignedIssue: string | null = null;

test.beforeAll(async ({}, info) => {
	test.skip(info.project.name !== 'desktop', 'Assigning changes an issue: run once, on desktop.');
	token = randomBytes(32).toString('base64url');
	await withDb(async (c) => {
		await c.query(`INSERT INTO "User" (id, email, "displayName", status, "updatedAt") VALUES ($1, $2, 'Playwright texter (local test)', 'ACTIVE', now()) ON CONFLICT (email) DO NOTHING`, [randomUUID(), EMAIL]);
		await c.query(`INSERT INTO "Group"(id, slug, name, "updatedAt") VALUES ($1, $1, 'E2E texters', now()) ON CONFLICT (id) DO NOTHING`, [GROUP]);
		await c.query(`INSERT INTO "GroupPermissionGrant"(id, "groupId", permission) VALUES ($1, $2, 'CONTRACTORS_TEXT') ON CONFLICT DO NOTHING`, [`${GROUP}_text`, GROUP]);
		await c.query(`INSERT INTO "GroupMembership"(id, "userId", "groupId") SELECT $1, id, $2 FROM "User" WHERE email = $3 ON CONFLICT DO NOTHING`, [`${GROUP}_m`, GROUP, EMAIL]);
		await c.query(`INSERT INTO "Contractor"(id, name, phone, "consentAt", "consentMethod", "updatedAt") VALUES ($1, $2, $3, now(), 'Local test', now()) ON CONFLICT (phone) DO NOTHING`, [
			'ctr_e2e',
			CONTRACTOR,
			PHONE
		]);
		await c.query(`INSERT INTO "AuthSession" (id, "userId", "tokenHash", "expiresAt") SELECT $1, id, $2, now() + interval '1 hour' FROM "User" WHERE email = $3`, [
			randomUUID(),
			hash(token),
			EMAIL
		]);
	});
});

test.afterAll(async ({}, info) => {
	if (info.project.name !== 'desktop') return;
	await withDb(async (c) => {
		if (assignedIssue) await c.query(`UPDATE "LeacoIssue" SET status = 'OPEN' WHERE id = $1 AND status = 'CONTRACTOR_SENT'`, [assignedIssue]);
		await c.query(`DELETE FROM "Contractor" WHERE phone = $1`, [PHONE]); // its jobs go with it
		await c.query(`DELETE FROM "Group" WHERE id = $1`, [GROUP]);
		await c.query(`DELETE FROM "AuthSession" WHERE "tokenHash" = $1`, [hash(token)]);
	});
});

test('Text contractors: assign an issue to a contractor, needed tomorrow, without texting', async ({ page, context }, info) => {
	test.skip(info.project.name !== 'desktop', 'Run once, on desktop.');
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(m.text());
	});

	await page.goto('/issues');
	await page.waitForLoadState('networkidle');
	// Without Manage issues there is no Archive, but rows can be picked to assign together.
	const more = page.getByRole('button', { name: /^Show details and actions for / }).first();
	test.skip(!(await more.count()), 'No open issues in this local database.');
	const name = (await more.getAttribute('aria-label'))!.replace(/^Show details and actions for /, '');
	await more.click();
	await expect(page.getByRole('button', { name: 'Archive…' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Assign contractor' }).first().click();

	const panel = page.getByRole('complementary', { name: new RegExp(`^Assign ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
	await expect(panel).toBeVisible();
	await panel.getByRole('radio', { name: new RegExp(CONTRACTOR.replace(/[()]/g, '\\$&')) }).check();
	await panel.getByText('Tomorrow', { exact: true }).click();
	await expect(panel.getByRole('textbox', { name: /^Text/ })).not.toHaveValue('', { timeout: 20_000 });
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-23-issues-assign.png`, fullPage: false });

	const id = await panel.locator('input[type=hidden][name=id]').first().inputValue();
	assignedIssue = id;
	await panel.getByRole('button', { name: 'Assign without texting' }).click();
	await expect(page.getByRole('status')).toContainText(`Assigned to ${CONTRACTOR}, without a text.`);

	await page.getByRole('link', { name: /^Contractor sent/ }).click();
	await expect(page.getByText(`Assigned to ${CONTRACTOR} · needed tomorrow · not texted`).first()).toBeVisible();
	expect(errors).toEqual([]);
});

test('Text contractors: a well page’s Assign contractor opens that issue’s Assign panel on Issues', async ({ page, context }, info) => {
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
	test.skip(info.project.name !== 'desktop', 'Run once, on desktop.');
	await page.goto('/issues');
	const well = page.locator('.group li a.name').first();
	test.skip(!(await well.count()), 'No open well issues in this local database.');
	const name = (await well.textContent())!.trim();
	await well.click();
	await page.locator('section.issue').getByRole('link', { name: 'Assign contractor' }).first().click();

	await expect(page).toHaveURL(/\/issues\?issue=[^&]+$/); // the action is dropped once the panel opens
	const panel = page.getByRole('complementary', { name: new RegExp(`^Assign ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
	await expect(panel).toBeVisible();
	const id = new URL(page.url()).searchParams.get('issue');
	await expect(page.locator(`#issue-${id}`)).toHaveClass(/\btarget\b/);
	await expect(page.locator(`#issue-${id}`)).toBeInViewport();

	await page.reload();
	await expect(panel).toHaveCount(0);
	await expect(page.locator(`#issue-${id}`)).toHaveClass(/\bopen\b/);

	// The same link opened as a full page load (pasted, or clicked before the page hydrated).
	await page.goto(`/issues?issue=${id}&assign=1`);
	await expect(panel).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/issues\\?issue=${id}$`));
});
