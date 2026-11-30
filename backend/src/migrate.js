import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDatabase } from './database.js';

const MIGRATION_LOCK_NAMESPACE = 1095521090;
const MIGRATION_LOCK_ID = 1;

export async function runMigrations(pool, migrationsDir) {
  const filenames = (await readdir(migrationsDir))
    .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/iu.test(name))
    .sort();
  const client = await pool.connect();
  const appliedNow = [];
  let lockAcquired = false;

  try {
    await client.query('SELECT pg_advisory_lock($1, $2)', [
      MIGRATION_LOCK_NAMESPACE,
      MIGRATION_LOCK_ID,
    ]);
    lockAcquired = true;

    for (const filename of filenames) {
      const url = pathToFileURL(migrationsDir + '/' + filename);
      const sql = await readFile(url, 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const historyTable = await client.query(
        "SELECT to_regclass('schema_migrations') AS table_name",
      );
      let recorded = null;
      if (historyTable.rows[0].table_name) {
        const result = await client.query(
          'SELECT checksum FROM schema_migrations WHERE version = $1',
          [filename],
        );
        recorded = result.rows[0] ?? null;
      }

      if (recorded) {
        if (recorded.checksum !== checksum) {
          throw new Error('Migration checksum mismatch: ' + filename);
        }
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(
          'CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, checksum CHAR(64) NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)',
        );
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)',
          [filename, checksum],
        );
        await client.query('COMMIT');
        appliedNow.push(filename);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
    }

    return appliedNow;
  } finally {
    if (lockAcquired) {
      await client.query('SELECT pg_advisory_unlock($1, $2)', [
        MIGRATION_LOCK_NAMESPACE,
        MIGRATION_LOCK_ID,
      ]).catch(() => {});
    }
    client.release();
  }
}

async function runCli() {
  const connectionString = process.env.MIGRATION_DATABASE_URL;
  if (!connectionString) throw new Error('MIGRATION_DATABASE_URL is required.');
  const pool = createDatabase(connectionString, { max: 1 });
  try {
    const directory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
    const applied = await runMigrations(pool, directory);
    console.log('Migrations applied: ' + (applied.join(', ') || 'none'));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch(() => {
    console.error('Migration command failed.');
    process.exitCode = 1;
  });
}
