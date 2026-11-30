import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createLoginAttemptLimiter } from '../src/login-limiter.js';
import { createDatabase } from '../src/database.js';
import {
  createTestContext,
  loginUser,
  registerUser,
  TEST_DATABASE_URL,
  TEST_RATE_LIMIT_SECRET,
} from './helpers.js';

describe('limitador de tentativas de login no PostgreSQL', () => {
  let context;

  afterEach(async () => {
    await context?.close();
    context = undefined;
  });

  it('compartilha tentativas entre instâncias e guarda somente HMAC dos escopos', async () => {
    context = await createTestContext();
    const peerPool = createDatabase(TEST_DATABASE_URL, {
      max: 2,
      allowExitOnIdle: true,
      options: '-c search_path=' + context.schema,
    });
    try {
      const options = {
        hmacSecret: TEST_RATE_LIMIT_SECRET,
        now: () => context.clock.value,
        maxFailures: 2,
      };
      const instanceA = createLoginAttemptLimiter({ pool: context.pool, ...options });
      const instanceB = createLoginAttemptLimiter({ pool: peerPool, ...options });
      const keys = ['account:aluna@udesc.br', 'ip:198.51.100.42'];

      await instanceA.recordFailure(keys);
      await instanceB.recordFailure(keys);

      expect(await instanceA.isBlocked(keys)).toBe(true);
      const rows = await context.pool.query('SELECT scope_hash, scope_kind FROM login_attempts ORDER BY scope_kind');
      expect(rows.rows).toHaveLength(2);
      expect(JSON.stringify(rows.rows)).not.toContain('aluna@udesc.br');
      expect(JSON.stringify(rows.rows)).not.toContain('198.51.100.42');
      expect(rows.rows.map((row) => row.scope_kind).sort()).toEqual(['account', 'ip']);
    } finally {
      await peerPool.end();
    }
  });

  it('atualiza chaves concorrentes em ordem determinística sem perder incrementos', async () => {
    context = await createTestContext();
    const peerPool = createDatabase(TEST_DATABASE_URL, {
      max: 5,
      allowExitOnIdle: true,
      options: '-c search_path=' + context.schema,
    });
    try {
      const options = { hmacSecret: TEST_RATE_LIMIT_SECRET, now: () => context.clock.value };
      const limiters = [
        createLoginAttemptLimiter({ pool: context.pool, ...options }),
        createLoginAttemptLimiter({ pool: peerPool, ...options }),
      ];
      const keys = ['ip:198.51.100.42', 'account:aluna@udesc.br'];
      await Promise.all(Array.from({ length: 12 }, (_, index) =>
        limiters[index % limiters.length].recordFailure(keys.slice().reverse())));

      const counts = await context.pool.query('SELECT failed_count FROM login_attempts ORDER BY scope_kind');
      expect(counts.rows.map((row) => row.failed_count)).toEqual([12, 12]);
    } finally {
      await peerPool.end();
    }
  });

  it('permite somente cinco reservas concorrentes por conta ou IP', async () => {
    context = await createTestContext();
    const peerPool = createDatabase(TEST_DATABASE_URL, {
      max: 5,
      allowExitOnIdle: true,
      options: '-c search_path=' + context.schema,
    });
    try {
      const options = {
        hmacSecret: TEST_RATE_LIMIT_SECRET,
        maxFailures: 5,
        now: () => context.clock.value,
      };
      const limiters = [
        createLoginAttemptLimiter({ pool: context.pool, ...options }),
        createLoginAttemptLimiter({ pool: peerPool, ...options }),
      ];
      const keys = ['account:aluna@udesc.br', 'ip:198.51.100.42'];
      const blocked = await Promise.all(Array.from({ length: 12 }, (_, index) =>
        limiters[index % limiters.length].consumeAttempt(keys)));

      expect(blocked.filter((isBlocked) => !isBlocked)).toHaveLength(5);
      expect(blocked.filter(Boolean)).toHaveLength(7);
    } finally {
      await peerPool.end();
    }
  });

  it('expira o bloqueio pela janela injetada', async () => {
    context = await createTestContext();
    const limiter = createLoginAttemptLimiter({
      pool: context.pool,
      hmacSecret: TEST_RATE_LIMIT_SECRET,
      maxFailures: 1,
      windowMs: 900_000,
      now: () => context.clock.value,
    });
    const key = ['account:aluna@udesc.br'];
    await limiter.recordFailure(key);
    expect(await limiter.isBlocked(key)).toBe(true);
    context.clock.value += 900_000;
    expect(await limiter.isBlocked(key)).toBe(false);
  });

  it('remove as contagens da conta e do IP após login válido', async () => {
    context = await createTestContext();
    await registerUser(context);
    await context.request('/login', {
      method: 'POST',
      body: { email: 'aluna@udesc.br', senha: 'senha incorreta' },
    });

    const success = await loginUser(context);

    expect(success.status).toBe(200);
    const rows = await context.pool.query('SELECT scope_hash FROM login_attempts');
    expect(rows.rows).toHaveLength(0);
  });

  it('usa o IP do salto confiável e ignora um X-Forwarded-For mais distante falsificado', async () => {
    context = await createTestContext({ trustProxyHops: 1 });
    const spoofedIp = '203.0.113.99';
    const clientIp = '198.51.100.42';
    for (const spoof of ['203.0.113.99', '192.0.2.7']) {
      await context.request('/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': `${spoof}, ${clientIp}` },
        body: { email: 'aluna@udesc.br', senha: 'senha incorreta' },
      });
    }

    const ipHash = createHmac('sha256', TEST_RATE_LIMIT_SECRET).update('ip:' + clientIp).digest('hex');
    const spoofHash = createHmac('sha256', TEST_RATE_LIMIT_SECRET).update('ip:' + spoofedIp).digest('hex');
    const savedClient = await context.pool.query('SELECT failed_count FROM login_attempts WHERE scope_hash = $1', [ipHash]);
    const savedSpoof = await context.pool.query('SELECT failed_count FROM login_attempts WHERE scope_hash = $1', [spoofHash]);
    expect(savedClient.rows[0].failed_count).toBe(2);
    expect(savedSpoof.rows).toHaveLength(0);
  });
});
