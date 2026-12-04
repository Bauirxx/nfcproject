// Token do cartão e endereço do chip (CLAUDE.md, regra 4; ADR-0026).
import { isCardToken } from '@nfc-business/shared/validators';
import { describe, expect, it } from 'vitest';
import { newCardToken, toCard } from './cards.controller';

const row = {
  id: 'c_1',
  label: 'Paula · principal',
  token: 'AAAAAAAAAAAAAAAAAAAAAA',
  status: 'active' as const,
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
      ['chipUrl', 'createdAt', 'id', 'label', 'profileId', 'profileName', 'status', 'token', 'updatedAt'].sort(),
    );
  });
});
