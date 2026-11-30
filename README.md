# Alimenta Campus

O Alimenta Campus é uma plataforma para aproximar estudantes da cantina da UDESC Alto Vale. A proposta é consultar cardápios, fazer pedidos e acompanhar a preparação, enquanto a cantina publica opções e atualiza os pedidos.

O repositório mantém as telas originais em `prototipos/` e evolui a aplicação real em `frontend/` e `backend/`. O MVP atual inclui login seguro, sessões renováveis, painel administrativo, cardápios e pedidos ligados a usuários.

## Arquitetura

- **Frontend:** React + Vite, publicado como SPA na Vercel.
- **API:** Express 5 em uma Vercel Function, no mesmo domínio do frontend.
- **Banco:** PostgreSQL no Supabase; o runtime usa pooler em modo transação.
- **Desenvolvimento local:** PostgreSQL 17 pelo Docker Compose. Docker não participa do deploy.
- **Demonstração:** contas e registros claramente fictícios usam endereços `.invalid`; nenhum dado real de estudante é necessário.

## Requisitos locais

- Node.js 22.12 ou superior e npm.
- Docker Desktop com Compose.

## Rodar localmente

Na raiz do projeto:

```powershell
npm install
Copy-Item backend/.env.example backend/.env
```

Edite `backend/.env` e gere valores aleatórios para `JWT_SECRET` e `RATE_LIMIT_SECRET` (ambos com pelo menos 32 bytes):

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

Inicie o PostgreSQL local e aplique o esquema:

```powershell
npm run db:up
npm run migrate --workspace @alimenta-campus/backend
```

Em terminais separados, inicie API e interface:

```powershell
npm run dev:backend
npm run dev:frontend
```

Abra <http://localhost:5173>. A API local fica em <http://localhost:3000>. O Docker mapeia o PostgreSQL para a porta `5433` porque o desenvolvimento também pode ter um PostgreSQL local usando a porta padrão `5432`.

Para encerrar o banco:

```powershell
npm run db:down
```

## Contas e dados de demonstração

Cadastro de aluno é feito pela API. Em `backend/.env`, configure **somente para a demonstração local** `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `DEMO_STUDENT_EMAIL` e `DEMO_STUDENT_PASSWORD`. Use e-mails terminados em `.invalid` para as contas fictícias. Não adicione senhas ao Git.

Com o banco já migrado, crie ou atualize as contas, cardápios e pedidos fictícios:

```powershell
npm run seed:demo --workspace @alimenta-campus/backend
```

O comando pode ser executado novamente sem duplicar menus ou pedidos. Para criar apenas o administrador, use `npm run seed:admin --workspace @alimenta-campus/backend`. O servidor nunca cria contas ou aplica migrações automaticamente.

Também é possível cadastrar um usuário comum via Postman ou PowerShell:

```powershell
$body = @{ email = 'aluno@udesc.br'; senha = 'UmaSenhaComMaisDe8Caracteres' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/usuarios' -ContentType 'application/json' -Body $body
```

## Rotas principais

| Método | Rota | Acesso |
| --- | --- | --- |
| `POST` | `/usuarios` | Cadastro |
| `POST` | `/login` | Login; devolve access token e cookie de refresh |
| `POST` | `/auth/refresh` | Renova e rotaciona a sessão |
| `POST` | `/auth/logout` | Revoga a sessão |
| `GET`, `POST` | `/pedidos` | Pedidos do aluno autenticado |
| `GET` | `/pedidos/:id` | Consulta com verificação de posse |
| `GET` | `/cardapios` | Usuário autenticado |
| `POST` | `/admin/cardapios` | Administrador |
| `GET` | `/admin/pedidos` | Administrador |
| `POST` | `/admin/pedidos/:id/status` | Administrador |

A tela visual de pedidos fica em `/meus-pedidos`, para que `GET /pedidos` permaneça a rota da API.

## Sessão e segurança

- Senhas são armazenadas com bcrypt custo 12; e-mails são normalizados e únicos.
- O access JWT HS256 expira em 15 minutos e fica somente em memória no frontend.
- O refresh token dura 14 dias, fica no banco somente como hash SHA-256 e é enviado em cookie `HttpOnly`, `Secure`, `SameSite=Strict`.
- A SPA renova a sessão ao abrir uma página protegida e repete uma única vez a chamada após um `401`.
- O limitador compartilhado no PostgreSQL aplica cinco tentativas por conta ou IP a cada 15 minutos; as identidades são persistidas apenas como HMAC.
- Nunca registre senha, token, cookie ou URL de banco. Em produção, use HTTPS e mantenha segredos somente nas variáveis de ambiente da Vercel ou em um ambiente temporário protegido.

## Deploy Vercel + Supabase

1. Crie/configure o PostgreSQL do Supabase e mantenha o schema de aplicação fora do PostgREST. Não exponha tabelas sem uma política RLS revisada.
2. Configure a Vercel para importar `SamuelGislon/alimenta-campus` na raiz do repositório. O build é `npm run build` e a saída é `frontend/dist`.
3. Adicione **somente em Production** as variáveis `DATABASE_URL` (pooler Supabase, modo transação, usuário runtime restrito), `JWT_SECRET`, `RATE_LIMIT_SECRET`, `NODE_ENV=production`, `FRONTEND_ORIGIN` (origem exata do site) e `TRUST_PROXY_HOPS` conforme o proxy configurado. Não coloque credenciais de migração ou seed no runtime da função; Preview permanece sem banco de produção.
4. Aplique migrações explicitamente com uma conexão direta ou session-mode protegida em `MIGRATION_DATABASE_URL`. Depois execute `seed:demo` com a mesma conexão de administração e credenciais fictícias guardadas fora do Git. O runtime da função deve usar um papel PostgreSQL dedicado com permissões DML somente.
5. A SPA usa rotas relativas em produção; `VITE_API_URL` deve ficar sem valor na Vercel. Preview pode exibir o frontend, mas as chamadas da API ficam indisponíveis sem banco isolado.

O projeto Supabase é `iuipcklbotmpueskbrou`. A aplicação não usa Supabase Auth; a autenticação própria é mantida no Express.

## Postman e comandos

Importe a collection e o ambiente de `postman/`. O guia em [postman/README.md](postman/README.md) explica as chamadas locais e o ambiente de produção, que contém somente placeholders.

```powershell
npm test
npm run build
```

`npm test` roda os testes existentes do backend e frontend e verifica os links locais dos protótipos. A página inicial e algumas telas antigas ainda contêm valores visuais demonstrativos; créditos/recarga e o fluxo completo de compra estão fora deste incremento.
