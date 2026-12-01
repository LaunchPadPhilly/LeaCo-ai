/**
 * The current RDS master password, re-read from the RDS-managed secret while the server runs.
 *
 * ECS injects DB_PASSWORD once, at task start. AWS rotates the managed password every 7 days,
 * after which that value is wrong for every new connection. So when DB_SECRET_ARN is set, the
 * password is fetched from Secrets Manager (with the task role) and cached for one minute: a
 * rotation reaches new connections within a minute, and a busy server makes at most one
 * GetSecretValue call a minute. Without DB_SECRET_ARN (local, tests) DB_PASSWORD is used as is.
 *
 * Never logs or returns anything but the password to node-postgres; errors name no value.
 */

type Env = Partial<Record<'DB_PASSWORD' | 'DB_SECRET_ARN' | 'AWS_REGION' | 'AWS_DEFAULT_REGION', string>>;

export const PASSWORD_CACHE_MS = 60_000;

type Fetcher = (secretArn: string, region: string | undefined) => Promise<string>;

let cache: { at: number; value: string } | null = null;
let inFlight: Promise<string> | null = null;

/** Reads `password` from the secret with the AWS SDK, loaded only when needed. */
const fetchFromSecretsManager: Fetcher = async (secretArn, region) => {
	const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
	const client = new SecretsManagerClient(region ? { region } : {});
	const out = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
	const password = out.SecretString ? (JSON.parse(out.SecretString) as { password?: unknown }).password : undefined;
	if (typeof password !== 'string' || !password) throw new Error('The RDS secret has no password field.');
	return password;
};

export async function rdsPassword(env: Env, now = Date.now(), fetcher: Fetcher = fetchFromSecretsManager): Promise<string> {
	const arn = env.DB_SECRET_ARN?.trim();
	const injected = env.DB_PASSWORD ?? '';
	if (!arn) return injected;
	if (cache && now - cache.at < PASSWORD_CACHE_MS) return cache.value;

	inFlight ??= fetcher(arn, env.AWS_REGION || env.AWS_DEFAULT_REGION)
		.then((value) => {
			cache = { at: Date.now(), value };
			return value;
		})
		.finally(() => (inFlight = null));
	try {
		return await inFlight;
	} catch {
		// Secrets Manager unreachable or access denied: fall back to the last value we had, then to
		// the one ECS injected at start. Either may be stale, and Postgres will say so.
		console.error('[db] could not re-read the RDS secret; using the last known password.');
		return cache?.value ?? injected;
	}
}

/** Tests only. */
export function resetRdsPasswordCache() {
	cache = null;
	inFlight = null;
}
