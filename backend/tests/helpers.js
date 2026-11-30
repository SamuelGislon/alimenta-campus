import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { assertTestDatabaseUrl, createDatabase } from '../src/database.js';
import { runMigrations } from '../src/migrate.js';

export const TEST_JWT_SECRET = 'test-only-secret-with-at-least-32-bytes';
export const TEST_RATE_LIMIT_SECRET = 'test-only-rate-limit-secret-with-at-least-32-bytes';
export const TEST_DATABASE_URL = assertTestDatabaseUrl(
  process.env.DATABASE_URL_TEST
    || 'postgres://alimenta:alimenta_local@127.0.0.1:5433/alimenta_campus_test',
);
const MIGRATIONS_DIRECTORY = fileURLToPath(new URL('../db/migrations/', import.meta.url));

export async function createTestContext(options = {}) {
  const clock = { value: Date.now() };
  const { poolMax = 1, ...appOptions } = options;
  const schema = 'api_test_' + randomBytes(8).toString('hex');
  const adminPool = createDatabase(TEST_DATABASE_URL, { max: 1, allowExitOnIdle: true });
  let pool;
  let server;

  try {
    await adminPool.query('CREATE SCHEMA "' + schema + '"');
    pool = createDatabase(TEST_DATABASE_URL, {
      max: poolMax,
      allowExitOnIdle: true,
      options: '-c search_path=' + schema,
    });
    await runMigrations(pool, MIGRATIONS_DIRECTORY);
    const app = createApp({
      pool,
      jwtSecret: TEST_JWT_SECRET,
      rateLimitSecret: TEST_RATE_LIMIT_SECRET,
      frontendOrigin: 'http://localhost:5173',
      trustProxyHops: 0,
      now: () => clock.value,
      bcryptRounds: 10,
      loginMaxFailures: 5,
      loginWindowMs: 15 * 60 * 1000,
      ...appOptions,
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    const baseUrl = 'http://127.0.0.1:' + address.port;

    return {
      app,
      pool,
      schema,
      clock,
      baseUrl,
      async request(route, { body, headers, ...requestOptions } = {}) {
        const requestHeaders = new Headers(headers);
        if (body !== undefined && !requestHeaders.has('content-type')) {
          requestHeaders.set('content-type', 'application/json');
        }
        return fetch(baseUrl + route, {
          ...requestOptions,
          headers: requestHeaders,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      },
      async close() {
        if (server?.listening) {
          await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
          });
        }
        await pool.end();
        await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
        await adminPool.end();
      },
    };
  } catch (error) {
    if (server?.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    await pool?.end();
    await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE').catch(() => {});
    await adminPool.end();
    throw error;
  }
}

export async function registerUser(context, email = 'aluna@udesc.br', senha = 'Senha-segura-123') {
  const response = await context.request('/usuarios', {
    method: 'POST',
    body: { email, senha },
  });
  if (!response.ok) throw new Error('cadastro falhou com ' + response.status);
  return response.json();
}

export async function loginUser(context, email = 'aluna@udesc.br', senha = 'Senha-segura-123') {
  const response = await context.request('/login', {
    method: 'POST',
    body: { email, senha },
  });
  if (!response.ok) throw new Error('login falhou com ' + response.status);
  return response;
}

export function cookiePair(response) {
  const setCookie = response.headers.get('set-cookie');
  if (!setCookie) throw new Error('resposta não definiu cookie');
  return setCookie.split(';', 1)[0];
}
