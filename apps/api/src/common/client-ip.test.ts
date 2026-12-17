// A pergunta que estes testes fixam não é «qual é o IP», é «este pedido entrou pela nossa porta».
// Contexto e medições em ADR-0041 e no cabeçalho de `client-ip.ts`.

import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { cameFromOurEdge, clientIp, EDGE_SECRET_HEADER } from './client-ip';

const SEGREDO = 'a'.repeat(32);

/** Um pedido como o Express o entrega: `ip` já resolvido pelo `trust proxy` do arranque. */
function pedido(opcoes: { ip?: string; socket?: string; segredo?: string | string[] }): Request {
  const headers: Record<string, string | string[]> = {};
  if (opcoes.segredo !== undefined) headers[EDGE_SECRET_HEADER] = opcoes.segredo;
  return {
    headers,
    ip: opcoes.ip,
    socket: { remoteAddress: opcoes.socket },
  } as unknown as Request;
}

describe('cameFromOurEdge', () => {
  it('sem segredo configurado, não há pergunta a fazer: tudo passa, como antes', () => {
    expect(cameFromOurEdge(pedido({}), null)).toBe(true);
  });

  it('com segredo configurado, o pedido que o traz certo entrou pela nossa porta', () => {
    expect(cameFromOurEdge(pedido({ segredo: SEGREDO }), SEGREDO)).toBe(true);
  });

  it('e o que não traz nenhum, não', () => {
    expect(cameFromOurEdge(pedido({}), SEGREDO)).toBe(false);
  });

  it('nem o que traz outro valor', () => {
    expect(cameFromOurEdge(pedido({ segredo: 'b'.repeat(32) }), SEGREDO)).toBe(false);
  });

  it('nem o que traz o segredo certo com um prefixo — a comparação é do valor inteiro', () => {
    expect(cameFromOurEdge(pedido({ segredo: `x${SEGREDO}` }), SEGREDO)).toBe(false);
  });

  it('um cabeçalho repetido é tratado como ausente, não como o primeiro valor', () => {
    // Se o cliente enviar o cabeçalho e o proxy o acrescentar em vez de o substituir, o Express entrega
    // um array. Ler o primeiro elemento seria ler o do cliente.
    expect(cameFromOurEdge(pedido({ segredo: [SEGREDO, 'outro'] }), SEGREDO)).toBe(false);
  });

  it('o cabeçalho vazio não conta como presente', () => {
    expect(cameFromOurEdge(pedido({ segredo: '' }), SEGREDO)).toBe(false);
  });
});

describe('clientIp', () => {
  it('sem segredo configurado devolve o que o Express resolveu, como sempre fez', () => {
    expect(clientIp(pedido({ ip: '197.249.47.154', socket: '10.26.144.30' }), null)).toBe('197.249.47.154');
  });

  it('com o segredo certo confia na cadeia: é o caminho do Vercel', () => {
    const req = pedido({ ip: '197.249.47.154', socket: '10.26.144.30', segredo: SEGREDO });
    expect(clientIp(req, SEGREDO)).toBe('197.249.47.154');
  });

  it('**sem o segredo, não lê a cadeia**: é o caminho direto, onde o cliente a escolhe', () => {
    // `ip` traz aqui o valor forjado que o `trust proxy = 4` devolveria pelo caminho direto — foi o que
    // aconteceu em produção a 2026-12-17: 25 pedidos com IPs forjados, 25 cestos distintos, 25 aceites.
    const req = pedido({ ip: '203.0.113.7', socket: '10.26.144.30' });
    expect(clientIp(req, SEGREDO)).toBe('10.26.144.30');
  });

  it('e todo o tráfego direto cai no mesmo cesto, seja qual for o IP forjado', () => {
    const chaves = ['203.0.113.1', '203.0.113.2', '203.0.113.3'].map((forjado) =>
      clientIp(pedido({ ip: forjado, socket: '10.26.144.30' }), SEGREDO),
    );
    expect(new Set(chaves).size).toBe(1);
  });

  it('sem cadeia nem ligação, uma chave única e não uma exceção', () => {
    expect(clientIp(pedido({}), SEGREDO)).toBe('unknown');
  });
});
