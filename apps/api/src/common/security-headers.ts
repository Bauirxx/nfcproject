// Cabeçalhos de segurança de todas as respostas da API (CLAUDE.md, regra 9).
//
// Vive à parte do `main.ts` para poder ser testado (`security-headers.test.ts`), já que o arranque
// completo da aplicação precisa de configuração e de ligação ao Supabase.
//
// Nota sobre produção: os pedidos que chegam pelo rewrite do Vercel levam, na resposta, os
// cabeçalhos definidos no `vercel.json`, que SUBSTITUEM os daqui. Estes valem no caminho direto para
// o Render, que também é público (ADR-0025). Têm, por isso, de ser seguros por si sós.
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import helmet from 'helmet';

export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=()';

/** Dois anos, com `includeSubDomains` e `preload` (regra 9). */
export const HSTS_MAX_AGE = 63_072_000;

/**
 * A API devolve JSON, VCF e CSV — nunca HTML —, por isso a política mais apertada possível é a certa:
 * nada pode ser carregado, embutido, submetido, nem usado como base de URLs relativos.
 *
 * `useDefaults: false` é essencial: com os valores por omissão, o helmet acrescentaria
 * `style-src 'self' https: 'unsafe-inline'` e `font-src 'self' https: data:`, o que contraria a
 * regra 9 (CSP restrita) — era isso que a API anunciava em produção até 2026-12-02.
 */
export const API_CSP_DIRECTIVES = {
  defaultSrc: ["'none'"],
  frameAncestors: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'none'"],
} as const;

/** Os middlewares de cabeçalhos, na ordem em que são aplicados. */
export function securityHeaders(): RequestHandler[] {
  return [
    helmet({
      hsts: { maxAge: HSTS_MAX_AGE, includeSubDomains: true, preload: true },
      contentSecurityPolicy: { useDefaults: false, directives: { ...API_CSP_DIRECTIVES } },
      // Coerente com `frame-ancestors 'none'`: por omissão o helmet põe SAMEORIGIN, que dizia o
      // contrário da CSP nos browsers que só entendem este cabeçalho.
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
    (_request: Request, response: Response, next: NextFunction) => {
      response.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
      next();
    },
  ];
}
