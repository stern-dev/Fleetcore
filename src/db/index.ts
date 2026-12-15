import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_POOL_ERROR_CODES = new Set(['57P01', '57P02', '57P03', '08003', '08006', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT']);

export function isTransientPoolError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { message?: unknown; code?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  const message = typeof record.message === 'string' ? record.message : '';
  if (code && TRANSIENT_POOL_ERROR_CODES.has(code)) return true;
  return (
    message.includes('Connection terminated unexpectedly') ||
    message.includes('Connection terminated') ||
    message.includes('terminating connection due to administrator command')
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 5000,
      allowExitOnIdle: true,
      connectionTimeoutMillis: 20000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });

    global._postgresPool.on('error', (err) => {
      if (isTransientPoolError(err)) {
        console.warn('[db] Idle SQL pool client closed; pool will reconnect on next query.');
        return;
      }
      console.error('[db] Unexpected SQL pool client error:', err instanceof Error ? err.message : String(err));
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });

export async function closeDbPool(): Promise<void> {
  if (global._postgresPool) {
    const activePool = global._postgresPool;
    global._postgresPool = undefined;
    await activePool.end();
  }
}

export type TenantDbExecutor = Parameters<Parameters<typeof db.transaction>[0]>[0];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Executes a callback inside a PostgreSQL transaction bound to a single tenant
 * via transaction-local `app.current_organization_id` (enforced by RLS policies).
 */
export async function withTenantContext<T>(
  organizationId: string,
  fn: (tx: TenantDbExecutor) => Promise<T>
): Promise<T> {
  if (!UUID_REGEX.test(organizationId)) {
    throw new Error('Invalid organization UUID provided to tenant context');
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`);
    return fn(tx);
  });
}
