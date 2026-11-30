import pg from 'pg';

const { Pool } = pg;
const SSL_QUERY_PARAMETERS = ['sslmode', 'sslcert', 'sslkey', 'sslrootcert'];

export function assertTestDatabaseUrl(connectionString) {
  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL_TEST must target alimenta_campus_test.');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)
      || parsed.pathname !== '/alimenta_campus_test') {
    throw new Error('DATABASE_URL_TEST must target alimenta_campus_test.');
  }
  return connectionString;
}

export function createDatabase(connectionString = process.env.DATABASE_URL, options = {}) {
  if (typeof connectionString !== 'string' || !connectionString) {
    throw new Error('DATABASE_URL is required.');
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL is invalid.');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL must use PostgreSQL.');
  }

  for (const parameter of SSL_QUERY_PARAMETERS) parsed.searchParams.delete(parameter);
  const production = options.production ?? process.env.NODE_ENV === 'production';
  const { production: _production, ...poolOptions } = options;
  const config = {
    connectionString: parsed.toString(),
    max: poolOptions.max ?? (process.env.VERCEL ? 1 : 10),
    connectionTimeoutMillis: poolOptions.connectionTimeoutMillis ?? 5000,
    idleTimeoutMillis: poolOptions.idleTimeoutMillis ?? 10000,
    allowExitOnIdle: poolOptions.allowExitOnIdle ?? false,
    ...poolOptions,
  };

  if (production) config.ssl = poolOptions.ssl ?? { rejectUnauthorized: true };
  else if (poolOptions.ssl === undefined) config.ssl = false;

  return new Pool(config);
}

export async function withTransaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
