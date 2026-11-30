import { createApp } from '../backend/src/app.js';
import { createDatabase } from '../backend/src/database.js';

const ROUTE_QUERY_PARAMETER = '__alimenta_path';

export function createVercelHandler({
  env = process.env,
  logger = console,
  poolFactory = createDatabase,
} = {}) {
  let app;

  function getApp() {
    if (app) return app;
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is missing.');
    const pool = poolFactory(env.DATABASE_URL, {
      max: 1,
      production: env.NODE_ENV === 'production',
    });
    app = createApp({
      pool,
      jwtSecret: env.JWT_SECRET,
      rateLimitSecret: env.RATE_LIMIT_SECRET,
      frontendOrigin: env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
      trustProxyHops: Number(env.TRUST_PROXY_HOPS ?? 0),
      logger,
    });
    return app;
  }

  return function vercelExpressHandler(req, res) {
    try {
      const requestUrl = new URL(req.url || '/', 'http://vercel.internal');
      const routedPaths = requestUrl.searchParams.getAll(ROUTE_QUERY_PARAMETER);
      if (routedPaths.length) {
        const routedPath = routedPaths.at(-1);
        if (!routedPath.startsWith('/') || routedPath.startsWith('//')) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ erro: 'dados inválidos' }));
          return;
        }
        requestUrl.searchParams.delete(ROUTE_QUERY_PARAMETER);
        const query = requestUrl.searchParams.toString();
        req.url = routedPath + (query ? '?' + query : '');
        req.originalUrl = req.url;
      }
      return getApp()(req, res);
    } catch {
      if (logger?.error) logger.error('Falha ao inicializar a API.');
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ erro: 'serviço temporariamente indisponível' }));
    }
  };
}

const handler = createVercelHandler();
export default handler;
