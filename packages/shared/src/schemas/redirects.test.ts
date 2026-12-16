// Contrato do modo de redirecionamento (T-BE-29, ADR-0037). O que separa isto de um encaminhador aberto é a
// lista de domínios aprovados: o cliente escolhe o endereço, o operador aprova o domínio.
import { describe, expect, it } from 'vitest';
import { cardRedirectRequestSchema } from './cards';
import { redirectDomainCreateRequestSchema } from './redirects';

describe('redirectDomainCreateRequestSchema', () => {
  it('aceita um nome de domínio e normaliza-o para minúsculas', () => {
    const result = redirectDomainCreateRequestSchema.parse({ domain: '  Exemplo.CO.MZ  ' });
    expect(result.domain).toBe('exemplo.co.mz');
  });

  it('recusa um URL inteiro: a lista é de domínios, não de endereços', () => {
    expect(redirectDomainCreateRequestSchema.safeParse({ domain: 'https://exemplo.co.mz/loja' }).success).toBe(false);
  });

  it('aceita uma nota de uma linha e recusa quebras de linha', () => {
    expect(redirectDomainCreateRequestSchema.safeParse({ domain: 'exemplo.co.mz', note: 'Loja do cliente' }).success).toBe(
      true,
    );
    expect(redirectDomainCreateRequestSchema.safeParse({ domain: 'exemplo.co.mz', note: 'Loja\ndo cliente' }).success).toBe(
      false,
    );
  });
});

describe('cardRedirectRequestSchema', () => {
  it('aceita um destino https sem porta', () => {
    expect(cardRedirectRequestSchema.safeParse({ url: 'https://exemplo.co.mz/loja' }).success).toBe(true);
  });

  it('recusa http, javascript, credenciais e porta explícita', () => {
    for (const url of [
      'http://exemplo.co.mz',
      'javascript:alert(1)',
      'https://banco.co.mz@mau.example',
      'https://exemplo.co.mz:8443',
    ]) {
      expect(cardRedirectRequestSchema.safeParse({ url }).success).toBe(false);
    }
  });

  it('não aceita o cartão no corpo: ele vem do caminho do pedido', () => {
    const result = cardRedirectRequestSchema.safeParse({ url: 'https://exemplo.co.mz', cardId: 'c_outro' });
    expect(result.success).toBe(true);
    expect(Object.keys(result.data!)).toEqual(['url']);
  });
});
