import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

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
