import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    const databaseUrl = process.env['DATABASE_URL']?.trim();
    const sqlHost = process.env['SQL_HOST']?.trim();
    const sqlPortRaw = process.env['SQL_PORT']?.trim();
    const isUnixSocket = Boolean(sqlHost && sqlHost.startsWith('/'));
    const port = !isUnixSocket && sqlPortRaw ? Number(sqlPortRaw) : undefined;
    const useSsl = process.env['SQL_SSL']?.trim().toLowerCase() === 'true';

    if (sqlHost) {
      global._postgresPool = new Pool({
        host: sqlHost,
        ...(port ? { port } : {}),
        user: process.env['SQL_USER'],
        password: process.env['SQL_PASSWORD'],
        database: process.env['SQL_DB_NAME'],
        ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
        max: 15,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 15000,
      });
    } else if (databaseUrl) {
      global._postgresPool = new Pool({
        connectionString: databaseUrl,
        ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
        max: 15,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 15000,
      });
    } else {
      global._postgresPool = new Pool({
        max: 15,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 15000,
      });
    }

    global._postgresPool.on('error', (err) => {
      console.error('Error inesperado en cliente inactivo del pool de base de datos:', err);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });

export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (global._postgresPool) {
    await global._postgresPool.end();
    global._postgresPool = undefined;
  }
}
