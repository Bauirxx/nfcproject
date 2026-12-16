// Contactos recebidos (T-BE-30, ADR-0038). Fixa-se aqui que o dono de um perfil só vê o que lhe deixaram a
// ele — a RLS não distingue perfis dentro da mesma organização, por isso a restrição é da cláusula `where` — e
// o que sai da base de dados para o contrato.
import type { SessionUser } from '@nfc-business/shared/schemas';
import { describe, expect, it } from 'vitest';
import { ownerFilter, toLead, type LeadRow } from './leads.controller';

const row: LeadRow = {
  id: 'ld_1',
  profile_id: 'p_1',
  profile_name: 'Ana Silva',
  card_label: 'Ana · principal',
  name: 'Cliente Interessado',
  email: 'cliente@example.com',
  phone: null,
  message: 'Gostava de saber mais.',
  status: 'new',
  created_at: new Date('2026-12-16T10:00:00.000Z'),
};

const user = (role: SessionUser['role'], id = 'u_1'): SessionUser => ({
  id,
  name: 'Quem for',
  email: 'quem@example.com',
  role,
  companyId: 'co_1',
  companyName: 'Acme',
  services: ['leads'],
  mfaEnabled: false,
  mfaRequired: false,
});

describe('ownerFilter', () => {
  it('o dono de um perfil só vê os contactos que lhe deixaram a ele', () => {
    expect(ownerFilter(user('profile_owner', 'u_paula'))).toBe('u_paula');
  });

  it('quem gere a organização vê os de todos os perfis dela', () => {
    expect(ownerFilter(user('company_admin'))).toBeNull();
    expect(ownerFilter(user('company_editor'))).toBeNull();
  });
});

describe('toLead', () => {
  it('traz o perfil e o cartão por onde o contacto entrou', () => {
    expect(toLead(row)).toMatchObject({ profileName: 'Ana Silva', cardLabel: 'Ana · principal' });
  });

  it('um contacto que deixou só o email não inventa telefone', () => {
    expect(toLead(row).phone).toBeNull();
  });

  it('não devolve o hash do IP nem outras colunas internas', () => {
    expect(Object.keys(toLead(row)).sort()).toEqual(
      ['cardLabel', 'createdAt', 'email', 'id', 'message', 'name', 'phone', 'profileId', 'profileName', 'status'].sort(),
    );
  });
});
