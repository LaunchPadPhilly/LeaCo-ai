/**
 * Where the database connection comes from (Play 14 section D, "Rotation").
 *
 * Deployed (UAT), the RDS master password is managed and rotated by AWS every 7 days. A copy of
 * it inside DATABASE_URL went stale at each rotation and took the site down, so ECS injects the
 * credential from the RDS-managed secret itself, plus the non-secret parts of the address:
 *
 *   DB_HOST, DB_PORT, DB_NAME   task-definition environment (from Terraform)
 *   DB_USERNAME, DB_PASSWORD    `valueFrom` the RDS secret's `username` / `password` keys
 *   DB_SECRET_ARN               that secret's ARN, so a running server can re-read the password
 *                               after a rotation without a restart (src/lib/server/prisma.ts)
 *
 * When DB_HOST and DB_PASSWORD are both set they win; otherwise DATABASE_URL is used unchanged,
 * which is how local development (.env.local) and older task definitions keep working.
 *
 * Plain `process.env`-style input (never `$env`): the MCP process and the Prisma CLI import this.
 * Nothing here prints or logs a value.
 */

export type DatabaseEnv = Partial<Record<'DATABASE_URL' | 'DB_HOST' | 'DB_PORT' | 'DB_NAME' | 'DB_USERNAME' | 'DB_PASSWORD', string>>;

/** True when the connection is built from the RDS-managed secret's parts. */
export function usesRdsSecretParts(env: DatabaseEnv): boolean {
	return Boolean(env.DB_HOST?.trim() && env.DB_PASSWORD);
}

/**
 * The connection string to use, or null when neither form is configured. User and password are
 * percent-encoded: RDS-managed passwords routinely contain `#`, `?`, `/`, `@` and `|`.
 */
export function databaseUrlFromEnv(env: DatabaseEnv): string | null {
	if (usesRdsSecretParts(env)) {
		const host = env.DB_HOST!.trim();
		const port = (env.DB_PORT ?? '').trim() || '5432';
		const name = (env.DB_NAME ?? '').trim();
		const user = (env.DB_USERNAME ?? '').trim();
		if (!user) return null;
		if (!/^\d+$/.test(port)) return null;
		return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(env.DB_PASSWORD!)}@${host}:${port}/${encodeURIComponent(name)}`;
	}
	const url = env.DATABASE_URL?.trim();
	return url ? url : null;
}
