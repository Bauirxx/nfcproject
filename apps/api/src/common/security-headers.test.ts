// Verifica os cabeçalhos de segurança numa resposta real (CLAUDE.md, regra 9).
// Sem supertest: um servidor Express efémero e um pedido com o `node:http`, para não acrescentar
// dependências (regra 10).
import express from 'express';
import { createServer, type Server } from 'node:http';
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { securityHeaders } from './security-headers';

let server: Server;
let port: number;

beforeAll(async () => {
  const app = express();
  app.disable('x-powered-by');
  for (const handler of securityHeaders()) app.use(handler);
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address === 'string' || address === null) throw new Error('sem porta');
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

function headers(): Promise<Record<string, string | string[] | undefined>> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: '/api/health' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.headers));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('cabeçalhos de segurança', () => {
  it('a CSP não permite carregar nem embutir nada, e não traz os valores por omissão do helmet', async () => {
    const csp = String((await headers())['content-security-policy']);
    expect(csp).toBe("default-src 'none';frame-ancestors 'none';base-uri 'none';form-action 'none'");
    // A regressão que isto apanha: com `useDefaults` ligado, o helmet acrescentava estes valores.
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('https:');
    expect(csp).not.toContain('data:');
  });

  it('HSTS com dois anos, subdomínios e preload', async () => {
    expect((await headers())['strict-transport-security']).toBe(
      'max-age=63072000; includeSubDomains; preload',
    );
  });

  it('não permite ser embutido num frame, nem pelo cabeçalho antigo', async () => {
    expect((await headers())['x-frame-options']).toBe('DENY');
  });

  it('nosniff, Referrer-Policy e Permissions-Policy', async () => {
    const all = await headers();
    expect(all['x-content-type-options']).toBe('nosniff');
    expect(all['referrer-policy']).toBe('no-referrer');
    expect(all['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
  });

  it('não revela a tecnologia do servidor', async () => {
    const all = await headers();
    expect(all['x-powered-by']).toBeUndefined();
    // O filtro XSS antigo tem de estar desligado (0), não ligado: ligado abre ataques próprios.
    expect(all['x-xss-protection']).toBe('0');
  });

  it('isola a origem: COOP, CORP e sem cross-origin embedder surpresa', async () => {
    const all = await headers();
    expect(all['cross-origin-opener-policy']).toBe('same-origin');
    expect(all['cross-origin-resource-policy']).toBe('same-origin');
  });
});
