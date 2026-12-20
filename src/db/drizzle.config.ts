import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const sqlHost = process.env['SQL_HOST'];
const sqlPortRaw = process.env['SQL_PORT'];
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'];

if (!sqlHost) throw new Error('SQL_HOST must be set in environment variables.');
if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in environment variables.');
if (!user) throw new Error('SQL_ADMIN_USER must be set in environment variables.');
if (!password) throw new Error('SQL_ADMIN_PASSWORD must be set in environment variables.');

const isUnixSocket = sqlHost.startsWith('/');
const port = !isUnixSocket && sqlPortRaw ? Number(sqlPortRaw) : undefined;

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: sqlHost,
    ...(port ? { port } : {}),
    user,
    password,
    database: sqlDbName,
    ssl: false,
  },
  verbose: true,
  strict: true,
});