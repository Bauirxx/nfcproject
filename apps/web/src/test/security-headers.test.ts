// A CSP e os cabeçalhos de segurança de produção (CLAUDE.md, regra 9) vivem em três sítios, porque há
// três coisas a servir o frontend:
//
//   1. `apps/web/vite.config.ts`      — a constante CONTENT_SECURITY_POLICY, usada pelo `vite preview`
//                                        e pelos testes de ponta a ponta (ADR-0024);
//   2. `vercel.json`                  — o que o Vercel envia em produção;
//   3. `docker/web-security-headers.conf` — o que o nginx envia no stack local em Docker (ADR-0029).
//
// Três cópias do mesmo valor divergem sozinhas, e a divergência é silenciosa: o site continua a
// funcionar, só deixa de estar protegido num dos caminhos. Este teste é o que a torna ruidosa.
//
// A constante do Vite é a fonte; os outros dois têm de concordar com ela.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY } from '../../content-security-policy';

// O vitest corre com a pasta de `apps/web` como raiz; os ficheiros comparados estão na do repositório.
// (`import.meta.url` não serve: dentro do jsdom não é um URL `file:`.)
const ler = (caminho: string) => readFileSync(resolve(process.cwd(), '../..', caminho), 'utf8');

/** Cabeçalhos que os três caminhos têm de enviar, além da CSP. */
const CABECALHOS = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

describe('cabeçalhos de segurança: as três cópias concordam', () => {
  const vercel = JSON.parse(ler('vercel.json')) as {
    headers: { headers: { key: string; value: string }[] }[];
  };
  const doVercel = new Map(vercel.headers[0]!.headers.map((h) => [h.key, h.value]));
  const nginx = ler('docker/web-security-headers.conf');

  it('a CSP do vercel.json é a do vite.config.ts', () => {
    expect(doVercel.get('Content-Security-Policy')).toBe(CONTENT_SECURITY_POLICY);
  });

  it('a CSP do nginx do Docker é a do vite.config.ts', () => {
    // `add_header Content-Security-Policy "…" always;`
    const encontrada = /add_header Content-Security-Policy "([^"]+)" always;/.exec(nginx)?.[1];
    expect(encontrada).toBe(CONTENT_SECURITY_POLICY);
  });

  it.each(Object.entries(CABECALHOS))('o vercel.json envia %s', (chave, valor) => {
    expect(doVercel.get(chave)).toBe(valor);
  });

  it.each(Object.entries(CABECALHOS))('o nginx do Docker envia %s', (chave, valor) => {
    expect(nginx).toContain(`add_header ${chave} "${valor}" always;`);
  });

  it('a CSP continua a proibir o que a regra 9 manda proibir', () => {
    // Se alguém relaxar a CSP, relaxa nos três sítios de uma vez e este teste é o que resta.
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-inline');
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-eval');
  });

  it('o nginx do Docker inclui os cabeçalhos em cada location', () => {
    // O nginx não herda os `add_header` do bloco de cima quando o de baixo acrescenta os seus: um
    // `location` sem o include serviria ficheiros sem CSP nenhuma.
    const conf = ler('docker/web-nginx.conf');
    const locations = conf.match(/location [^{]+\{/g) ?? [];
    const includes = conf.match(/include \/etc\/nginx\/web-security-headers\.conf;/g) ?? [];
    expect(locations.length).toBeGreaterThan(0);
    expect(includes).toHaveLength(locations.length);
  });
});
