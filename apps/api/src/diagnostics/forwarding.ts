// Leitura da cadeia de proxies tal como chega à aplicação (ADR-0032, tarefa T-BE-22).
//
// PORQUÊ: o `trust proxy` do Express é um número de saltos (`TRUST_PROXY_HOPS`). Esse número descreve a
// infraestrutura — quantos proxies estão à frente do backend — e não o nosso código. Quando o Vercel ou o
// Render mudam a cadeia, o número deixa de corresponder e `req.ip` passa a devolver o IP de um proxy em vez
// do IP do visitante. Nada falha: os limites por IP continuam a responder 200 e passam a contar todos os
// visitantes no mesmo cesto (ou cada visitante num cesto diferente, conforme o lado para que erra).
// Foi o que aconteceu em produção, detetado só por volume em `scripts/check-production.sh`.
//
// Em vez de fixar o número por inferência, mede-se. Estas funções não têm dependências do Nest para serem
// testáveis com pedidos reais.

/** A cadeia de encaminhamento como a aplicação a vê, e o número de saltos que ela implica. */
export interface ForwardingChain {
  /** `TRUST_PROXY_HOPS` em vigor. */
  configuredHops: number;
  /** O par da ligação TCP: o proxy imediatamente à frente da aplicação. */
  socketAddress: string | null;
  /** `X-Forwarded-For` como foi recebido, da esquerda para a direita e sem filtragem. */
  forwardedFor: readonly string[];
  /** O que `req.ip` devolve com a configuração atual. */
  resolvedIp: string | null;
  /** `true` quando `resolvedIp` veio do cabeçalho; `false` quando veio da ligação. */
  resolvedFromHeader: boolean;
  /**
   * Saltos que fariam `req.ip` ser a entrada mais à esquerda — ou seja, o IP escrito pelo primeiro proxy
   * da nossa infraestrutura. Só é o valor certo quando o pedido de teste **não** envia `X-Forwarded-For`:
   * cada entrada forjada pelo cliente aumenta a cadeia e falseia esta conta.
   */
  recommendedHops: number;
  /** `true` quando o número configurado coincide com o medido. */
  matchesConfigured: boolean;
}

/** As entradas do `X-Forwarded-For`, da esquerda para a direita. Aceita o cabeçalho repetido. */
export function forwardedForEntries(header: string | string[] | undefined): string[] {
  if (header === undefined) return [];
  const raw = Array.isArray(header) ? header.join(',') : header;
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * Descreve a cadeia a partir do que o pedido traz.
 *
 * `recommendedHops` é o número de entradas do cabeçalho: com `trust proxy = n` e n entradas, o `proxy-addr`
 * considera de confiança os índices `0..n-1` de `[ligação, ...cabeçalho invertido]` e devolve o índice `n`,
 * que é exatamente a entrada mais à esquerda. Um salto a menos devolve o IP do proxy seguinte.
 */
export function describeForwarding(input: {
  configuredHops: number;
  socketAddress: string | null;
  forwardedForHeader: string | string[] | undefined;
  resolvedIp: string | null;
}): ForwardingChain {
  const forwardedFor = forwardedForEntries(input.forwardedForHeader);
  const recommendedHops = forwardedFor.length;
  return {
    configuredHops: input.configuredHops,
    socketAddress: input.socketAddress,
    forwardedFor,
    resolvedIp: input.resolvedIp,
    resolvedFromHeader: input.resolvedIp !== null && forwardedFor.includes(input.resolvedIp),
    recommendedHops,
    matchesConfigured: input.configuredHops === recommendedHops,
  };
}
