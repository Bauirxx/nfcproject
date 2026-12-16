// Token do cartão e endereço do chip (CLAUDE.md, regra 4; ADR-0026).
import { isCardToken } from '@nfc-business/shared/validators';
import { describe, expect, it } from 'vitest';
import { newCardToken, sameHost, toCard } from './cards.controller';

const row = {
  id: 'c_1',
  label: 'Paula · principal',
  token: 'AAAAAAAAAAAAAAAAAAAAAA',
  status: 'active' as const,
  mode: 'profile' as const,
  redirect_url: null,
  profile_id: null,
  profile_name: null,
  history: [],
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-01T00:00:00.000Z'),
};

describe('newCardToken', () => {
  it('são 128 bits aleatórios em base64url, 22 caracteres, aceites pelo contrato', () => {
    const tokens = Array.from({ length: 50 }, newCardToken);
    for (const token of tokens) {
      expect(token).toHaveLength(22);
      expect(isCardToken(token)).toBe(true);
    }
    // Nunca sequencial: 50 tokens, 50 valores diferentes.
    expect(new Set(tokens).size).toBe(50);
  });
});

describe('toCard', () => {
  it('monta o endereço do chip com a origem pública configurada', () => {
    expect(toCard(row, 'https://cartoes.exemplo.test').chipUrl).toBe(
      'https://cartoes.exemplo.test/c/AAAAAAAAAAAAAAAAAAAAAA',
    );
  });

  it('sem origem configurada não inventa nenhuma: `chipUrl` é null', () => {
    // Melhor não mostrar endereço nenhum do que mostrar um que inutiliza o chip (irreversível).
    expect(toCard(row, null).chipUrl).toBeNull();
  });

  it('não devolve campos internos do registo', () => {
    const card = toCard(row, 'https://cartoes.exemplo.test');
    expect(Object.keys(card).sort()).toEqual(
      ['chipUrl', 'createdAt', 'id', 'label', 'mode', 'profileId', 'profileName', 'redirectUrl', 'status', 'token', 'updatedAt'].sort(),
    );
  });
});

describe('modo do cartão (T-BE-29)', () => {
  it('um cartão nasce em modo perfil, sem destino', () => {
    expect(toCard(row, null)).toMatchObject({ mode: 'profile', redirectUrl: null });
  });

  it('em modo redirecionamento, o destino vai no contrato', () => {
    expect(toCard({ ...row, mode: 'redirect', redirect_url: 'https://exemplo.co.mz/loja' }, null)).toMatchObject({
      mode: 'redirect',
      redirectUrl: 'https://exemplo.co.mz/loja',
    });
  });
});

describe('sameHost', () => {
  it('reconhece o endereço da própria plataforma, qualquer que seja o caminho', () => {
    expect(sameHost('https://cartoes.exemplo.test/loja', 'https://cartoes.exemplo.test')).toBe(true);
    expect(sameHost('https://CARTOES.exemplo.test', 'https://cartoes.exemplo.test')).toBe(true);
  });

  it('um domínio diferente não é a própria plataforma', () => {
    expect(sameHost('https://exemplo.co.mz', 'https://cartoes.exemplo.test')).toBe(false);
  });

  it('um subdomínio da plataforma não conta como a própria origem', () => {
    // O ciclo que interessa evitar é o do mesmo host; um subdomínio é outro sítio e tem de estar na lista.
    expect(sameHost('https://outro.cartoes.exemplo.test', 'https://cartoes.exemplo.test')).toBe(false);
  });

  it('sem origem configurada não acusa nada, e um endereço inválido também não', () => {
    expect(sameHost('https://cartoes.exemplo.test', null)).toBe(false);
    expect(sameHost('javascript:alert(1)', 'https://cartoes.exemplo.test')).toBe(false);
  });

  it('a origem da plataforma conta mesmo quando é http, que é como corre em local', () => {
    // Encontrado pela verificação contra o stack: lida com `parseHttpsUrl`, a origem `http://127.0.0.1:8080`
    // dava `null` e a recusa do ciclo ficava desligada sem ninguém dar por isso. O DESTINO continua a ter
    // de ser https; o que se lê sem exigir esquema é só a origem que nós configurámos.
    expect(sameHost('https://127.0.0.1/loja', 'http://127.0.0.1:8080')).toBe(true);
    expect(sameHost('https://cartoes.exemplo.test', 'http://cartoes.exemplo.test:8080')).toBe(true);
    expect(sameHost('http://127.0.0.1:8080/loja', 'http://127.0.0.1:8080')).toBe(false);
  });
});
