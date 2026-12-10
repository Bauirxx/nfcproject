// A CSP de produção (CLAUDE.md, regra 9; ADR-0006). Vive num módulo próprio porque é consumida por três
// coisas que servem o frontend e que têm de concordar entre si:
//
//   1. `vite.config.ts`, que a aplica no `vite preview` e portanto nos testes de ponta a ponta (ADR-0024);
//   2. `vercel.json`, que é o que o Vercel envia em produção;
//   3. `docker/web-security-headers.conf`, que é o que o nginx envia no stack local (ADR-0029).
//
// Os dois últimos são ficheiros de configuração e não podem importar TypeScript: têm o valor escrito à
// mão. `src/test/security-headers.test.ts` compara os três e falha se divergirem.
//
// Não é código da aplicação: nada em `src/` importa isto, por isso não entra no bundle.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: https:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
