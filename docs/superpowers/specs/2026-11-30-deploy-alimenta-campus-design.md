# Design — deploy do Alimenta Campus com Vercel e Supabase

**Data:** 2026-11-30
**Status:** rascunho para aprovação
**Repositório de destino:** `SamuelGislon/alimenta-campus`

## Intenção

Publicar a aplicação existente para que estudantes possam entrar, consultar cardápios e acompanhar pedidos, enquanto a cantina usa o painel administrativo. O deploy deve preservar a autenticação própria do trabalho acadêmico e preparar o banco para uso real sem depender de arquivos locais efêmeros.

## Estado atual verificado

- A branch `master` está no commit `54c43a0`; o `AGENTS.md` ainda descreve o commit `ceff0b0`, mas os pontos principais sobre SQLite e o estado do deploy correspondem ao código atual.
- O repositório tem uma SPA React/Vite em `frontend/` e uma API Express 5 em `backend/`.
- A API usa `better-sqlite3`, migra o esquema no início do processo, cria opcionalmente o administrador no boot e inicia com `app.listen()`. O limitador de login guarda estado somente na memória do processo.
- A interface e as rotas existentes cobrem login, pedidos, cardápios e administração. Os protótipos estáticos continuam em `prototipos/`.
- O projeto Supabase `Alimenta Campus` existe, está Healthy, usa Compute Nano em `us-west-2` e não mostra migrações. O Table Editor não mostrou conteúdo recente; a base será tratada como vazia até uma confirmação por consulta de esquema.
- A integração GitHub exibida no Supabase aponta para `SamuelGislon/alimenta-campus`, enquanto o repositório de trabalho atual aponta para `CristianStedile/alimenta-campus`.
- O dashboard Supabase marcou PostgREST como desativado. Os logs PostgreSQL recentes repetem erro `3F000`: schema `pg_pgrst_no_exposed_schemas` não existe. A origem ainda não foi investigada.
- A conta Vercel aberta está no plano Hobby e não tem um projeto Alimenta Campus na lista atual.
- Docker Desktop está instalado, mas não estava em execução durante a inspeção.

## Objetivos

- Hospedar a SPA Vite e a API Express na Vercel.
- Usar PostgreSQL gerenciado pelo projeto Supabase existente em produção.
- Manter os caminhos da API requeridos pela atividade, inclusive `POST /usuarios` e `POST /login`.
- Manter `GET /pedidos` como endpoint de API protegido, sem conflito com a URL da página de pedidos.
- Preservar bcrypt, access JWT curto, refresh token rotativo em cookie seguro, pedidos por posse e autorização por papel.
- Tornar a persistência e o limite de tentativas compatíveis com instâncias serverless.
- Oferecer ambiente de desenvolvimento local reproduzível para o grupo.
- Gerir migrações do banco por arquivos SQL versionados e por comando explícito, fora do boot da função.

## Fora de escopo

- Supabase Auth; o projeto continuará com autenticação própria.
- Recuperação de senha, SSO, pagamentos ou implementação de créditos/recargas.
- Reescrever a interface ou ligar todas as telas dos protótipos.
- Importar dados SQLite antigos. O banco do Supabase começa vazio; qualquer dado local que apareça depois deve ser tratado como dado de desenvolvimento, não como migração automática.
- Hospedar o Docker Compose inteiro em produção.
- Não adicionar tela de cadastro nesta entrega. Contas e registros de demonstração serão criados por seed explícito, com e-mails `.invalid` e sem dados reais de estudantes.

## Alternativas consideradas

### 1. Vercel para SPA e API, Supabase para PostgreSQL, Docker apenas local — escolhida

É a opção recomendada para o MVP. A Vercel consegue servir a build do Vite e executar Express como função Node.js. Um único projeto Vercel e uma origem compartilhada simplificam CORS e preservam o cookie `SameSite=Strict`. O Supabase mantém o banco gerenciado. Docker Compose fornece um PostgreSQL local compatível para desenvolvimento e testes, sem obrigar o grupo a instalar PostgreSQL diretamente no host.

O custo técnico é migrar o acesso SQLite síncrono para PostgreSQL assíncrono, adaptar o ponto de entrada Express para função e substituir estado de rate limit em memória por estado compartilhado.

### 2. Vercel para SPA e função, Supabase também para desenvolvimento, sem Docker

Reduz configuração local, mas todos os testes e trabalhos diários dependem da rede e do banco compartilhado. Isso aumenta a chance de testes alterarem dados de outras pessoas e mistura ambiente de desenvolvimento com o banco usado no deploy.

### 3. API empacotada em container para produção

A Vercel documenta suporte a imagens de container, mas essa opção adiciona configuração e outra forma de empacotar/operar a API sem benefício claro para o MVP. Um Dockerfile pode ser considerado depois se o grupo mudar de provedor ou precisar controlar o processo; não será o caminho inicial.

## Arquitetura escolhida

### Vercel

- Criar um projeto Vercel conectado ao repositório `SamuelGislon/alimenta-campus`.
- Servir o resultado `frontend/dist` como SPA Vite.
- Executar a API Express em Vercel Functions Node.js. O backend não deve chamar `listen()` no ambiente Vercel; a função exportará a aplicação Express e reutilizará recursos no escopo do módulo quando o runtime permanecer aquecido.
- Manter a API no mesmo domínio e preservar os caminhos atuais, incluindo `POST /login`, `POST /usuarios`, `/auth/*`, `GET /pedidos`, `/cardapios` e `/admin/*`. A rota `/login` atende a tela via `GET` e a API via `POST`; o roteamento deve separar métodos.
- Alterar a rota visual de pedidos da SPA de `/pedidos` para `/meus-pedidos`, incluindo links e retorno após criar um pedido. Assim, `GET /pedidos` continua exclusivamente como API e retorna `401` sem token. A configuração exata de rewrites/functions será validada antes da implementação.
- Usar HTTPS da Vercel e manter o cookie de refresh `HttpOnly`, `Secure`, `SameSite=Strict` e `Path=/auth`.
- Não incluir segredos ou credenciais PostgreSQL em variáveis `VITE_*` ou no bundle do navegador.
- Nunca apontar deploys Preview para o banco de produção. O Preview com API só poderá ser habilitado quando houver banco Supabase de teste isolado; se não houver um disponível, os testes com banco serão feitos no PostgreSQL Docker local e o Preview ficará sem operações de banco até existir isolamento.

### Supabase PostgreSQL

- Usar PostgreSQL como persistência da API; Supabase será provedor do banco, não provedor de autenticação.
- Conectar a função por `pg` usando o transaction pooler do Supabase, TLS obrigatório e pool pequeno (máximo inicial de uma conexão por instância). A conexão deverá ser criada uma vez no escopo do módulo, não a cada chamada.
- Evitar recursos que dependam de estado de sessão no transaction pooler. As transações de rotação/revogação de refresh token devem ser curtas e atômicas.
- Criar migrações SQL versionadas para usuários, refresh tokens, pedidos, cardápios e tentativas de login; aplicar por comando explícito e registrar o histórico. O servidor Vercel não executa migrações automaticamente.
- Persistir tentativas de login no PostgreSQL para compartilhar o limite entre instâncias da função. Limpeza de registros expirados deve ocorrer por comando/job simples ou na operação de login, sem depender de memória de processo.
- Mover a criação/atualização do administrador para um comando explícito de seed executado com credenciais de ambiente, nunca no boot de cada função.
- Antes de usar o banco como destino de produção, investigar os erros repetidos `3F000` nos logs e confirmar o estado do esquema e da configuração PostgREST. A API planejada acessa PostgreSQL diretamente; ela não depende de PostgREST, mas os erros observados devem ser entendidos antes do deploy público.

### Docker local

- Adicionar `compose.yaml` com somente PostgreSQL local, volume nomeado, health check e banco separado para testes.
- A versão principal do PostgreSQL local deve ser compatível com a versão consultada no projeto Supabase.
- API e SPA locais continuam executadas pelos scripts npm, com a API em `localhost:3000` e Vite em `localhost:5173`.
- Usar `DATABASE_URL` local no `.env` ignorado pelo Git. O banco de teste deve usar URL/nome próprio e não pode apontar para o projeto Supabase de produção.

## Dados e segurança

- Nenhum usuário ou pedido SQLite será importado nesta etapa.
- A senha continuará armazenada com bcrypt custo 12; e-mail permanece normalizado e único.
- JWT continuará HS256 com expiração de 15 minutos. Refresh token aleatório, validade de 14 dias, hash SHA-256 no banco, rotação e revogação de família permanecem.
- A API continua retornando 401 genérico para credenciais incorretas, 401 sem sessão válida e 403 nas regras de papel/posse já existentes.
- `JWT_SECRET`, `DATABASE_URL`, e credenciais de seed ficam no `.env` local e nas variáveis de ambiente da Vercel. Nunca serão colocados no Git, frontend, Postman exportado ou conversa.
- CORS local aceita apenas a origem configurada. Em produção, preferir chamadas same-origin; se a topologia exigir origens distintas, documentar origens exatas e rever o atributo SameSite antes de implementar.
- Não registrar senha, cookie, access token, refresh token ou URL de banco completa.

## Etapas de implementação propostas

1. Confirmar versão do PostgreSQL e investigar os logs/configuração do projeto Supabase; confirmar também que nenhuma tabela de aplicação contém dados que precisem ser preservados.
2. Adicionar Docker Compose com Postgres local e banco de testes; escrever primeiro testes de migração e adaptar o backend para `pg` e SQL versionado.
3. Adaptar endpoints assíncronos, transações de sessão, rate limit persistente e seed administrativo explícito; manter as respostas e regras atuais.
4. Preparar export do Express como função Vercel e roteamento no mesmo domínio, preservando URLs da API; atualizar `frontend/.env.example`, Postman, `.env.example` e README.
5. Executar testes e build local contra PostgreSQL. Fazer Preview Vercel com API somente se houver Supabase de teste isolado; testar cadastro, login, refresh, pedidos, autorização e logout nesse ambiente.
6. Não conectar Preview ao banco de produção. Se não houver banco de teste Supabase isolado, validar localmente com Docker e não habilitar operações de banco no Preview. Reconfigurar integrações Vercel/Supabase que apontem para o repositório correto exige confirmação no momento da alteração, pois altera acesso entre serviços.

## Critérios de aceite

- Migrações aplicam em banco limpo e repetem com segurança; testes não usam o banco de produção.
- Cadastro e login preservam o contrato e regras de senha, bcrypt, JWT e cookie.
- Refresh simultâneo/reuso e logout permanecem seguros sob PostgreSQL.
- Limite de login é compartilhado entre instâncias e retorna 429 conforme a regra atual.
- Pedidos sem token retornam 401; consulta de pedido de outra pessoa retorna 403; pedido ausente retorna 404.
- Frontend restaura a sessão por refresh e envia Bearer nas rotas protegidas.
- A página visual de pedidos fica em `/meus-pedidos`; `GET /pedidos` continua sendo a rota da API e responde `401` sem token.
- Usuários de demonstração podem ser criados pela equipe via Postman; nenhuma tela pública de cadastro faz parte desta entrega.
- Build Vite e Preview estático funcionam em um mesmo domínio, sem expor segredos ao navegador. O Preview com API é habilitado somente com banco Supabase isolado, nunca com o banco de produção.
- O fluxo funcional inteiro não depende de arquivo SQLite nem de estado volátil do processo.
- O README explica Docker local, migrações, testes, variáveis locais e configuração da Vercel/Supabase.

## Decisões deixadas ao implementador

- A forma exata de encapsular `pg` (`Pool` singleton com transações explícitas) e as funções auxiliares de migração.
- O comando local de seed e limpeza de rate-limit expirado.
- O mecanismo preciso de rewrites da Vercel, desde que preserve as rotas atuais e a mesma origem para a SPA.
- A forma de testar migrações no PostgreSQL local sem depender de uma instância Supabase.

## Referências

- [Deploy de Express na Vercel](https://vercel.com/docs/frameworks/backend)
- [Deploy de Vite na Vercel](https://vercel.com/docs/frameworks/frontend)
- [Containers na Vercel](https://vercel.com/kb/guide/does-vercel-support-docker-deployments)
- [Conexões PostgreSQL do Supabase para serverless](https://supabase.com/docs/guides/database/connecting-to-postgres)
