import Database from 'better-sqlite3';

export function createDatabase(filename) {
  const db = new Database(filename);
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      email_normalizado TEXT NOT NULL UNIQUE,
      senha_hash TEXT NOT NULL,
      papel TEXT NOT NULL DEFAULT 'aluno' CHECK (papel IN ('aluno', 'admin')),
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      familia_id TEXT NOT NULL,
      expira_em INTEGER NOT NULL,
      revogado_em INTEGER,
      criado_em INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_familia ON refresh_tokens(familia_id);

    CREATE TABLE IF NOT EXISTS pedidos (
      id TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      resumo TEXT NOT NULL DEFAULT '',
      itens_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'Recebido',
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_pedidos_usuario ON pedidos(usuario_id);

    CREATE TABLE IF NOT EXISTS cardapios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dia TEXT NOT NULL,
      titulo TEXT NOT NULL,
      descricao TEXT NOT NULL DEFAULT '',
      preco_creditos INTEGER NOT NULL CHECK (preco_creditos > 0),
      ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const userColumns = new Set(db.pragma('table_info(usuarios)').map((column) => column.name));
  if (!userColumns.has('papel')) db.exec("ALTER TABLE usuarios ADD COLUMN papel TEXT NOT NULL DEFAULT 'aluno'");
  const orderColumns = new Set(db.pragma('table_info(pedidos)').map((column) => column.name));
  if (!orderColumns.has('itens_json')) db.exec("ALTER TABLE pedidos ADD COLUMN itens_json TEXT NOT NULL DEFAULT '[]'");
  if (!orderColumns.has('status')) db.exec("ALTER TABLE pedidos ADD COLUMN status TEXT NOT NULL DEFAULT 'Recebido'");
  return db;
}
