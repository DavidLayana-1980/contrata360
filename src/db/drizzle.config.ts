import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const databaseUrl = process.env['DATABASE_URL']?.trim();
const sqlHost = process.env['SQL_HOST']?.trim();
const sqlPortRaw = process.env['SQL_PORT']?.trim();
const sqlDbName = process.env['SQL_DB_NAME']?.trim();
const user = process.env['SQL_ADMIN_USER']?.trim() || process.env['SQL_USER']?.trim();
const password = process.env['SQL_ADMIN_PASSWORD']?.trim() || process.env['SQL_PASSWORD']?.trim();
const useSsl = process.env['SQL_SSL']?.trim().toLowerCase() === 'true';

const dbCredentials =
  sqlHost && sqlDbName && user && password
    ? (() => {
        const isUnixSocket = sqlHost.startsWith('/');
        const port = !isUnixSocket && sqlPortRaw ? Number(sqlPortRaw) : undefined;
        return {
          host: sqlHost,
          ...(port ? { port } : {}),
          user,
          password,
          database: sqlDbName,
          ssl: useSsl ? { rejectUnauthorized: false } : false,
        };
      })()
    : databaseUrl
      ? { url: databaseUrl }
      : (() => {
          throw new Error(
            'Define DATABASE_URL o las variables SQL_HOST, SQL_DB_NAME, SQL_USER/SQL_ADMIN_USER y SQL_PASSWORD/SQL_ADMIN_PASSWORD.',
          );
        })();

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials,
  verbose: true,
  strict: true,
});
