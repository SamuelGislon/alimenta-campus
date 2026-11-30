import 'dotenv/config';
import bcrypt from 'bcrypt';
import { pathToFileURL } from 'node:url';
import { withTransaction } from './database.js';
import { seedAdmin } from './seed-admin.js';
import { createDatabase } from './database.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const DEMO_ADVISORY_LOCK = [0x414c494d, 0x44454d4f];

function normalizedDemoCredentials(email, password) {
  if (typeof email !== 'string' || typeof password !== 'string') return null;
  const normalizedEmail = email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalizedEmail) || !normalizedEmail.endsWith('.invalid')) return null;
  if ([...password].length < 8 || Buffer.byteLength(password, 'utf8') > 72) return null;
  return normalizedEmail;
}

export async function seedDemoStudent(pool, { email, password, bcryptRounds = 12 } = {}) {
  const normalizedEmail = normalizedDemoCredentials(email, password);
  if (!normalizedEmail) throw new Error('Credenciais fictícias do estudante inválidas.');
  if (!Number.isInteger(bcryptRounds) || bcryptRounds < 10) {
    throw new Error('O custo bcrypt deve ser 10 ou superior.');
  }
  const passwordHash = await bcrypt.hash(password, bcryptRounds);
  const result = await pool.query(`
    INSERT INTO usuarios (email, email_normalizado, senha_hash, papel)
    VALUES ($1, $1, $2, 'aluno')
    ON CONFLICT (email_normalizado) DO UPDATE SET
      email = EXCLUDED.email,
      senha_hash = EXCLUDED.senha_hash
    WHERE usuarios.papel = 'aluno'
    RETURNING id, email_normalizado, papel
  `, [normalizedEmail, passwordHash]);
  if (!result.rows[0]) throw new Error('O e-mail fictício já pertence a outra função.');
  const student = result.rows[0];
  return { id: student.id, email: student.email_normalizado, papel: student.papel };
}

function parseBaseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new Error('A data-base deve usar o formato YYYY-MM-DD.');
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('A data-base deve ser uma data válida.');
  }
  return date;
}

function addDays(date, days) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export async function seedDemoData(pool, { studentId, baseDate } = {}) {
  if (!Number.isSafeInteger(Number(studentId)) || Number(studentId) <= 0) {
    throw new Error('O ID do estudante fictício é inválido.');
  }
  const date = parseBaseDate(baseDate);
  const studentIdNumber = Number(studentId);
  const menus = [
    {
      dia: date.toISOString().slice(0, 10),
      titulo: '[DEMONSTRAÇÃO] Prato universitário',
      descricao: '[DEMONSTRAÇÃO] Registro fictício do Alimenta Campus.',
      preco: 25,
    },
    {
      dia: addDays(date, 1),
      titulo: '[DEMONSTRAÇÃO] Combo vegetariano',
      descricao: '[DEMONSTRAÇÃO] Registro fictício do Alimenta Campus.',
      preco: 20,
    },
  ];
  const orders = [
    {
      id: 'AC-DE0001',
      resumo: '[DEMONSTRAÇÃO] 1x Prato universitário',
      items: [{ nome: '[DEMONSTRAÇÃO] Prato universitário', quantidade: 1 }],
      status: 'Recebido',
      criadoEm: new Date(date.getTime() + 11 * 60 * 60 * 1000),
    },
    {
      id: 'AC-DE0002',
      resumo: '[DEMONSTRAÇÃO] 1x Combo vegetariano',
      items: [{ nome: '[DEMONSTRAÇÃO] Combo vegetariano', quantidade: 1 }],
      status: 'Em preparação',
      criadoEm: new Date(date.getTime() + 11 * 60 * 60 * 1000 + 15 * 60 * 1000),
    },
  ];

  await withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', DEMO_ADVISORY_LOCK);
    const student = await client.query("SELECT id FROM usuarios WHERE id = $1 AND papel = 'aluno'", [studentIdNumber]);
    if (!student.rows[0]) throw new Error('O estudante fictício não foi encontrado.');

    for (const menu of menus) {
      const existing = await client.query(
        'SELECT id FROM cardapios WHERE dia = $1::date AND titulo = $2 LIMIT 1',
        [menu.dia, menu.titulo],
      );
      if (!existing.rows[0]) {
        await client.query(
          'INSERT INTO cardapios (dia, titulo, descricao, preco_creditos) VALUES ($1::date, $2, $3, $4)',
          [menu.dia, menu.titulo, menu.descricao, menu.preco],
        );
      }
    }

    for (const order of orders) {
      const existing = await client.query('SELECT usuario_id FROM pedidos WHERE id = $1', [order.id]);
      if (existing.rows[0] && existing.rows[0].usuario_id !== studentIdNumber) {
        throw new Error('Um identificador reservado de demonstração já está em uso.');
      }
      if (!existing.rows[0]) {
        await client.query(`
          INSERT INTO pedidos (id, usuario_id, resumo, itens_json, status, criado_em)
          VALUES ($1, $2, $3, $4::jsonb, $5, $6)
        `, [order.id, studentIdNumber, order.resumo, JSON.stringify(order.items), order.status, order.criadoEm]);
      }
    }
  });
}

async function runCli(env = process.env) {
  if (!env.MIGRATION_DATABASE_URL) throw new Error('MIGRATION_DATABASE_URL é obrigatória.');
  const pool = createDatabase(env.MIGRATION_DATABASE_URL);
  try {
    await seedAdmin(pool, { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD });
    const student = await seedDemoStudent(pool, {
      email: env.DEMO_STUDENT_EMAIL,
      password: env.DEMO_STUDENT_PASSWORD,
    });
    await seedDemoData(pool, {
      studentId: student.id,
      baseDate: new Date().toISOString().slice(0, 10),
    });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runCli();
    console.log('Dados fictícios de demonstração configurados.');
  } catch {
    console.error('Falha ao configurar os dados fictícios de demonstração.');
    process.exitCode = 1;
  }
}
