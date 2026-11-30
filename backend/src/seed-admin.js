import 'dotenv/config';
import bcrypt from 'bcrypt';
import { pathToFileURL } from 'node:url';
import { createDatabase } from './database.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function validateCredentials(email, password) {
  if (typeof email !== 'string' || typeof password !== 'string') return null;
  const normalizedEmail = email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalizedEmail)) return null;
  if ([...password].length < 8 || Buffer.byteLength(password, 'utf8') > 72) return null;
  return normalizedEmail;
}

export async function seedAdmin(pool, { email, password, bcryptRounds = 12 } = {}) {
  const normalizedEmail = validateCredentials(email, password);
  if (!normalizedEmail) throw new Error('Credenciais de administrador inválidas.');
  if (!Number.isInteger(bcryptRounds) || bcryptRounds < 10) {
    throw new Error('O custo bcrypt deve ser 10 ou superior.');
  }

  const passwordHash = await bcrypt.hash(password, bcryptRounds);
  const result = await pool.query(`
    INSERT INTO usuarios (email, email_normalizado, senha_hash, papel)
    VALUES ($1, $1, $2, 'admin')
    ON CONFLICT (email_normalizado) DO UPDATE SET
      email = EXCLUDED.email,
      senha_hash = EXCLUDED.senha_hash,
      papel = 'admin'
    RETURNING id, email_normalizado, papel
  `, [normalizedEmail, passwordHash]);
  const admin = result.rows[0];
  return { id: admin.id, email: admin.email_normalizado, papel: admin.papel };
}

async function runCli(env = process.env) {
  if (!env.MIGRATION_DATABASE_URL) throw new Error('MIGRATION_DATABASE_URL é obrigatória.');
  const pool = createDatabase(env.MIGRATION_DATABASE_URL);
  try {
    await seedAdmin(pool, { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runCli();
    console.log('Administrador configurado.');
  } catch {
    console.error('Falha ao configurar administrador.');
    process.exitCode = 1;
  }
}
