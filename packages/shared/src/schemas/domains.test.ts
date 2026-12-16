// Contrato do domínio próprio (T-BE-31, ADR-0039). Um domínio próprio é um **nome**, não um URL: o que se
// fixa aqui é que nada com esquema, porta ou caminho entra, e que a resposta pública só traz o endereço do
// perfil.
import { describe, expect, it } from 'vitest';
import { customDomainCreateRequestSchema, hostnameSchema, publicHostSchema } from './domains';

describe('hostnameSchema', () => {
  it('aceita um nome de domínio e normaliza-o para minúsculas', () => {
    expect(hostnameSchema.parse('  Cartao.Exemplo.CO.MZ  ')).toBe('cartao.exemplo.co.mz');
  });

  it('recusa esquema, caminho, porta e espaços pelo meio', () => {
    for (const value of [
      'https://cartao.exemplo.co.mz',
      'cartao.exemplo.co.mz/perfil',
      'cartao.exemplo.co.mz:443',
      'cartao exemplo.co.mz',
    ]) {
      expect(hostnameSchema.safeParse(value).success).toBe(false);
    }
  });

  it('recusa um nome sem ponto', () => {
    expect(hostnameSchema.safeParse('localhost').success).toBe(false);
  });

  it('recusa um nome acima do limite de um nome de domínio', () => {
    expect(hostnameSchema.safeParse(`${'a'.repeat(250)}.co.mz`).success).toBe(false);
  });
});

describe('customDomainCreateRequestSchema', () => {
  it('exige o perfil que o domínio vai servir', () => {
    expect(customDomainCreateRequestSchema.safeParse({ hostname: 'cartao.exemplo.co.mz' }).success).toBe(false);
    expect(
      customDomainCreateRequestSchema.safeParse({ hostname: 'cartao.exemplo.co.mz', profileId: 'p_1' }).success,
    ).toBe(true);
  });

  it('não aceita o estado nem o segredo de verificação vindos do cliente', () => {
    const result = customDomainCreateRequestSchema.safeParse({
      hostname: 'cartao.exemplo.co.mz',
      profileId: 'p_1',
      status: 'verified',
      verification: 'qualquer-coisa',
    });
    expect(result.success).toBe(true);
    expect(Object.keys(result.data!).sort()).toEqual(['hostname', 'profileId']);
  });
});

describe('publicHostSchema', () => {
  it('a resposta pública traz o endereço do perfil e nada mais', () => {
    const result = publicHostSchema.parse({ slug: 'ana-silva', companyId: 'co_1', profileId: 'p_1' });
    expect(Object.keys(result)).toEqual(['slug']);
  });
});
