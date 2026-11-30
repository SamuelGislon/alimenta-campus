import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import jwt from 'jsonwebtoken';
import { withTransaction } from './database.js';
import { createLoginAttemptLimiter } from './login-limiter.js';

const ACCESS_TOKEN_SECONDS = 15 * 60;
const REFRESH_TOKEN_MILLISECONDS = 14 * 24 * 60 * 60 * 1000;
const REFRESH_COOKIE = 'refresh_token';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function passwordIsValid(password) {
  return [...password].length >= 8 && Buffer.byteLength(password, 'utf8') <= 72;
}

function hashRefreshToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function errorResponse(res, status, message) {
  return res.status(status).json({ erro: message });
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/auth',
    maxAge: REFRESH_TOKEN_MILLISECONDS,
  };
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/auth',
  });
}

function dateFromClock(now) {
  return new Date(now());
}

function isoTimestamp(value) {
  if (value instanceof Date) return value.toISOString();
  return new Date(value).toISOString();
}

function calendarDate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function validCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function issueRefreshToken(executor, usuarioId, familiaId, nowValue) {
  const token = randomBytes(32).toString('base64url');
  await executor.query(
    'INSERT INTO refresh_tokens (usuario_id, token_hash, familia_id, expira_em, criado_em) VALUES ($1, $2, $3, $4, $5)',
    [
      usuarioId,
      hashRefreshToken(token),
      familiaId,
      new Date(nowValue.getTime() + REFRESH_TOKEN_MILLISECONDS),
      nowValue,
    ],
  );
  return token;
}

function issueAccessToken(usuario, jwtSecret) {
  return jwt.sign(
    { sub: String(usuario.id) },
    jwtSecret,
    { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_SECONDS },
  );
}

function createAuthMiddleware({ pool, jwtSecret }) {
  return async function requireAccessToken(req, res, next) {
    const authorization = req.get('authorization') ?? '';
    const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
    if (!match) return errorResponse(res, 401, 'token ausente');

    let payload;
    try {
      payload = jwt.verify(match[1], jwtSecret, { algorithms: ['HS256'] });
    } catch {
      return errorResponse(res, 401, 'token inválido ou expirado');
    }

    const usuarioId = Number(payload.sub);
    if (!Number.isSafeInteger(usuarioId) || usuarioId <= 0) {
      return errorResponse(res, 401, 'token inválido ou expirado');
    }
    try {
      const result = await pool.query('SELECT id, papel FROM usuarios WHERE id = $1', [usuarioId]);
      if (!result.rows[0]) return errorResponse(res, 401, 'token inválido ou expirado');
      req.usuario = result.rows[0];
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function requireRole(role) {
  return function roleGuard(req, res, next) {
    if (req.usuario?.papel !== role) return errorResponse(res, 403, 'sem permissao');
    return next();
  };
}

function publicOrder(row) {
  return {
    id: row.id,
    resumo: row.resumo,
    itens: row.itens,
    status: row.status,
    criado_em: isoTimestamp(row.criado_em),
  };
}

export function createApp({
  pool,
  jwtSecret,
  rateLimitSecret,
  frontendOrigin = 'http://localhost:5173',
  trustProxyHops = 0,
  now = Date.now,
  bcryptRounds = 12,
  loginMaxFailures = 5,
  loginWindowMs = 15 * 60 * 1000,
  logger = null,
} = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new Error('A conexão PostgreSQL é obrigatória.');
  }
  if (typeof jwtSecret !== 'string' || Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    throw new Error('JWT_SECRET deve conter pelo menos 32 bytes.');
  }
  if (typeof rateLimitSecret !== 'string' || Buffer.byteLength(rateLimitSecret, 'utf8') < 32) {
    throw new Error('RATE_LIMIT_SECRET deve conter pelo menos 32 bytes.');
  }
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0) {
    throw new Error('TRUST_PROXY_HOPS deve ser um inteiro igual ou superior a zero.');
  }
  if (!Number.isInteger(bcryptRounds) || bcryptRounds < 10) {
    throw new Error('O custo bcrypt deve ser 10 ou superior.');
  }

  const app = express();
  const loginLimiter = createLoginAttemptLimiter({
    pool,
    hmacSecret: rateLimitSecret,
    maxFailures: loginMaxFailures,
    windowMs: loginWindowMs,
    now,
  });
  const requireAccessToken = createAuthMiddleware({ pool, jwtSecret });
  const requireAdmin = requireRole('admin');
  const requireStudent = requireRole('aluno');

  app.disable('x-powered-by');
  app.set('trust proxy', trustProxyHops);
  app.use(cors({
    origin: frontendOrigin,
    credentials: true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }));
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  app.post('/usuarios', async (req, res, next) => {
    try {
      const email = req.body?.email;
      const senha = req.body?.senha;
      if (typeof email !== 'string' || typeof senha !== 'string') {
        return errorResponse(res, 400, 'dados inválidos');
      }
      const emailNormalizado = normalizeEmail(email);
      if (!EMAIL_PATTERN.test(emailNormalizado) || !passwordIsValid(senha)) {
        return errorResponse(res, 400, 'dados inválidos');
      }

      const senhaHash = await bcrypt.hash(senha, bcryptRounds);
      try {
        const result = await pool.query(
          'INSERT INTO usuarios (email, email_normalizado, senha_hash) VALUES ($1, $2, $3) RETURNING id',
          [emailNormalizado, emailNormalizado, senhaHash],
        );
        return res.status(201).json({
          id: result.rows[0].id,
          email: emailNormalizado,
        });
      } catch (error) {
        if (error.code === '23505') return errorResponse(res, 400, 'dados inválidos');
        throw error;
      }
    } catch (error) {
      return next(error);
    }
  });

  app.post('/login', async (req, res, next) => {
    try {
      const email = req.body?.email;
      const senha = req.body?.senha;
      if (typeof email !== 'string' || typeof senha !== 'string'
          || !EMAIL_PATTERN.test(normalizeEmail(email))) {
        return errorResponse(res, 400, 'dados inválidos');
      }

      const emailNormalizado = normalizeEmail(email);
      const limiterKeys = ['account:' + emailNormalizado, 'ip:' + req.ip];
      if (await loginLimiter.consumeAttempt(limiterKeys)) {
        return errorResponse(res, 429, 'muitas tentativas');
      }

      const result = await pool.query(
        'SELECT id, email_normalizado, senha_hash, papel FROM usuarios WHERE email_normalizado = $1',
        [emailNormalizado],
      );
      const usuario = result.rows[0];
      const senhaConfere = usuario
        && Buffer.byteLength(senha, 'utf8') <= 72
        && await bcrypt.compare(senha, usuario.senha_hash);
      if (!senhaConfere) {
        return errorResponse(res, 401, 'credenciais inválidas');
      }

      await loginLimiter.clear(limiterKeys);
      const nowValue = dateFromClock(now);
      const familiaId = randomUUID();
      const refreshToken = await issueRefreshToken(pool, usuario.id, familiaId, nowValue);
      const accessToken = issueAccessToken(usuario, jwtSecret);
      res.cookie(REFRESH_COOKIE, refreshToken, cookieOptions());
      return res.json({ accessToken, papel: usuario.papel });
    } catch (error) {
      return next(error);
    }
  });

  app.post('/auth/refresh', async (req, res, next) => {
    try {
      const token = req.cookies?.[REFRESH_COOKIE];
      if (!token) {
        clearRefreshCookie(res);
        return errorResponse(res, 401, 'sessão inválida ou expirada');
      }

      const tokenHash = hashRefreshToken(token);
      const nowValue = dateFromClock(now);
      const refreshed = await withTransaction(pool, async (client) => {
        const result = await client.query(
          'SELECT id, usuario_id, familia_id, expira_em, revogado_em FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE',
          [tokenHash],
        );
        const savedToken = result.rows[0];
        if (!savedToken) return null;

        if (savedToken.revogado_em !== null) {
          await client.query(
            'UPDATE refresh_tokens SET revogado_em = COALESCE(revogado_em, $1) WHERE familia_id = $2',
            [nowValue, savedToken.familia_id],
          );
          return null;
        }
        if (new Date(savedToken.expira_em).getTime() <= nowValue.getTime()) {
          await client.query(
            'UPDATE refresh_tokens SET revogado_em = $1 WHERE id = $2',
            [nowValue, savedToken.id],
          );
          return null;
        }

        const userResult = await client.query(
          'SELECT id, papel FROM usuarios WHERE id = $1',
          [savedToken.usuario_id],
        );
        const usuario = userResult.rows[0];
        if (!usuario) return null;

        await client.query(
          'UPDATE refresh_tokens SET revogado_em = $1 WHERE id = $2',
          [nowValue, savedToken.id],
        );
        const newRefreshToken = await issueRefreshToken(
          client,
          usuario.id,
          savedToken.familia_id,
          nowValue,
        );
        return { usuario, newRefreshToken };
      });

      if (!refreshed) {
        clearRefreshCookie(res);
        return errorResponse(res, 401, 'sessão inválida ou expirada');
      }
      res.cookie(REFRESH_COOKIE, refreshed.newRefreshToken, cookieOptions());
      return res.json({
        accessToken: issueAccessToken(refreshed.usuario, jwtSecret),
        papel: refreshed.usuario.papel,
      });
    } catch (error) {
      return next(error);
    }
  });

  app.post('/auth/logout', async (req, res, next) => {
    try {
      const token = req.cookies?.[REFRESH_COOKIE];
      if (token) {
        await pool.query(
          'UPDATE refresh_tokens SET revogado_em = COALESCE(revogado_em, $1) WHERE token_hash = $2',
          [dateFromClock(now), hashRefreshToken(token)],
        );
      }
      clearRefreshCookie(res);
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  app.get('/pedidos', requireAccessToken, async (req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT id, resumo, itens_json AS itens, status, criado_em FROM pedidos WHERE usuario_id = $1 ORDER BY criado_em DESC, id DESC',
        [req.usuario.id],
      );
      return res.json(result.rows.map(publicOrder));
    } catch (error) {
      return next(error);
    }
  });

  app.post('/pedidos', requireAccessToken, requireStudent, async (req, res, next) => {
    try {
      const items = req.body?.itens;
      if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
        return errorResponse(res, 400, 'pedido invalido');
      }
      const normalized = items.map((item) => ({
        nome: typeof item?.nome === 'string' ? item.nome.trim().slice(0, 100) : '',
        quantidade: Number(item?.quantidade),
      }));
      if (normalized.some((item) => !item.nome || !Number.isInteger(item.quantidade)
          || item.quantidade < 1 || item.quantidade > 50)) {
        return errorResponse(res, 400, 'pedido invalido');
      }
      const resumo = normalized
        .map((item) => item.quantidade + 'x ' + item.nome)
        .join(', ')
        .slice(0, 1000);
      const id = 'AC-' + randomBytes(3).toString('hex').toUpperCase();
      const result = await pool.query(
        'INSERT INTO pedidos (id, usuario_id, resumo, itens_json) VALUES ($1, $2, $3, $4::jsonb) RETURNING id, resumo, itens_json AS itens, status, criado_em',
        [id, req.usuario.id, resumo, JSON.stringify(normalized)],
      );
      return res.status(201).json(publicOrder(result.rows[0]));
    } catch (error) {
      return next(error);
    }
  });

  app.get('/cardapios', requireAccessToken, async (_req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT id, dia, titulo, descricao, preco_creditos, criado_em FROM cardapios WHERE ativo = 1 ORDER BY dia, id DESC',
      );
      return res.json(result.rows.map((menu) => ({
        ...menu,
        dia: calendarDate(menu.dia),
        criado_em: isoTimestamp(menu.criado_em),
      })));
    } catch (error) {
      return next(error);
    }
  });

  app.post('/admin/cardapios', requireAccessToken, requireAdmin, async (req, res, next) => {
    try {
      const { dia, titulo, descricao = '', preco_creditos: preco } = req.body ?? {};
      const price = Number(preco);
      if (!validCalendarDate(dia) || typeof titulo !== 'string' || !titulo.trim()
          || titulo.length > 100 || typeof descricao !== 'string' || descricao.length > 500
          || !Number.isInteger(price) || price < 1 || price > 100000) {
        return errorResponse(res, 400, 'dados invalidos');
      }
      const normalized = {
        dia,
        titulo: titulo.trim(),
        descricao: descricao.trim(),
        preco_creditos: price,
      };
      const result = await pool.query(
        'INSERT INTO cardapios (dia, titulo, descricao, preco_creditos) VALUES ($1, $2, $3, $4) RETURNING id, dia, titulo, descricao, preco_creditos, criado_em',
        [normalized.dia, normalized.titulo, normalized.descricao, normalized.preco_creditos],
      );
      const menu = result.rows[0];
      return res.status(201).json({
        ...menu,
        dia: calendarDate(menu.dia),
        criado_em: isoTimestamp(menu.criado_em),
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/admin/pedidos', requireAccessToken, requireAdmin, async (_req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT p.id, p.resumo, p.itens_json AS itens, p.status, p.criado_em, u.email FROM pedidos p JOIN usuarios u ON u.id = p.usuario_id ORDER BY p.criado_em DESC, p.id DESC',
      );
      return res.json(result.rows.map((order) => ({
        ...publicOrder(order),
        email: order.email,
      })));
    } catch (error) {
      return next(error);
    }
  });

  app.post('/admin/pedidos/:id/status', requireAccessToken, requireAdmin, async (req, res, next) => {
    try {
      if (req.body?.status !== 'Pronto para retirada') {
        return errorResponse(res, 400, 'status invalido');
      }
      const result = await pool.query(
        'UPDATE pedidos SET status = $1 WHERE id = $2 RETURNING id',
        [req.body.status, req.params.id],
      );
      if (result.rowCount === 0) return errorResponse(res, 404, 'nao encontrado');
      return res.json({ id: req.params.id, status: req.body.status });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/pedidos/:id', requireAccessToken, async (req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT id, usuario_id, resumo, criado_em FROM pedidos WHERE id = $1',
        [req.params.id],
      );
      const pedido = result.rows[0];
      if (!pedido) return errorResponse(res, 404, 'não encontrado');
      if (Number(pedido.usuario_id) !== Number(req.usuario.id)) {
        return errorResponse(res, 403, 'sem permissão');
      }
      return res.json({
        id: pedido.id,
        resumo: pedido.resumo,
        criado_em: isoTimestamp(pedido.criado_em),
      });
    } catch (error) {
      return next(error);
    }
  });

  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && 'body' in error) {
      return errorResponse(res, 400, 'dados inválidos');
    }
    if (logger?.error) logger.error('Falha interna na API.');
    const code = typeof error?.code === 'string' ? error.code : '';
    if (code.startsWith('08') || [
      'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH',
      'ENOTFOUND', 'EAI_AGAIN', '28P01',
    ].includes(code)) {
      return errorResponse(res, 503, 'serviço temporariamente indisponível');
    }
    return errorResponse(res, 500, 'erro interno');
  });

  return app;
}
