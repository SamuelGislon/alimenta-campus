# AGENTS.md — Alimenta Campus

Context document primário para o Codex e para desenvolvedores novos.
Gerado a partir do código-fonte, testes, coleção Postman e histórico de commits.

---

## 1. Visão geral do produto

Plataforma de alimentação universitária para o campus UDESC Alto Vale.
Alunos consultam o cardápio, fazem pedidos e acompanham o status.
A cantina (papel `admin`) publica cardápios e atualiza o status dos pedidos.

**Estado atual (branch de deploy):** backend migrado para PostgreSQL, limitador compartilhado, seeds explícitos e adaptador Vercel em preparação. A SPA usa `/meus-pedidos`; `GET /pedidos` permanece rota da API. Créditos/recarga continuam somente visuais.

---

## 2. Estrutura de diretórios

```
alimenta-campus/
├── backend/                  # API Node.js/Express
│   ├── src/
│   │   ├── server.js         # Ponto de entrada local; não migra nem faz seed no boot
│   │   ├── app.js            # Fábrica createApp(): todas as rotas e middlewares
│   │   ├── database.js       # Pool pg e transações
│   │   ├── migrate.js        # Runner explícito de migrações versionadas
│   │   ├── login-limiter.js  # Limite persistido com HMAC de conta/IP
│   │   ├── seed-admin.js     # Seed explícito do admin
│   │   └── seed-demo.js      # Seeds fictícios, e-mails .invalid
│   ├── db/migrations/        # SQL versionado para PostgreSQL
│   ├── tests/
│   │   ├── helpers.js        # createTestContext(), registerUser(), loginUser()
│   │   ├── users.test.js     # Testes de cadastro
│   │   ├── orders.test.js    # Testes de pedidos e autorização
│   │   └── session.test.js   # Testes de login, refresh, logout e rate limiting
│   ├── .env.example
│   └── package.json
│
├── frontend/                 # SPA React 19 com Vite
│   ├── src/
│   │   ├── main.jsx          # Ponto de entrada React
│   │   ├── App.jsx           # Roteamento manual + todos os componentes de página
│   │   ├── api.js            # Cliente HTTP: login, logout, apiRequest com auto-refresh
│   │   ├── styles.css        # Estilos globais
│   │   ├── home.css          # Sidebar e navegação
│   │   ├── prototype.css     # Variáveis CSS e estilos base
│   │   ├── prototype-app.css # Componentes do painel admin e cards de pedido
│   │   └── recharge.css      # Tela de recarga (protótipo visual, sem backend)
│   ├── tests/
│   │   ├── setup.js          # Configuração jsdom para Vitest
│   │   ├── api.test.js       # Testes do cliente HTTP
│   │   └── app.test.jsx      # Testes de componente com Testing Library
│   ├── public/prototipos-img/ # Assets estáticos (ícones, imagens)
│   ├── .env.example
│   ├── vite.config.js
│   └── package.json
│
├── prototipos/               # Telas HTML/CSS/JS estáticas originais (não conectadas ao backend)
├── postman/                  # Coleção e ambiente Postman para testar a API manualmente
├── scripts/
│   └── check-prototype-links.test.mjs  # Verifica integridade de caminhos de assets dos protótipos
├── api/express.js            # Adaptador para Vercel Functions
├── vercel.json               # Rotas por método, build SPA e fallback
├── compose.yaml              # PostgreSQL local/teste; não usado no deploy
├── package.json              # Raiz: npm workspaces (backend + frontend), scripts globais
└── AGENTS.md                 # Este arquivo
```

---

## 3. Stack com versões exatas

| Camada | Tecnologia | Versão |
|---|---|---|
| Runtime | Node.js | ≥ 22.12 |
| Gerenciador | npm workspaces | (nativo) |
| **Backend** | | |
| Framework HTTP | Express | ^5.1.0 |
| Banco de dados | pg | ^8.23.1 |
| Autenticação | jsonwebtoken | ^9.0.2 |
| Hash de senha | bcrypt | ^6.0.0 |
| Cookie | cookie-parser | ^1.4.7 |
| CORS | cors | ^2.8.5 |
| Env | dotenv | ^16.4.7 |
| **Frontend** | | |
| UI | React | ^19.1.0 |
| Build | Vite | ^8.3.7 |
| Plugin React | @vitejs/plugin-react | ^5.0.0 |
| **Testes (ambos)** | Vitest | ^4.0.0 |
| Testes (frontend) | @testing-library/react | ^16.3.0 |

---

## 4. Variáveis de ambiente

### `backend/.env`

| Variável | Obrigatória | Uso |
|---|---|---|
| `DATABASE_URL` | sim | PostgreSQL da API local; Supabase pooler em produção. |
| `DATABASE_URL_TEST` | testes | Deve apontar para `alimenta_campus_test`; testes recusam outro banco. |
| `MIGRATION_DATABASE_URL` | comandos de manutenção | Conexão de owner/direct/session para migrações e seeds explícitos. |
| `JWT_SECRET` | sim | Mínimo 32 bytes, segredo HS256. |
| `RATE_LIMIT_SECRET` | sim | Mínimo 32 bytes, chave HMAC para identificar conta/IP sem guardar valores brutos. |
| `FRONTEND_ORIGIN` | não | Origem CORS exata; local padrão `http://localhost:5173`. |
| `TRUST_PROXY_HOPS` | não | Inteiro de saltos confiáveis; local padrão `0`. Não configurar `true`. |
| `PORT` | não | Porta local da API; padrão `3000`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | seed | Credenciais fornecidas ao comando de seed, nunca processadas no boot. |
| `DEMO_STUDENT_EMAIL`, `DEMO_STUDENT_PASSWORD` | seed demo | Conta de aluno fictícia; e-mail precisa terminar em `.invalid`. |

### `frontend/.env`

| Variável | Uso |
|---|---|
| `VITE_API_URL` | Desenvolvimento local: `http://localhost:3000`. Em produção deixar ausente para usar same-origin. |

Não colocar segredos de banco, JWT, seed, cookie ou token em `VITE_*`, Postman exportado ou Git.

---
## 5. Setup local do zero

```powershell
npm install
Copy-Item backend/.env.example backend/.env
# Gere JWT_SECRET e RATE_LIMIT_SECRET aleatórios, cada um com pelo menos 32 bytes.
npm run db:up
npm run migrate --workspace @alimenta-campus/backend
```

Inicie `npm run dev:backend` e `npm run dev:frontend` em terminais separados. Abra `http://localhost:5173`; a API usa `http://localhost:3000`. Docker Compose roda PostgreSQL 17 e mapeia o host para `5433`; o banco de testes é `alimenta_campus_test`.

O servidor não aplica migrações nem cria admins ao iniciar. Cadastro de estudante é `POST /usuarios`. Para demo local, preencha as variáveis `ADMIN_*` e `DEMO_STUDENT_*` no `.env` ignorado e rode `npm run seed:demo --workspace @alimenta-campus/backend` depois das migrações.

---
## 6. Modelo de dados

### `usuarios`
| Coluna | Tipo | Restrições |
|---|---|---|
| `id` | INTEGER GENERATED BY DEFAULT AS IDENTITY PK | |
| `email` | TEXT NOT NULL | Preserva capitalização original |
| `email_normalizado` | TEXT NOT NULL UNIQUE | Sempre lowercase, sem espaços |
| `senha_hash` | TEXT NOT NULL | bcrypt custo 12 |
| `papel` | TEXT NOT NULL DEFAULT `'aluno'` | CHECK IN (`'aluno'`, `'admin'`) |
| `criado_em` | TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP | |

### `refresh_tokens`
| Coluna | Tipo | Descrição |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `usuario_id` | INTEGER NOT NULL | FK → `usuarios.id` ON DELETE CASCADE |
| `token_hash` | TEXT NOT NULL UNIQUE | SHA-256 do token real (o token bruto nunca é salvo) |
| `familia_id` | TEXT NOT NULL | UUID que agrupa rotações de um mesmo login |
| `expira_em` | TIMESTAMPTZ NOT NULL | |
| `revogado_em` | TIMESTAMPTZ | NULL = ativo; preenchido ao revogar |
| `criado_em` | TIMESTAMPTZ NOT NULL | |

Índice: `idx_refresh_tokens_familia` em `familia_id`.

### `login_attempts`
Persistência compartilhada do limitador: `scope_hash CHAR(64)` (HMAC-SHA-256, PK), `scope_kind` (`account` ou `ip`), contador e timestamps `TIMESTAMPTZ`. E-mail e IP brutos não são armazenados.

### `pedidos`
| Coluna | Tipo | Descrição |
|---|---|---|
| `id` | TEXT PK | Formato `AC-XXXXXX` (3 bytes hex uppercase) |
| `usuario_id` | INTEGER NOT NULL | FK → `usuarios.id` ON DELETE CASCADE |
| `resumo` | TEXT NOT NULL DEFAULT `''` | String legível, ex: `"1x X-Burguer, 2x Suco"` (max 1000 chars) |
| `itens_json` | JSONB NOT NULL DEFAULT `'[]'` | Array JSON `[{nome, quantidade}]` |
| `status` | TEXT NOT NULL DEFAULT `'Recebido'` | Valores possíveis: ver seção 7 |
| `criado_em` | TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP | |

Índice: `idx_pedidos_usuario` em `usuario_id`, `criado_em`.

### `cardapios`
| Coluna | Tipo | Descrição |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `dia` | TEXT NOT NULL | Formato `YYYY-MM-DD` |
| `titulo` | TEXT NOT NULL | Max 100 chars |
| `descricao` | TEXT NOT NULL DEFAULT `''` | Max 500 chars |
| `preco_creditos` | INTEGER NOT NULL | CHECK > 0, max 100000 |
| `ativo` | INTEGER NOT NULL DEFAULT 1 | CHECK IN (0, 1) — soft delete |
| `criado_em` | TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP | |

---

## 7. Invariantes de negócio

- **Email:** normalizado em lowercase + trim antes de qualquer comparação ou armazenamento. Duplicatas são rejeitadas com `400` (mensagem genérica, sem expor que o e-mail já existe).
- **Senha:** mínimo 8 caracteres Unicode; máximo 72 bytes UTF-8 (limite do bcrypt). Validado no cadastro e no login.
- **bcrypt:** custo mínimo 10; padrão de produção 12.
- **JWT_SECRET:** mínimo 32 bytes. `createApp()` lança erro síncrono se não atender.
- **Access token:** expira em 15 minutos (`ACCESS_TOKEN_SECONDS = 900`). Payload: `{ sub: String(usuario.id) }`, algoritmo HS256.
- **Refresh token:** expira em 14 dias. Armazenado apenas como hash SHA-256. Cookie `HttpOnly`, `Secure`, `SameSite=Strict`, `path=/auth`.
- **Rotação de refresh token:** cada uso revoga o token atual e emite um novo dentro da mesma `familia_id`. Se um token já revogado for apresentado, **toda a família** é revogada (proteção contra reuso após roubo).
- **Rate limiting de login:** no máximo 5 tentativas por e-mail OU por IP em janela de 15 minutos → `429`. Reservas são atualizadas atomicamente no PostgreSQL; só HMAC de cada identidade é persistido.
- **Status de pedido:** `'Recebido'` → `'Em preparação'` → `'Pronto para retirada'` → `'Finalizado'`. A API hoje só permite a transição para `'Pronto para retirada'` via `POST /admin/pedidos/:id/status`. As demais transições não têm rota implementada.
- **Posse de pedido:** `GET /pedidos/:id` retorna `403` se o pedido existir mas pertencer a outro usuário (não `404`, para não vazar que o ID existe). `GET /pedidos` retorna apenas os pedidos do usuário autenticado.
- **Itens do pedido:** array com 1 a 30 itens; cada item tem `nome` (string, max 100 chars) e `quantidade` (inteiro 1–50).
- **Créditos:** o sistema de saldo/recarga existe apenas nos protótipos HTML. Nenhuma tabela de saldo está no banco atual.
- **CORS:** somente a origem configurada em `FRONTEND_ORIGIN` é aceita. Métodos: GET, POST, OPTIONS.

---

## 8. Contrato da API

Todas as respostas de erro usam `{ "erro": "<mensagem>" }`. Respostas de sucesso são JSON sem envelope, exceto onde indicado.

### Autenticação

#### `POST /usuarios`
Cria conta de aluno.

**Body:**
```json
{ "email": "string", "senha": "string" }
```

**Respostas:**
| Status | Corpo | Condição |
|---|---|---|
| 201 | `{ "id": number, "email": "string" }` | Criado com sucesso |
| 400 | `{ "erro": "dados inválidos" }` | Email inválido, senha fora do limite ou email duplicado |

---

#### `POST /login`
Autentica e emite tokens.

**Body:**
```json
{ "email": "string", "senha": "string" }
```

**Respostas:**
| Status | Corpo | Condição |
|---|---|---|
| 200 | `{ "accessToken": "string", "papel": "aluno" \| "admin" }` | Sucesso. Cookie `refresh_token` definido. |
| 400 | `{ "erro": "dados inválidos" }` | Formato de email inválido |
| 401 | `{ "erro": "credenciais inválidas" }` | Email ou senha incorretos |
| 429 | `{ "erro": "muitas tentativas" }` | Rate limit atingido |

---

#### `POST /auth/refresh`
Renova o access token. Requer cookie `refresh_token`.

**Body:** nenhum.

**Respostas:**
| Status | Corpo | Condição |
|---|---|---|
| 200 | `{ "accessToken": "string", "papel": "string" }` | Token rotacionado. Novo cookie emitido. |
| 401 | `{ "erro": "sessão inválida ou expirada" }` | Cookie ausente, token expirado, revogado ou família comprometida |

---

#### `POST /auth/logout`
Revoga a sessão. Requer cookie `refresh_token` (não falha se ausente).

**Respostas:**
| Status | Condição |
|---|---|
| 204 | Sempre (idempotente) |

---

### Pedidos (aluno autenticado)

Todas as rotas abaixo requerem `Authorization: Bearer <accessToken>`.

#### `GET /pedidos`
Lista pedidos do usuário autenticado, ordenados do mais recente.

**Resposta 200:**
```json
[
  {
    "id": "AC-1A2B3C",
    "resumo": "1x X-Burguer, 2x Suco natural",
    "itens": [{ "nome": "X-Burguer", "quantidade": 1 }, { "nome": "Suco natural", "quantidade": 2 }],
    "status": "Recebido",
    "criado_em": "2025-09-18 12:30:00"
  }
]
```

---

#### `POST /pedidos`
Cria um pedido. Requer papel `'aluno'` (admin recebe `403`).

**Body:**
```json
{
  "itens": [
    { "nome": "string (max 100)", "quantidade": "integer 1–50" }
  ]
}
```
Máximo 30 itens por pedido.

**Respostas:**
| Status | Corpo | Condição |
|---|---|---|
| 201 | `{ "id": "AC-XXXXXX", "resumo": "string", "itens": [...], "status": "Recebido" }` | Criado |
| 400 | `{ "erro": "pedido invalido" }` | Array vazio, >30 itens, nome inválido ou quantidade fora do range |
| 403 | `{ "erro": "sem permissao" }` | Usuário com papel `admin` |

---

#### `GET /pedidos/:id`
Consulta um pedido específico.

**Respostas:**
| Status | Condição |
|---|---|
| 200 | Pedido encontrado e pertence ao usuário |
| 403 | Pedido existe mas pertence a outro usuário |
| 404 | Pedido não existe |

---

### Cardápios (autenticado)

#### `GET /cardapios`
Lista cardápios ativos (`ativo = 1`), ordenados por data e ID.

**Resposta 200:**
```json
[
  {
    "id": 1,
    "dia": "2025-09-20",
    "titulo": "Prato do dia",
    "descricao": "Arroz, feijão e frango grelhado",
    "preco_creditos": 50,
    "criado_em": "2025-09-18 10:00:00"
  }
]
```

---

### Admin (requer papel `'admin'`)

#### `POST /admin/cardapios`
Publica um cardápio.

**Body:**
```json
{
  "dia": "YYYY-MM-DD",
  "titulo": "string (max 100)",
  "descricao": "string (max 500, opcional)",
  "preco_creditos": "integer 1–100000"
}
```

**Respostas:**
| Status | Corpo | Condição |
|---|---|---|
| 201 | `{ "id": number, "dia": "string", "titulo": "string", "descricao": "string", "preco_creditos": number }` | Criado |
| 400 | `{ "erro": "dados invalidos" }` | Campos inválidos |
| 403 | `{ "erro": "sem permissao" }` | Usuário não é admin |

---

#### `GET /admin/pedidos`
Lista todos os pedidos de todos os alunos, com e-mail do autor.

**Resposta 200:**
```json
[
  {
    "id": "AC-1A2B3C",
    "resumo": "string",
    "itens": [...],
    "status": "Recebido",
    "criado_em": "string",
    "email": "aluno@udesc.br"
  }
]
```

---

#### `POST /admin/pedidos/:id/status`
Atualiza o status de um pedido.

**Body:**
```json
{ "status": "Pronto para retirada" }
```
Único valor aceito hoje. Qualquer outro retorna `400`.

**Respostas:**
| Status | Corpo | Condição |
|---|---|---|
| 200 | `{ "id": "string", "status": "Pronto para retirada" }` | Atualizado |
| 400 | `{ "erro": "status invalido" }` | Valor de status não permitido |
| 404 | `{ "erro": "nao encontrado" }` | ID não existe |

---

## 9. Fluxo de autenticação

```
1. POST /login
   → access token (memória do frontend, 15 min)
   → cookie refresh_token (HttpOnly, 14 dias)

2. Requisições autenticadas
   → Header: Authorization: Bearer <accessToken>

3. Access token expirado (401 em qualquer rota)
   → frontend dispara automaticamente POST /auth/refresh
   → recebe novo access token + novo cookie
   → reexecuta a requisição original

4. Refresh token expirado ou inválido
   → /auth/refresh retorna 401
   → frontend limpa o access token em memória
   → usuário precisa fazer login novamente

5. POST /auth/logout
   → revoga o refresh token no banco
   → limpa o cookie
   → frontend limpa o access token em memória
```

**Proteção contra reuso:** se um refresh token já revogado for apresentado, `app.js` revoga todos os tokens da mesma `familia_id` (detecta sessão comprometida).

**Auto-refresh no frontend (`api.js`):** `apiRequest()` intercepta `401`, tenta `refreshAccessToken()` uma vez e reexecuta. `refreshInProgress` evita múltiplos refreshes paralelos (deduplica com Promise compartilhada).

---

## 10. Roteamento do frontend

O frontend usa roteamento manual baseado em `window.location.pathname` — sem React Router. Os componentes de página e suas rotas:

| Pathname | Componente | Papel necessário |
|---|---|---|
| `/` | `Landing` | Nenhum (página pública) |
| `/login` | `LoginView` | Nenhum |
| `/home` | `Home` | Aluno |
| `/recarga` | `Recharge` | Aluno (protótipo visual, sem backend) |
| `/meus-pedidos` | `Orders` | Aluno |
| `/novo-pedido` | `NewOrder` | Aluno |
| `/cardapio` | `Menu` | Aluno |
| `/admin` | `AdminDashboard` | Admin |

O componente raiz `App` em `App.jsx` faz o switch por `window.location.pathname` e renderiza o componente correspondente.

**Shell e SideNav:** todos os componentes de página autenticada são envolvidos por `<Shell>`, que renderiza `<SideNav>` com navegação lateral. Admin tem sidebar diferente (links: Pedidos, Cardápios). Aluno tem: Início, Recarregar, Pedidos, Cardápio, Ajuda.

---

## 11. Decisões de arquitetura

| Decisão | Escolha | Motivo |
|---|---|---|
| Banco de dados | PostgreSQL via `pg`; Docker local e Supabase em produção | Mesmo dialecto no desenvolvimento, teste e produção |
| ORM | Nenhum (SQL direto) | Queries simples, controle total, sem overhead |
| Autenticação | JWT + refresh token rotativo em cookie | Access token curto em memória evita XSS; cookie HttpOnly evita acesso JS ao refresh |
| Rate limiting | PostgreSQL com identificadores HMAC | Compartilhado entre instâncias serverless sem guardar e-mail/IP brutos |
| Roteamento frontend | Manual por `window.location` | Protótipo evolutivo; sem dependência de React Router |
| Componentes | Monolito em `App.jsx` | Projeto em estágio inicial; não foi dividido em arquivos por enquanto |
| Migrações | Arquivos SQL versionados via comando explícito `migrate` | Não executa DDL no boot da API; conexão owner separada |
| Soft delete em cardápios | Coluna `ativo` | Preserva histórico sem deletar registros; a rota `GET /cardapios` filtra `ativo = 1` |

---

## 12. Dívida técnica conhecida

- **`App.jsx` monolítico:** todos os componentes de página, lógica de roteamento e estilos importados em um único arquivo. Precisa ser dividido em módulos.
- **Sem integração ID UDESC:** o login é próprio do projeto; as rotas de aluno e admin são protegidas e restauram a sessão via refresh cookie.
- **Créditos não implementados:** saldo, recarga e histórico de movimentações existem apenas nos protótipos estáticos (`prototipos/`). Os valores exibidos na interface (250 créditos, histórico de transações) são hardcoded.
- **Status de pedido incompleto:** só existe transição para `'Pronto para retirada'`. Transições para `'Em preparação'` e `'Finalizado'` não têm rota.
- **Sem tela de cadastro:** usuários são criados via Postman; demonstrações usam comandos explícitos de seed.
- **Sem paginação:** `GET /pedidos` e `GET /admin/pedidos` retornam todos os registros.
- **Cardápios sem controle de duplicatas:** é possível criar múltiplos cardápios para o mesmo dia.
- **`itens_json` como JSONB:** armazenado no PostgreSQL; ainda não há consultas por item.
- **Protótipos HTML desconectados:** `prototipos/` contém as telas originais sem autenticação real. São mantidos como referência de design mas não refletem o estado atual do backend.
- **Sem recuperação de senha:** não há fluxo de reset implementado.

---

## 13. Testes

```bash
# Rodar tudo (backend + frontend + check de protótipos)
npm test

# Só backend
npm run test --workspace backend

# Só frontend
npm run test --workspace frontend
```

Os testes do backend usam PostgreSQL Docker em `alimenta_campus_test`. `createTestContext()` cria um schema aleatório, aplica migrações e remove esse schema ao fechar o contexto. A URL de teste é recusada se apontar para outro banco.

Cobertura atual:
- Cadastro: normalização de email, custo bcrypt, validações de campo, duplicata
- Login: credenciais corretas/incorretas, rate limiting, bloqueio por e-mail e IP
- Sessão: emissão de access token, refresh rotativo, detecção de reuso, expiração, logout
- Pedidos: autenticação, listagem isolada por usuário, posse, 403 vs 404
- Frontend: mock de `fetch`, auto-refresh de token, fluxo de login/logout
- Protótipos: integridade de caminhos de assets

---

## 14. Referências internas

- `backend/src/app.js` — fonte de verdade das rotas, middlewares e regras de negócio
- `backend/db/migrations/` — fonte de verdade do schema versionado
- `backend/src/database.js` — pool PostgreSQL e transações
- `backend/src/migrate.js` — aplicação explícita de migrações
- `postman/Alimenta Campus - Local.postman_collection.json` — contratos de request/response documentados e testáveis manualmente
- `README.md` — setup e visão geral (menos detalhado que este documento)
