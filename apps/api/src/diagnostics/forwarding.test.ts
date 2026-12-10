// Fixa a semântica do `trust proxy` do Express (pacote `proxy-addr`) com pedidos reais, porque é dela que
// dependem todos os limites por IP (ADR-0025, ADR-0032, tarefa T-BE-22). Sem supertest: servidor efémero e
// `node:http`, como em `common/security-headers.test.ts` (regra 10).
import express from 'express';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeForwarding, forwardedForEntries, type ForwardingChain } from './forwarding';

// Uma cadeia de três entradas, da esquerda para a direita, como exemplo. O comprimento real em produção
// está por medir: o ADR-0025 assumiu duas no caminho do edge, mas as contagens de `check-production.sh`
// de 2026-12-09 indicam mais uma. É isso que o endpoint de diagnóstico serve para decidir — estes testes
// fixam a *regra* (saltos = entradas), não o valor da infraestrutura.
const CLIENTE = '203.0.113.9';
const VERCEL = '198.51.100.7';
const RENDER = '198.51.100.250';
const CADEIA_HONESTA = [CLIENTE, VERCEL, RENDER];

let server: Server;
let port: number;

beforeAll(async () => {
  const app = express();
  // Um servidor por valor de `trust proxy`: o Express fixa-o por aplicação, não por pedido.
  for (const hops of [0, 1, 2, 3, 4]) {
    const sub = express();
    sub.set('trust proxy', hops);
    sub.get('/', (req, res) =>
      res.json(
        describeForwarding({
          configuredHops: hops,
          socketAddress: req.socket.remoteAddress ?? null,
          forwardedForHeader: req.headers['x-forwarded-for'],
          resolvedIp: req.ip ?? null,
        }),
      ),
    );
    app.use(`/hops/${hops}`, sub);
  }
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address === 'string' || address === null) throw new Error('sem porta');
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

/** Faz um pedido com a cadeia dada (omitida = sem cabeçalho) e devolve o que a aplicação concluiu. */
function medir(hops: number, cadeia?: readonly string[]): Promise<ForwardingChain> {
  return new Promise((resolve, reject) => {
    const headers = cadeia === undefined ? {} : { 'x-forwarded-for': cadeia.join(', ') };
    const req = httpRequest({ host: '127.0.0.1', port, path: `/hops/${hops}/`, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve(JSON.parse(body) as ForwardingChain));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('leitura do X-Forwarded-For', () => {
  it('separa as entradas e ignora espaços e valores vazios', () => {
    expect(forwardedForEntries(' 203.0.113.9 ,198.51.100.7,, ')).toEqual([CLIENTE, VERCEL]);
  });

  it('aceita o cabeçalho repetido, que o Node entrega como lista', () => {
    expect(forwardedForEntries([`${CLIENTE}, ${VERCEL}`, RENDER])).toEqual(CADEIA_HONESTA);
  });

  it('sem cabeçalho não há cadeia', () => {
    expect(forwardedForEntries(undefined)).toEqual([]);
  });
});

describe('número de saltos e o IP que o Express resolve', () => {
  it('com tantos saltos como entradas, o IP é o do visitante (a entrada mais à esquerda)', async () => {
    const medido = await medir(3, CADEIA_HONESTA);
    expect(medido.resolvedIp).toBe(CLIENTE);
    expect(medido.resolvedFromHeader).toBe(true);
    expect(medido.matchesConfigured).toBe(true);
  });

  it('um salto a menos devolve o IP do proxy seguinte — o defeito da T-BE-22', async () => {
    // Era isto que acontecia em produção: `TRUST_PROXY_HOPS` ficou abaixo do comprimento real da cadeia,
    // e todos os visitantes passaram a contar no cesto do proxy em vez de cada um no seu.
    const medido = await medir(2, CADEIA_HONESTA);
    expect(medido.resolvedIp).toBe(VERCEL);
    expect(medido.resolvedIp).not.toBe(CLIENTE);
    expect(medido.matchesConfigured).toBe(false);
    expect(medido.recommendedHops).toBe(3);
  });

  it('dois saltos a menos devolve o proxy do Render', async () => {
    expect((await medir(1, CADEIA_HONESTA)).resolvedIp).toBe(RENDER);
  });

  it('sem confiança nenhuma, o IP é o da ligação e o cabeçalho é ignorado', async () => {
    const medido = await medir(0, CADEIA_HONESTA);
    expect(medido.resolvedFromHeader).toBe(false);
    expect(medido.resolvedIp).toBe(medido.socketAddress);
  });

  it('saltos a mais do que a cadeia devolvem a entrada mais à esquerda, nunca a ligação', async () => {
    // O `proxy-addr` nunca passa do extremo esquerdo: um valor alto não degrada para o IP do proxy, mas
    // passa a aceitar o que o cliente escrever (ver o teste da cadeia forjada).
    expect((await medir(4, CADEIA_HONESTA)).resolvedIp).toBe(CLIENTE);
  });
});

describe('cadeia forjada por um cliente direto (ADR-0025)', () => {
  it('com o número de saltos exato, a entrada forjada nunca é lida', async () => {
    const medido = await medir(3, ['1.2.3.4', ...CADEIA_HONESTA]);
    expect(medido.resolvedIp).toBe(CLIENTE);
    expect(medido.resolvedIp).not.toBe('1.2.3.4');
  });

  it('com um salto a mais, o cliente escolhe o seu próprio IP', async () => {
    // O risco que o ADR-0025 aceita, e a razão para o número de saltos ser medido e não arredondado para cima.
    expect((await medir(4, ['1.2.3.4', ...CADEIA_HONESTA])).resolvedIp).toBe('1.2.3.4');
  });

  it('a medição só vale num pedido sem cabeçalho: com cadeia forjada, recommendedHops mente', async () => {
    // Por isso é que o endpoint de diagnóstico manda confirmar com dois pedidos, o primeiro sem cabeçalho.
    expect((await medir(3, ['1.2.3.4', ...CADEIA_HONESTA])).recommendedHops).toBe(4);
    expect((await medir(3, CADEIA_HONESTA)).recommendedHops).toBe(3);
  });
});

describe('medição a partir de um pedido sem cabeçalho', () => {
  it('sem proxies, o valor recomendado é zero e o IP é o da ligação', async () => {
    const medido = await medir(0);
    expect(medido.forwardedFor).toEqual([]);
    expect(medido.recommendedHops).toBe(0);
    expect(medido.matchesConfigured).toBe(true);
    expect(medido.resolvedIp).toBe(medido.socketAddress);
  });

  it('o valor configurado em produção aparece como não coincidente quando não há cadeia', async () => {
    const medido = await medir(2);
    expect(medido.recommendedHops).toBe(0);
    expect(medido.matchesConfigured).toBe(false);
  });
});
