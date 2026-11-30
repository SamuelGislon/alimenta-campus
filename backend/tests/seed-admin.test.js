import bcrypt from 'bcrypt';
import { afterEach, describe, expect, it } from 'vitest';
import { seedAdmin } from '../src/seed-admin.js';
import { createTestContext } from './helpers.js';

describe('seed explícito do administrador', () => {
  let context;

  afterEach(async () => {
    await context?.close();
    context = undefined;
  });

  it('normaliza o e-mail, aplica bcrypt custo 12 e retorna somente dados públicos', async () => {
    context = await createTestContext();
    const result = await seedAdmin(context.pool, {
      email: '  Admin.Demo@Alimenta-Campus.invalid ',
      password: 'Senha-admin-demo-123',
    });
    const row = await context.pool.query('SELECT email_normalizado, senha_hash, papel FROM usuarios WHERE id = $1', [result.id]);

    expect(result).toEqual({ id: expect.any(Number), email: 'admin.demo@alimenta-campus.invalid', papel: 'admin' });
    expect(row.rows[0].email_normalizado).toBe(result.email);
    expect(row.rows[0].papel).toBe('admin');
    expect(row.rows[0].senha_hash).toMatch(/^\$2b\$12\$/u);
    expect(await bcrypt.compare('Senha-admin-demo-123', row.rows[0].senha_hash)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('Senha-admin-demo-123');
    expect(JSON.stringify(result)).not.toContain(row.rows[0].senha_hash);
  });

  it('é idempotente e atualiza as credenciais sem duplicar a conta', async () => {
    context = await createTestContext();
    await seedAdmin(context.pool, { email: 'admin@alimenta-campus.invalid', password: 'Senha-admin-inicial' });
    const updated = await seedAdmin(context.pool, { email: ' ADMIN@Alimenta-Campus.invalid ', password: 'Senha-admin-nova' });
    const rows = await context.pool.query("SELECT id, senha_hash FROM usuarios WHERE papel = 'admin'");

    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].id).toBe(updated.id);
    expect(await bcrypt.compare('Senha-admin-nova', rows.rows[0].senha_hash)).toBe(true);
  });

  it('rejeita campos ausentes, e-mail inválido e senha fora do limite', async () => {
    context = await createTestContext();
    await expect(seedAdmin(context.pool, { email: '', password: 'senha-valida' })).rejects.toThrow();
    await expect(seedAdmin(context.pool, { email: 'admin@invalido', password: 'senha-valida' })).rejects.toThrow();
    await expect(seedAdmin(context.pool, { email: 'admin@alimenta-campus.invalid', password: 'curta' })).rejects.toThrow();
    await expect(seedAdmin(context.pool, { email: 'admin@alimenta-campus.invalid', password: 'a'.repeat(73) })).rejects.toThrow();
  });
});
