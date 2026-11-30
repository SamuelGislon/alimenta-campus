import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { assertTestDatabaseUrl, createDatabase } from '../src/database.js';
import { runMigrations } from '../src/migrate.js';

const TEST_DATABASE_URL = process.env.DATABASE_URL_TEST
  || 'postgres://alimenta:alimenta_local@127.0.0.1:5433/alimenta_campus_test';
assertTestDatabaseUrl(TEST_DATABASE_URL);

const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const adminPool = createDatabase(TEST_DATABASE_URL);
const schemas = new Set();

async function freshContext() {
  const schema = 'migration_test_' + randomBytes(6).toString('hex');
  schemas.add(schema);
  await adminPool.query('CREATE SCHEMA "' + schema + '"');
  const pool = createDatabase(TEST_DATABASE_URL, { options: '-c search_path=' + schema });
  return { schema, pool };
}

afterAll(async () => {
  for (const schema of schemas) {
    await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  }
  await adminPool.end();
});

describe('PostgreSQL migrations', () => {
  it('refuses test connections to the local or production database', () => {
    expect(() => assertTestDatabaseUrl('postgres://user:pass@localhost/alimenta_campus'))
      .toThrow(/alimenta_campus_test/);
    expect(() => assertTestDatabaseUrl('postgres://user:pass@db.example.com/alimenta_campus'))
      .toThrow(/alimenta_campus_test/);
    expect(assertTestDatabaseUrl(TEST_DATABASE_URL)).toBe(TEST_DATABASE_URL);
  });

  it('creates all application tables in a clean schema', async () => {
    const { pool, schema } = await freshContext();
    try {
      const applied = await runMigrations(pool, migrationsDir);
      expect(applied).toEqual(['001_initial_schema.sql', '002_login_attempts.sql']);
      const result = await pool.query(
        'SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename',
      );
      expect(result.rows.map((row) => row.tablename)).toEqual([
        'cardapios',
        'login_attempts',
        'pedidos',
        'refresh_tokens',
        'schema_migrations',
        'usuarios',
      ]);
    } finally {
      await pool.end();
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      schemas.delete(schema);
    }
  });

  it('applies each migration once and rejects a checksum change', async () => {
    const { pool, schema } = await freshContext();
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'alimenta-migrations-'));
    try {
      await writeFile(join(temporaryDirectory, '001_marker.sql'), 'CREATE TABLE marker (id integer);');
      expect(await runMigrations(pool, temporaryDirectory)).toEqual(['001_marker.sql']);
      expect(await runMigrations(pool, temporaryDirectory)).toEqual([]);
      await writeFile(join(temporaryDirectory, '001_marker.sql'), 'CREATE TABLE marker (id text);');
      await expect(runMigrations(pool, temporaryDirectory)).rejects.toThrow(/checksum/i);
    } finally {
      await pool.end();
      await rm(temporaryDirectory, { recursive: true, force: true });
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      schemas.delete(schema);
    }
  });

  it('enforces unique normalized emails, foreign keys, and cascading user deletion', async () => {
    const { pool, schema } = await freshContext();
    try {
      await runMigrations(pool, migrationsDir);
      const user = await pool.query(
        'INSERT INTO usuarios (email, email_normalizado, senha_hash) VALUES ($1, $2, $3) RETURNING id',
        ['a@udesc.br', 'a@udesc.br', '$2b$12$test'],
      );
      await expect(pool.query(
        'INSERT INTO usuarios (email, email_normalizado, senha_hash) VALUES ($1, $2, $3)',
        ['A@udesc.br', 'a@udesc.br', '$2b$12$test'],
      )).rejects.toMatchObject({ code: '23505' });
      await pool.query(
        'INSERT INTO pedidos (id, usuario_id) VALUES ($1, $2)',
        ['AC-AAAAAA', user.rows[0].id],
      );
      await expect(pool.query(
        'INSERT INTO pedidos (id, usuario_id) VALUES ($1, $2)',
        ['AC-BBBBBB', 2147483000],
      )).rejects.toMatchObject({ code: '23503' });
      await pool.query('DELETE FROM usuarios WHERE id = $1', [user.rows[0].id]);
      const remaining = await pool.query('SELECT id FROM pedidos WHERE id = $1', ['AC-AAAAAA']);
      expect(remaining.rowCount).toBe(0);
    } finally {
      await pool.end();
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      schemas.delete(schema);
    }
  });

  it('rolls back a failed migration without leaving partial DDL or history', async () => {
    const { pool, schema } = await freshContext();
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'alimenta-migration-failure-'));
    try {
      await writeFile(
        join(temporaryDirectory, '001_broken.sql'),
        'CREATE TABLE partial_marker (id integer); SELECT missing_function_for_test();',
      );
      await expect(runMigrations(pool, temporaryDirectory)).rejects.toThrow();
      const partialTable = await pool.query(
        'SELECT to_regclass($1) AS name',
        [schema + '.partial_marker'],
      );
      expect(partialTable.rows[0].name).toBeNull();
      const history = await pool.query(
        "SELECT to_regclass('schema_migrations') AS name",
      );
      expect(history.rows[0].name).toBeNull();
    } finally {
      await pool.end();
      await rm(temporaryDirectory, { recursive: true, force: true });
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      schemas.delete(schema);
    }
  });
});
