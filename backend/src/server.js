import 'dotenv/config';
import bcrypt from 'bcrypt';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createDatabase } from './database.js';

const backendDirectory = path.dirname(fileURLToPath(import.meta.url));
const databasePath = path.resolve(process.env.DATABASE_PATH ?? path.join(backendDirectory, '../data/alimenta-campus.sqlite'));
mkdirSync(path.dirname(databasePath), { recursive: true });

const db = createDatabase(databasePath);
const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail || adminPassword) {
  if (!adminEmail || !adminPassword || Buffer.byteLength(adminPassword, 'utf8') < 8 || Buffer.byteLength(adminPassword, 'utf8') > 72) {
    throw new Error('Configure ADMIN_EMAIL e ADMIN_PASSWORD (8 a 72 bytes) no backend/.env.');
  }
  const passwordHash = await bcrypt.hash(adminPassword, 12);
  db.prepare(`
    INSERT INTO usuarios (email, email_normalizado, senha_hash, papel)
    VALUES (?, ?, ?, 'admin')
    ON CONFLICT(email_normalizado) DO UPDATE SET senha_hash = excluded.senha_hash, papel = 'admin'
  `).run(adminEmail, adminEmail, passwordHash);
}
const app = createApp({
  db,
  jwtSecret: process.env.JWT_SECRET,
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
});
const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, () => {
  console.log(`API do Alimenta Campus disponível na porta ${port}.`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
