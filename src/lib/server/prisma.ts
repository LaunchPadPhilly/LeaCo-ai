// First: the build's post-build analysis imports route modules without hooks.server.ts, so this
// module can be the first to read process.env. Loads .env.local only when the file exists.
import './load-local-env.ts';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../../prisma/generated/prisma/client.ts';
import { databaseUrlFromEnv, usesRdsSecretParts } from './databaseUrl.ts';
import { rdsPassword } from './rdsPassword.ts';

const globalForPrisma = globalThis as unknown as {
	prisma?: PrismaClient;
};

function createPrismaClient() {
	const env = process.env;

	if (usesRdsSecretParts(env)) {
		// Deployed: the credential comes from the RDS-managed secret (src/lib/server/databaseUrl.ts).
		// The password is a function, which node-postgres calls for every new connection, so a
		// rotation reaches new connections within a minute without restarting the task.
		// Host, port and user are separate fields: a connection string would override `password`.
		const pool = new pg.Pool({
			host: env.DB_HOST!.trim(),
			port: Number((env.DB_PORT ?? '').trim() || '5432'),
			database: (env.DB_NAME ?? '').trim(),
			user: (env.DB_USERNAME ?? '').trim(),
			password: () => rdsPassword(env),
			ssl: { rejectUnauthorized: false }
		});
		return new PrismaClient({ adapter: new PrismaPg(pool) });
	}

	// Fail loudly. A missing DATABASE_URL used to fall back to a localhost placeholder,
	// which turned a configuration mistake into a connection error that looked like a
	// network problem. Build-time contexts (Dockerfile, CI) set a placeholder explicitly.
	const connectionString = databaseUrlFromEnv(env);
	if (!connectionString) {
		throw new Error(
			'DATABASE_URL is required. Set it in .env.local for local development; deployed tasks receive the RDS credential from Secrets Manager.'
		);
	}

	const isAwsRds = connectionString.includes('amazonaws.com');
	const pool = new pg.Pool({
		connectionString: isAwsRds
			? connectionString.replace(/([?&])sslmode=[^&]*&?/g, '$1').replace(/[?&]$/g, '')
			: connectionString,
		ssl: isAwsRds ? { rejectUnauthorized: false } : undefined
	});

	return new PrismaClient({ adapter: new PrismaPg(pool) });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
