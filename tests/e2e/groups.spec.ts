import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import pg from 'pg';

/**
 * Groups and site permissions (docs/decisions/0002-group-based-access-control.md). Two LOCAL test
 * users per run (desktop and phone each get their own): one in the protected Admin group, and a
 * "field" user whose only group holds Manage issues. Sessions, the field group and anything the
 * test created are deleted afterwards. Refuses any database that isn't on localhost.
 */
const COOKIE_NAME = 'leaco_session'; // sessionCookieName in src/lib/appConfig.ts
const ADMIN_EMAIL = 'playwright-admin@example.org'; // shared with admin.spec.ts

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
	if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error('groups.spec only runs against a localhost database.');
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

const hash = (t: string) => createHash('sha256').update(t).digest('hex'); // same as src/lib/server/auth/session.ts

async function session(c: pg.Client, email: string, token: string) {
	await c.query(`INSERT INTO "AuthSession" (id, "userId", "tokenHash", "expiresAt") SELECT $1, id, $2, now() + interval '1 hour' FROM "User" WHERE email = $3`, [
		randomUUID(),
		hash(token),
		email
	]);
}

let adminToken = '';
let fieldToken = '';
let fieldEmail = '';
let fieldGroup = '';
const crewName = (project: string) => `E2E field crew ${project}`;

test.beforeAll(async ({}, info) => {
	adminToken = randomBytes(32).toString('base64url');
	fieldToken = randomBytes(32).toString('base64url');
	fieldEmail = `playwright-field-${info.project.name}@example.org`;
	fieldGroup = `grp_e2e_field_${info.project.name}`;
	await withDb(async (c) => {
		for (const [email, name] of [
			[ADMIN_EMAIL, 'Playwright admin (local test)'],
			[fieldEmail, `Playwright field ${info.project.name} (local test)`]
		]) {
			await c.query(`INSERT INTO "User" (id, email, "displayName", status, "updatedAt") VALUES ($1, $2, $3, 'ACTIVE', now()) ON CONFLICT (email) DO NOTHING`, [randomUUID(), email, name]);
		}
		await c.query(
			`INSERT INTO "GroupMembership"(id, "userId", "groupId", "addedBy") SELECT 'gm_' || u.id, u.id, 'grp_admin', 'system:e2e' FROM "User" u WHERE u.email = $1
			 ON CONFLICT ("userId", "groupId") DO UPDATE SET "removedAt" = NULL, "removedBy" = NULL`,
			[ADMIN_EMAIL]
		);
		await c.query(`INSERT INTO "Group"(id, slug, name, "updatedAt") VALUES ($1, $1, $2, now()) ON CONFLICT (id) DO NOTHING`, [fieldGroup, `E2E issues only ${info.project.name}`]);
		await c.query(`INSERT INTO "GroupPermissionGrant"(id, "groupId", permission) VALUES ($1, $2, 'ISSUES_MANAGE') ON CONFLICT DO NOTHING`, [`${fieldGroup}_issues`, fieldGroup]);
		await c.query(`INSERT INTO "GroupMembership"(id, "userId", "groupId") SELECT $1, u.id, $2 FROM "User" u WHERE u.email = $3 ON CONFLICT DO NOTHING`, [
			`${fieldGroup}_m`,
			fieldGroup,
			fieldEmail
		]);
		await session(c, ADMIN_EMAIL, adminToken);
		await session(c, fieldEmail, fieldToken);
	});
});

test.afterAll(async ({}, info) => {
	await withDb(async (c) => {
		await c.query(`DELETE FROM "AuthSession" WHERE "tokenHash" = ANY($1)`, [[hash(adminToken), hash(fieldToken)]]);
		await c.query(`DELETE FROM "Group" WHERE id = $1 OR name = $2`, [fieldGroup, crewName(info.project.name)]);
	});
});

function watchErrors(page: import('@playwright/test').Page) {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !/favicon|nationalmap\.gov|403/i.test(m.text())) errors.push(m.text());
	});
	return errors;
}

test('Admin → Groups: the Admin group is protected; a new group gets a permission and a person', async ({ page, context }, info) => {
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: adminToken, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
	const errors = watchErrors(page);

	await page.goto('/admin?screen=groups&group=grp_admin');
	await page.waitForLoadState('networkidle');
	const detail = page.getByRole('region', { name: 'Admin', exact: true });
	await expect(detail).toBeVisible();
	await expect(detail.getByRole('switch', { name: 'Manage groups for Admin' })).toBeDisabled();
	await expect(detail.getByRole('switch', { name: 'Manage users for Admin' })).toBeDisabled();
	await expect(detail.getByRole('switch', { name: 'See prospects for Admin' })).toHaveAttribute('aria-checked', 'true');
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-56-admin-groups.png`, fullPage: true });

	// You can't remove yourself from the Admin group.
	await detail.getByRole('listitem').filter({ hasText: 'Playwright admin (local test)' }).getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByRole('alert')).toContainText('can’t remove yourself');

	// A new group: created, given Manage issues, and a person added.
	const name = crewName(info.project.name);
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByRole('button', { name: 'Create group' }).click();
	await expect(page.getByRole('status')).toContainText(`Created ${name}`);
	const crew = page.getByRole('region', { name, exact: true });
	const sw = crew.getByRole('switch', { name: `Manage issues for ${name}` });
	await expect(sw).toHaveAttribute('aria-checked', 'false');
	await sw.click();
	await expect(sw).toHaveAttribute('aria-checked', 'true');
	await crew.getByRole('combobox', { name: `Add a person to ${name}` }).selectOption({ label: `Playwright field ${info.project.name} (local test) (${fieldEmail})` });
	await crew.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(crew.getByText(`Playwright field ${info.project.name} (local test)`)).toBeVisible();
	await page.screenshot({ path: `.playwright/screenshots/${info.project.name}-57-admin-group-new.png`, fullPage: true });

	// Delete it again.
	page.once('dialog', (d) => d.accept());
	await crew.getByRole('button', { name: 'Delete group' }).click();
	await expect(page.getByRole('status')).toContainText('Group deleted');
	expect(errors).toEqual([]);
});

test('Only Manage issues: no Admin, and issues can be changed but not texted', async ({ page, context }) => {
	await context.clearCookies();
	await context.addCookies([{ name: COOKIE_NAME, value: fieldToken, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);

	const admin = await page.goto('/admin');
	expect(admin?.status()).toBe(403);

	const errors = watchErrors(page);
	await page.goto('/issues');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0);
	await expect(page.getByText('only people who can manage issues can change their status')).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^(Send to contractor|Send again)$/ })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Contractors' })).toHaveCount(0);
	expect(errors).toEqual([]);
});
