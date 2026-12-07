import { beforeEach, describe, expect, it, vi } from 'vitest';
import { databaseUrlFromEnv, usesRdsSecretParts } from '../../src/lib/server/databaseUrl.ts';
import { PASSWORD_CACHE_MS, rdsPassword, resetRdsPasswordCache } from '../../src/lib/server/rdsPassword.ts';

// The RDS master password rotates every 7 days; deployed tasks read it from the RDS-managed secret
// (Play 14 section D). Test passwords below are made up and carry the characters RDS uses.

describe('databaseUrlFromEnv', () => {
	const parts = { DB_HOST: 'dbhost', DB_PORT: '5432', DB_NAME: 'leaco', DB_USERNAME: 'app_admin', DB_PASSWORD: 'a#b?c/d@e|f' };

	it('builds the URL from the RDS secret parts, percent-encoding the password', () => {
		const url = databaseUrlFromEnv(parts)!;
		expect(url).toBe('postgresql://app_admin:a%23b%3Fc%2Fd%40e%7Cf@dbhost:5432/leaco');
		expect(decodeURIComponent(new URL(url).password)).toBe(parts.DB_PASSWORD);
	});
	it('prefers the parts over a stale DATABASE_URL', () => {
		expect(databaseUrlFromEnv({ ...parts, DATABASE_URL: 'postgresql://app_admin:old@dbhost:5432/leaco' })).toContain('a%23b');
		expect(usesRdsSecretParts(parts)).toBe(true);
	});
	it('falls back to DATABASE_URL without the parts (local development)', () => {
		expect(databaseUrlFromEnv({ DATABASE_URL: ' postgresql://u:p@localhost:5432/leaco ' })).toBe('postgresql://u:p@localhost:5432/leaco');
		expect(usesRdsSecretParts({ DATABASE_URL: 'x', DB_HOST: 'h' })).toBe(false);
	});
	it('defaults the port, and refuses a missing user or a bad port', () => {
		expect(databaseUrlFromEnv({ ...parts, DB_PORT: '' })).toContain(':5432/');
		expect(databaseUrlFromEnv({ ...parts, DB_USERNAME: '' })).toBeNull();
		expect(databaseUrlFromEnv({ ...parts, DB_PORT: '5432:5432' })).toBeNull();
		expect(databaseUrlFromEnv({})).toBeNull();
	});
});

describe('rdsPassword', () => {
	beforeEach(() => resetRdsPasswordCache());
	const env = { DB_PASSWORD: 'injected-at-start', DB_SECRET_ARN: 'arn:aws:secretsmanager:us-east-1:111111111111:secret:rds!db-x', AWS_REGION: 'us-east-1' };

	it('uses the injected password when there is no secret ARN', async () => {
		const fetcher = vi.fn();
		expect(await rdsPassword({ DB_PASSWORD: 'local' }, 0, fetcher)).toBe('local');
		expect(fetcher).not.toHaveBeenCalled();
	});
	it('reads the current password from the secret and caches it for a minute', async () => {
		const fetcher = vi.fn().mockResolvedValueOnce('rotated-1').mockResolvedValueOnce('rotated-2');
		expect(await rdsPassword(env, 1_000, fetcher)).toBe('rotated-1');
		expect(await rdsPassword(env, 1_000 + PASSWORD_CACHE_MS - 1, fetcher)).toBe('rotated-1');
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(fetcher).toHaveBeenCalledWith(env.DB_SECRET_ARN, 'us-east-1');
	});
	it('re-reads after the cache expires, so a rotation is picked up', async () => {
		const fetcher = vi.fn().mockResolvedValueOnce('before').mockResolvedValueOnce('after');
		await rdsPassword(env, Date.now(), fetcher);
		expect(await rdsPassword(env, Date.now() + PASSWORD_CACHE_MS + 1, fetcher)).toBe('after');
	});
	it('shares one request between concurrent new connections', async () => {
		const fetcher = vi.fn().mockResolvedValue('p');
		await Promise.all([rdsPassword(env, 0, fetcher), rdsPassword(env, 0, fetcher), rdsPassword(env, 0, fetcher)]);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it('falls back to the injected password when Secrets Manager fails, without logging a value', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const fetcher = vi.fn().mockRejectedValue(new Error('AccessDenied'));
		expect(await rdsPassword(env, 0, fetcher)).toBe('injected-at-start');
		expect(errors.mock.calls.flat().join(' ')).not.toContain('injected-at-start');
		errors.mockRestore();
	});
});
