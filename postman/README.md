# Usar a coleção no Postman

Importe `Alimenta Campus - Local.postman_collection.json` junto com o ambiente local. Para a publicação, importe também `Alimenta Campus - Production.postman_environment.json` e preencha `baseUrl` com o domínio da Vercel. O ambiente de produção contém somente placeholders.

## Fluxo local

1. Siga o README principal para subir o PostgreSQL Docker, aplicar migrações e iniciar frontend/API.
2. Selecione **Alimenta Campus - Local** e informe uma conta criada via `POST /usuarios` ou seed fictício.
3. Execute `Login`; a collection guarda o access token no ambiente e o cookie refresh na cookie jar do Postman.
4. Use as requisições de pedidos para testar autenticação. `pedidoProprio`, `pedidoAlheio` e `pedidoInexistente` são placeholders: ajuste-os para IDs existentes e pertencentes às contas apropriadas.
5. Execute `Renovar sessão` para rotacionar o refresh token e `Logout` para revogar a sessão.

## Fluxo na Vercel

Escolha **Alimenta Campus - Production** e defina `baseUrl` como `https://<dominio-da-vercel>`. Para verificar a posse `403`, use a conta admin fictícia sugerida no ambiente e consulte o pedido `AC-DE0001`; para o pedido próprio, troque `email` e `senha` pelas credenciais fictícias do aluno. Não exporte ou compartilhe ambientes contendo access tokens ou senhas.

O `POST /usuarios` de produção fica disponível conforme a atividade A4, mas não é necessário para a demonstração se os seeds fictícios já foram executados. A collection não contém credenciais, tokens nem URLs privadas de banco.
