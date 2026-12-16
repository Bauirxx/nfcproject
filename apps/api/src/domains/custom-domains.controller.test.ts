// Domínios próprios (T-BE-31, ADR-0039). Fixa-se aqui a recusa do domínio da própria plataforma — sem ela, um
// cliente que registasse o nosso domínio fazia a raiz do painel servir o perfil dele — e o que sai da base de
// dados para o contrato.
import { describe, expect, it } from 'vitest';
import { isPlatformHostname, toDomain, VERIFY_PER_HOUR, type DomainRow } from './custom-domains.controller';

const row: DomainRow = {
  id: 'dom_1',
  hostname: 'cartao.exemplo.co.mz',
  profile_id: 'p_1',
  profile_name: 'Ana Silva',
  company_name: 'Acme',
  status: 'pending',
  verification: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
  verified_at: null,
  checked_at: null,
  created_at: new Date('2026-12-16T08:00:00.000Z'),
};

describe('isPlatformHostname', () => {
  it('recusa o domínio da plataforma e os seus subdomínios', () => {
    expect(isPlatformHostname('nfc.example', 'nfc.example')).toBe(true);
    expect(isPlatformHostname('painel.nfc.example', 'nfc.example')).toBe(true);
  });

  it('não recusa um domínio que apenas termine no mesmo texto', () => {
    expect(isPlatformHostname('naonfc.example', 'nfc.example')).toBe(false);
    expect(isPlatformHostname('nfc.example.mau.test', 'nfc.example')).toBe(false);
  });

  it('sem domínio configurado não recusa nada: a decisão é do ambiente, não um palpite', () => {
    expect(isPlatformHostname('qualquer.coisa', null)).toBe(false);
  });
});

describe('toDomain', () => {
  it('devolve o segredo de verificação: é o cliente que o tem de pôr no DNS', () => {
    expect(toDomain(row, false).verification).toBe(row.verification);
  });

  it('um domínio por verificar não tem data de verificação nem de consulta', () => {
    expect(toDomain(row, false)).toMatchObject({ status: 'pending', verifiedAt: null, checkedAt: null });
  });

  it('o nome da organização só vai para o operador da plataforma', () => {
    expect(toDomain(row, true).companyName).toBe('Acme');
    expect(toDomain(row, false).companyName).toBeNull();
  });

  it('não devolve colunas internas do registo', () => {
    expect(Object.keys(toDomain(row, true)).sort()).toEqual(
      [
        'checkedAt',
        'companyName',
        'createdAt',
        'hostname',
        'id',
        'profileId',
        'profileName',
        'status',
        'verification',
        'verifiedAt',
      ].sort(),
    );
  });
});

describe('limite da verificação', () => {
  it('cada verificação é uma consulta de DNS: o limite por hora existe para a plataforma não ser um gerador delas', () => {
    expect(VERIFY_PER_HOUR).toBe(10);
  });
});
