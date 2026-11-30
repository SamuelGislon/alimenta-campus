import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.js';
import { createDatabase } from './database.js';

export function startServer({ env = process.env, pool, logger = console } = {}) {
  const databasePool = pool ?? createDatabase(env.DATABASE_URL);
  const app = createApp({
    pool: databasePool,
    jwtSecret: env.JWT_SECRET,
    rateLimitSecret: env.RATE_LIMIT_SECRET,
    frontendOrigin: env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
    trustProxyHops: Number(env.TRUST_PROXY_HOPS ?? 0),
    logger,
  });
  const port = Number(env.PORT ?? 3000);
  const server = app.listen(port, () => {
    logger?.log?.('API do Alimenta Campus disponível na porta ' + port + '.');
  });
  return { app, pool: databasePool, server };
}

function runCli() {
  const runtime = startServer();
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    runtime.server.close(() => {
      runtime.pool.end().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runCli();
  } catch {
    console.error('Falha ao iniciar a API.');
    process.exitCode = 1;
  }
}
