import pg from 'pg';
import { config } from './config.js';

// The API connects as gs_admin (bypasses row security, like Supabase's service
// role). Anything done on behalf of a signed-in user must check access itself,
// or run through withUser() so the database's own rules apply.
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

pool.on('error', (error) => console.error('[db] idle client error', error.message));

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function one(text, params = []) {
  const { rows } = await pool.query(text, params);
  return rows[0] ?? null;
}

export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Run queries with a user's identity so auth.uid() and access helpers see them. */
export async function withUser(userId, fn) {
  return transaction(async (client) => {
    await client.query(
      "select set_config('request.jwt.claims', $1, true)",
      [JSON.stringify({ sub: userId, role: 'authenticated' })],
    );
    return fn(client);
  });
}
