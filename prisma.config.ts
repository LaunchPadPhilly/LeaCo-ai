import { existsSync } from 'node:fs';
import { defineConfig, env } from 'prisma/config';
import { databaseUrlFromEnv } from './src/lib/server/databaseUrl.ts';

// Prisma CLI does not load .env.local by default (only .env). This project keeps
// real values in .env.local (git-ignored) and only documents names in .env.example.
// .env.local does not exist on Vercel (or CI) — env vars are injected directly into
// process.env there, so only load the file when it's actually present.
if (existsSync('.env.local')) {
	process.loadEnvFile('.env.local');
}

// Deployed, the migration task gets the RDS-managed credential as DB_HOST/DB_PORT/DB_NAME/
// DB_USERNAME/DB_PASSWORD (fresh at every task start, so a rotation never breaks a deploy);
// elsewhere DATABASE_URL. See src/lib/server/databaseUrl.ts. env() keeps Prisma's own error
// when neither is set.
const url = databaseUrlFromEnv(process.env) ?? env('DATABASE_URL');

export default defineConfig({
	schema: 'prisma/schema.prisma',
	migrations: {
		path: 'prisma/migrations'
	},
	datasource: {
		url
	}
});
