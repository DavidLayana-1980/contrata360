import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const databaseUrl = process.env['DATABASE_URL'];
const sqlHost = process.env['SQL_HOST'];
const sqlPortRaw = process.env['SQL_PORT'];
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'];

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
          ssl: false,
        };
      })()
    : databaseUrl
      ? { url: databaseUrl }
      : (() => {
          throw new Error(
            'Define DATABASE_URL o las variables SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER y SQL_ADMIN_PASSWORD.',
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