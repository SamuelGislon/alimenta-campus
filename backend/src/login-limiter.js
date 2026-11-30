import { createHmac } from 'node:crypto';
import { withTransaction } from './database.js';

function scopeDigest(key, hmacSecret) {
  const separator = key.indexOf(':');
  const kind = key.slice(0, separator);
  const value = key.slice(separator + 1);
  if (separator < 1 || !value || !['account', 'ip'].includes(kind)) {
    throw new Error('Chave de limite de login inválida.');
  }
  return {
    kind,
    hash: createHmac('sha256', hmacSecret).update(kind + ':' + value).digest('hex'),
  };
}

export function createLoginAttemptLimiter({
  pool,
  hmacSecret,
  maxFailures = 5,
  windowMs = 15 * 60 * 1000,
  now = Date.now,
} = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new Error('Uma conexão PostgreSQL é obrigatória para o limitador de login.');
  }
  if (typeof hmacSecret !== 'string' || Buffer.byteLength(hmacSecret, 'utf8') < 32) {
    throw new Error('RATE_LIMIT_SECRET deve conter pelo menos 32 bytes.');
  }
  if (!Number.isInteger(maxFailures) || maxFailures < 1 || !Number.isFinite(windowMs) || windowMs < 1) {
    throw new Error('Configuração do limitador de login inválida.');
  }

  function digests(keys) {
    return [...new Map(keys.map((key) => {
      const digest = scopeDigest(key, hmacSecret);
      return [digest.hash, digest];
    })).values()].sort((a, b) => a.hash.localeCompare(b.hash));
  }

  return {
    async isBlocked(keys) {
      const scopes = digests(keys);
      if (!scopes.length) return false;
      const result = await pool.query(
        'SELECT 1 FROM login_attempts WHERE scope_hash = ANY($1::char(64)[]) AND expires_at > $2 AND failed_count >= $3 LIMIT 1',
        [scopes.map((scope) => scope.hash), new Date(now()), maxFailures],
      );
      return result.rowCount > 0;
    },

    async consumeAttempt(keys) {
      const scopes = digests(keys);
      if (!scopes.length) return false;
      const currentTime = new Date(now());
      const expiresAt = new Date(currentTime.getTime() + windowMs);
      return withTransaction(pool, async (client) => {
        let blocked = false;
        for (const scope of scopes) {
          const result = await client.query(`
            INSERT INTO login_attempts (scope_hash, scope_kind, failed_count, window_started_at, expires_at)
            VALUES ($1, $2, 1, $3, $4)
            ON CONFLICT (scope_hash) DO UPDATE SET
              scope_kind = EXCLUDED.scope_kind,
              failed_count = CASE
                WHEN login_attempts.expires_at <= EXCLUDED.window_started_at THEN 1
                WHEN login_attempts.failed_count <= $5 THEN login_attempts.failed_count + 1
                ELSE login_attempts.failed_count
              END,
              window_started_at = CASE
                WHEN login_attempts.expires_at <= EXCLUDED.window_started_at THEN EXCLUDED.window_started_at
                ELSE login_attempts.window_started_at
              END,
              expires_at = CASE
                WHEN login_attempts.expires_at <= EXCLUDED.window_started_at THEN EXCLUDED.expires_at
                ELSE login_attempts.expires_at
              END
            RETURNING failed_count
          `, [scope.hash, scope.kind, currentTime, expiresAt, maxFailures]);
          if (result.rows[0].failed_count > maxFailures) blocked = true;
        }
        return blocked;
      });
    },

    async recordFailure(keys) {
      const scopes = digests(keys);
      const currentTime = new Date(now());
      const expiresAt = new Date(currentTime.getTime() + windowMs);
      await withTransaction(pool, async (client) => {
        for (const scope of scopes) {
          await client.query(`
            INSERT INTO login_attempts (scope_hash, scope_kind, failed_count, window_started_at, expires_at)
            VALUES ($1, $2, 1, $3, $4)
            ON CONFLICT (scope_hash) DO UPDATE SET
              scope_kind = EXCLUDED.scope_kind,
              failed_count = CASE
                WHEN login_attempts.expires_at <= EXCLUDED.window_started_at THEN 1
                ELSE login_attempts.failed_count + 1
              END,
              window_started_at = CASE
                WHEN login_attempts.expires_at <= EXCLUDED.window_started_at THEN EXCLUDED.window_started_at
                ELSE login_attempts.window_started_at
              END,
              expires_at = CASE
                WHEN login_attempts.expires_at <= EXCLUDED.window_started_at THEN EXCLUDED.expires_at
                ELSE login_attempts.expires_at
              END
          `, [scope.hash, scope.kind, currentTime, expiresAt]);
        }
      });
    },

    async clear(keys) {
      const scopes = digests(keys);
      if (!scopes.length) return;
      await pool.query('DELETE FROM login_attempts WHERE scope_hash = ANY($1::char(64)[])', [
        scopes.map((scope) => scope.hash),
      ]);
    },
  };
}
