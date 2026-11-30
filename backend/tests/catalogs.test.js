import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, loginUser, registerUser } from './helpers.js';

describe('cardápios e administração', () => {
  let context;
  let student;
  let admin;
  let studentToken;
  let adminToken;

  beforeEach(async () => {
    context = await createTestContext();
    student = await registerUser(context, 'aluno@udesc.br');
    admin = await registerUser(context, 'cantina@udesc.br');
    await context.pool.query('UPDATE usuarios SET papel = $1 WHERE id = $2', ['admin', admin.id]);
    studentToken = (await (await loginUser(context, 'aluno@udesc.br')).json()).accessToken;
    adminToken = (await (await loginUser(context, 'cantina@udesc.br')).json()).accessToken;
  });

  afterEach(async () => {
    if (context) await context.close();
  });

  it('requires a valid access token to list menus', async () => {
    const absent = await context.request('/cardapios');
    const invalid = await context.request('/cardapios', {
      headers: { authorization: 'Bearer invalid-token' },
    });
    expect(absent.status).toBe(401);
    expect(invalid.status).toBe(401);
  });

  it('lists only active menus to authenticated students', async () => {
    await context.pool.query(
      'INSERT INTO cardapios (dia, titulo, preco_creditos, ativo) VALUES ($1, $2, $3, $4), ($1, $5, $3, $6)',
      ['2027-01-15', 'Prato de demonstração', 50, 1, 'Menu arquivado', 0],
    );
    const response = await context.request('/cardapios', {
      headers: { authorization: 'Bearer ' + studentToken },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      expect.objectContaining({ titulo: 'Prato de demonstração', preco_creditos: 50 }),
    ]);
  });

  it('requires the admin role to publish menus and list all orders', async () => {
    const publish = await context.request('/admin/cardapios', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + studentToken },
      body: { dia: '2027-01-15', titulo: 'Prato', preco_creditos: 50 },
    });
    const listOrders = await context.request('/admin/pedidos', {
      headers: { authorization: 'Bearer ' + studentToken },
    });
    expect(publish.status).toBe(403);
    expect(listOrders.status).toBe(403);
  });

  it('publishes valid menus and rejects malformed menu data', async () => {
    const valid = await context.request('/admin/cardapios', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + adminToken },
      body: {
        dia: '2027-01-15',
        titulo: 'Prato executivo',
        descricao: 'Arroz, feijão e legumes',
        preco_creditos: 75,
      },
    });
    const invalid = await context.request('/admin/cardapios', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + adminToken },
      body: { dia: 'data', titulo: '', preco_creditos: -1 },
    });
    expect(valid.status).toBe(201);
    expect(await valid.json()).toMatchObject({
      dia: '2027-01-15',
      titulo: 'Prato executivo',
      preco_creditos: 75,
    });
    expect(invalid.status).toBe(400);
  });

  it('creates student orders and lets admin mark an existing order ready', async () => {
    const created = await context.request('/pedidos', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + studentToken },
      body: { itens: [{ nome: 'X-Burguer', quantidade: 1 }] },
    });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.itens).toEqual([{ nome: 'X-Burguer', quantidade: 1 }]);

    const list = await context.request('/admin/pedidos', {
      headers: { authorization: 'Bearer ' + adminToken },
    });
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([
      expect.objectContaining({
        id: createdBody.id,
        email: 'aluno@udesc.br',
        itens: [{ nome: 'X-Burguer', quantidade: 1 }],
      }),
    ]);

    const ready = await context.request('/admin/pedidos/' + createdBody.id + '/status', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + adminToken },
      body: { status: 'Pronto para retirada' },
    });
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({
      id: createdBody.id,
      status: 'Pronto para retirada',
    });
  });
});
