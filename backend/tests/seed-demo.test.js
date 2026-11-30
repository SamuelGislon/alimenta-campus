import bcrypt from 'bcrypt';
import { afterEach, describe, expect, it } from 'vitest';
import { seedDemoData, seedDemoStudent } from '../src/seed-demo.js';
import { seedAdmin } from '../src/seed-admin.js';
import { createTestContext } from './helpers.js';

describe('dados fictícios de demonstração', () => {
  let context;

  afterEach(async () => {
    await context?.close();
    context = undefined;
  });

  it('cria contas de demonstração com e-mail .invalid e hash bcrypt custo 12', async () => {
    context = await createTestContext();
    const admin = await seedAdmin(context.pool, {
      email: 'admin.demo@alimenta-campus.invalid',
      password: 'Senha-admin-demo-123',
    });
    const student = await seedDemoStudent(context.pool, {
      email: '  ALUNO.DEMO@ALIMENTA-CAMPUS.INVALID ',
      password: 'Senha-aluno-demo-123',
    });
    const rows = await context.pool.query('SELECT email_normalizado, senha_hash, papel FROM usuarios WHERE id = ANY($1::int[])', [
      [admin.id, student.id],
    ]);

    expect(student).toMatchObject({ email: 'aluno.demo@alimenta-campus.invalid', papel: 'aluno' });
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.every((row) => row.email_normalizado.endsWith('.invalid'))).toBe(true);
    expect(rows.rows.every((row) => row.senha_hash.startsWith('$2b$12$'))).toBe(true);
    expect(JSON.stringify([admin, student])).not.toContain('Senha-');
    expect(JSON.stringify([admin, student])).not.toContain('$2b$');
  });

  it('cria menus e pedidos identificáveis, determinísticos e idempotentes', async () => {
    context = await createTestContext();
    const student = await seedDemoStudent(context.pool, {
      email: 'aluno.demo@alimenta-campus.invalid',
      password: 'Senha-aluno-demo-123',
    });

    await seedDemoData(context.pool, { studentId: student.id, baseDate: '2026-11-30' });
    await seedDemoData(context.pool, { studentId: student.id, baseDate: '2026-11-30' });

    const menus = await context.pool.query("SELECT titulo, descricao FROM cardapios WHERE titulo LIKE '[DEMONSTRAÇÃO]%' ORDER BY id");
    const orders = await context.pool.query("SELECT id, usuario_id, resumo, itens_json FROM pedidos WHERE id LIKE 'AC-DE%'");
    expect(menus.rows).toHaveLength(2);
    expect(orders.rows).toHaveLength(2);
    expect(menus.rows.every((menu) => menu.descricao.includes('DEMONSTRAÇÃO'))).toBe(true);
    expect(orders.rows.every((order) => order.usuario_id === student.id)).toBe(true);
    expect(orders.rows.every((order) => order.resumo.includes('[DEMONSTRAÇÃO]'))).toBe(true);
    expect(orders.rows.every((order) => Array.isArray(order.itens_json))).toBe(true);
  });

  it('exige uma conta fictícia .invalid e data-base válida', async () => {
    context = await createTestContext();
    await expect(seedDemoStudent(context.pool, {
      email: 'aluno@example.com',
      password: 'Senha-aluno-demo-123',
    })).rejects.toThrow();
    await expect(seedDemoData(context.pool, { studentId: 1, baseDate: '30/11/2026' })).rejects.toThrow();
  });

  it('valida o hash do estudante sem retornar senha ou hash', async () => {
    context = await createTestContext();
    const result = await seedDemoStudent(context.pool, {
      email: 'aluno.demo@alimenta-campus.invalid',
      password: 'Senha-aluno-demo-123',
    });
    const hash = (await context.pool.query('SELECT senha_hash FROM usuarios WHERE id = $1', [result.id])).rows[0].senha_hash;
    expect(await bcrypt.compare('Senha-aluno-demo-123', hash)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(hash);
  });
});
