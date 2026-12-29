// IP do cliente, e a pergunta que vem antes: este pedido entrou pela nossa porta? (ADR-0041, T-BE-33)
//
// PORQUÊ ISTO EXISTE:
//
// O `trust proxy` do Express é um número de saltos, igual para todos os pedidos. Medido em produção a
// 2026-12-17 (ADR-0032), esse número é **4** pelo caminho do Vercel — visitante, edge do Vercel, Cloudflare
// do Render, balanceador do Render. Pelo caminho direto a `nfcproject-im6b.onrender.com` a cadeia honesta
// tem **3**, e aí os mesmos 4 saltos apontam exatamente para a entrada que o cliente escreveu: medido com 25
// pedidos e um `X-Forwarded-For` forjado em cada um, **passaram os 25**, cada um no seu cesto.
//
// Um único número não pode estar certo para as duas cadeias ao mesmo tempo. Não é um defeito do número: é
// que o backend não tinha forma de saber por onde o pedido entrou. É essa a lacuna que se fecha aqui.
//
// A DECISÃO: o proxy do Vercel passa a pôr um segredo partilhado em cada pedido que reencaminha (um
// `transform` de `request.headers` com `op: set`, que é o padrão documentado da Vercel para «restricting
// your origin to Vercel traffic»). O `set` **substitui** o que o cliente tenha enviado, por isso o visitante
// não consegue fornecer o seu próprio valor.
//
//   * pedido com o segredo certo  -> veio pela nossa porta: a cadeia tem a forma medida e confia-se nela;
//   * pedido sem ele              -> não se confia em nenhuma entrada do `X-Forwarded-For`, e o IP passa a
//                                    ser o da ligação TCP.
//
// O segundo caso junta todo o tráfego direto num cesto só. **É o que se quer**: um cesto global é um limite
// mau, mas é honesto — não é forjável. Um cesto por IP escolhido pelo cliente não é limite nenhum. Entre os
// dois, escolhe-se o que não se deixa enganar.
//
// NÃO É UMA CREDENCIAL DE AUTENTICAÇÃO e não dá acesso a nada: só responde «por onde entrou». Quem não o
// traga continua a ser servido — com um IP menos preciso. É por isso que isto não quebra nada ao ser
// ligado, e é também por isso que não substitui a mitigação da fase 5 (o backend atrás do mesmo domínio,
// sem segunda entrada).
//
// ACTIVAÇÃO GRADUAL: sem `EDGE_SHARED_SECRET` configurado, o comportamento é exatamente o de antes. Ligar o
// segredo no Vercel primeiro e no backend depois nunca deixa um intervalo em que algo deixe de funcionar.

import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/**
 * O cabeçalho que o proxy do Vercel põe em cada pedido reencaminhado. O nome é o do exemplo da
 * documentação da Vercel; o que importa é o valor, não o nome.
 *
 * Chama-se `EDGE_HEADER`, e não `EDGE_SECRET_HEADER`, porque isto é o **nome** do cabeçalho e não um
 * segredo: a regra `njsscan.generic.hardcoded_secrets.node_secret` do Semgrep olha para o identificador
 * e marca como segredo em código qualquer constante cujo nome contenha «secret». Renomear é preferível
 * a suprimir o aviso, que esconderia também os casos verdadeiros.
 */
export const EDGE_HEADER = 'x-origin-secret';

/**
 * Comparação de tempo constante, independente do comprimento.
 *
 * `timingSafeEqual` recusa buffers de tamanhos diferentes com uma exceção — e o próprio comprimento é
 * informação. Comparam-se os resumos SHA-256, que têm sempre 32 bytes.
 */
function segredosIguais(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

/** O valor do cabeçalho, ou `null`. Um cabeçalho repetido é tratado como ausente, não como o primeiro. */
function segredoDoPedido(req: Pick<Request, 'headers'>): string | null {
  const bruto = req.headers[EDGE_HEADER];
  return typeof bruto === 'string' && bruto.length > 0 ? bruto : null;
}

/**
 * `true` quando o pedido traz o segredo do nosso proxy — ou quando não há segredo configurado, caso em que
 * a pergunta não se põe e nada muda em relação ao comportamento anterior.
 */
export function cameFromOurEdge(req: Pick<Request, 'headers'>, edgeSecret: string | null): boolean {
  if (edgeSecret === null) return true;
  const recebido = segredoDoPedido(req);
  return recebido !== null && segredosIguais(recebido, edgeSecret);
}

/**
 * O IP a usar como chave dos limites e do hash das estatísticas.
 *
 * Com o segredo certo (ou sem segredo configurado), `req.ip` — que respeita o `trust proxy` do arranque.
 * Sem ele, o endereço da ligação: a cadeia encaminhada não é de confiança e não se lê nenhuma entrada dela.
 */
export function clientIp(req: Request, edgeSecret: string | null): string {
  if (!cameFromOurEdge(req, edgeSecret)) {
    return req.socket.remoteAddress ?? 'unknown';
  }
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}
