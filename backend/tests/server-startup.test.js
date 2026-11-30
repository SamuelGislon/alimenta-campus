import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { afterAll, describe, expect, it } from 'vitest';
import { assertTestDatabaseUrl, createDatabase } from '../src/database.js';
import { startServer } from '../src/server.js';
import { TEST_DATABASE_URL, TEST_JWT_SECRET, TEST_RATE_LIMIT_SECRET } from './helpers.js';

const testUrl = assertTestDatabaseUrl(TEST_DATABASE_URL);
const adminPool = createDatabase(testUrl, { max: 1, allowExitOnIdle: true });
const schemas = new Set();

afterAll(async () => {
  for (const schema of schemas) {
    await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  }
  await adminPool.end();
});

describe('startup local da API', () => {
  it('não aplica migrações automaticamente ao iniciar o servidor', async () => {
    const schema = 'startup_test_' + randomBytes(6).toString('hex');
    schemas.add(schema);
    await adminPool.query('CREATE SCHEMA "' + schema + '"');
    const pool = createDatabase(testUrl, {
      max: 1,
      allowExitOnIdle: true,
      options: '-c search_path=' + schema,
    });
    const runtime = startServer({
      pool,
      env: {
        JWT_SECRET: TEST_JWT_SECRET,
        RATE_LIMIT_SECRET: TEST_RATE_LIMIT_SECRET,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        ADMIN_EMAIL: 'admin.demo@alimenta-campus.invalid',
        ADMIN_PASSWORD: 'Senha-admin-demo-123',
        PORT: '0',
      },
    });

    try {
      await once(runtime.server, 'listening');
      const result = await pool.query("SELECT to_regclass('schema_migrations') AS table_name");
      expect(result.rows[0].table_name).toBeNull();
      const users = await pool.query("SELECT to_regclass('usuarios') AS table_name");
      expect(users.rows[0].table_name).toBeNull();
    } finally {
      await new Promise((resolve, reject) => {
        runtime.server.close((error) => error ? reject(error) : resolve());
      });
      await pool.end();
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      schemas.delete(schema);
    }
  });
});
