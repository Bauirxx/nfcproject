// Limites do corpo dos pedidos (CLAUDE.md, regras 7 e 8) numa resposta real.
// Um corpo acima do limite tem de dar 413 com o código do contrato, nunca 500.
import express from 'express';
import { LIMITS } from '@nfc-business/shared/constants';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { imageBody, jsonBody } from './request-body';

let server: Server;
let port: number;

beforeAll(async () => {
  const app = express();
  app.use(jsonBody());
  app.use('/api/uploads', imageBody());
  // `parsed: false` distingue «não houve parse» (corpo `undefined`) de «parse vazio».
  app.post('/api/echo', (req, res) => res.json({ parsed: req.body !== undefined, got: req.body ?? null }));
  app.post('/api/uploads/sign', (req, res) =>
    res.json({ parsed: Buffer.isBuffer(req.body), bytes: Buffer.isBuffer(req.body) ? req.body.length : null }),
  );
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address === 'string' || address === null) throw new Error('sem porta');
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

function post(path: string, body: string | Buffer, contentType: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': contentType } },
      (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/** JSON com `size` bytes, aproximadamente. */
function jsonOf(size: number): string {
  return JSON.stringify({ nota: 'x'.repeat(size) });
}

describe('corpo JSON (regra 7: 100 KB)', () => {
  it('aceita um corpo abaixo do limite', async () => {
    const response = await post('/api/echo', jsonOf(1000), 'application/json');
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).parsed).toBe(true);
  });

  it('recusa com 413 `payload_too_large` acima do limite — e não com 500', async () => {
    const response = await post('/api/echo', jsonOf(LIMITS.requestBodyMaxBytes + 1000), 'application/json');
    expect(response.status).toBe(413);
    expect(JSON.parse(response.body)).toEqual({ error: { code: 'payload_too_large' } });
  });

  it('recusa JSON malformado com 400 `invalid_request`', async () => {
    const response = await post('/api/echo', '{"nota":', 'application/json');
    expect(response.status).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: { code: 'invalid_request' } });
  });

  it('não interpreta corpos de outro Content-Type (ficam para a validação)', async () => {
    const response = await post('/api/echo', 'nota=1', 'application/x-www-form-urlencoded');
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ parsed: false, got: null });
  });
});

describe('corpo binário dos uploads (regra 8: 2 MB)', () => {
  it('aceita uma imagem dentro do limite', async () => {
    const response = await post('/api/uploads/sign', Buffer.alloc(1024, 1), 'image/png');
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ parsed: true, bytes: 1024 });
  });

  it('recusa com 413 `file_too_large` acima de 2 MB', async () => {
    const response = await post('/api/uploads/sign', Buffer.alloc(LIMITS.uploadMaxBytes + 2048, 1), 'image/png');
    expect(response.status).toBe(413);
    expect(JSON.parse(response.body)).toEqual({ error: { code: 'file_too_large' } });
  });

  it('não interpreta tipos que não são imagens aceites (SVG é recusado, regra 8)', async () => {
    const response = await post('/api/uploads/sign', Buffer.from('<svg/>'), 'image/svg+xml');
    expect(JSON.parse(response.body)).toEqual({ parsed: false, bytes: null });
  });
});
