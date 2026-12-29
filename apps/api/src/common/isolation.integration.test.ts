// Isolamento entre empresas contra a base de dados real (CLAUDE.md, regra 2; critério de saída da fase 2).
// Corre com DB_INTEGRATION=1 e um canal administrativo para criar as duas contas de teste (`src/test/integration.ts`):
// a chave service_role no `.env` (contas no Supabase Auth, sem email) ou, com `scripts/test-integration.sh`, uma
// ligação privilegiada ao cluster temporário. O resto do teste é igual nos dois casos: o que se testa é a RLS.
//
// 1. RLS sozinha: no contexto da empresa A, consultas SEM filtro por empresa não veem nada das outras empresas e
//    escritas sobre linhas da empresa B não afetam nada. Protege contra um endpoint futuro que esqueça o filtro.
// 2. Membros, empresas e uploads: a empresa A a aceder a recursos da empresa B recebe 404 (ou 403 pelo papel),
//    sem efeitos no Supabase Auth.
// Os outros módulos têm os seus testes de isolamento: panel (estatísticas, auditoria), cards, profiles,
// contact-sending.
import { ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service';
import { CompaniesController } from '../companies/companies.controller';
import { loadEnv } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { MembersController } from '../members/members.controller';
import { MembersService } from '../members/members.service';
import type { SupabaseAdminService } from '../supabase/supabase-admin.service';
import { testAccounts } from '../test/integration';
import type { ImageProcessorService } from '../uploads/image-processor.service';
import { UploadsService } from '../uploads/uploads.service';
import type { AuthedRequest } from './auth.guard';
import type { SessionUser } from './session-user';
import { SERVICES } from '@nfc-business/shared/constants';

const enabled = process.env.DB_INTEGRATION === '1';
if (enabled) {
  try {
    process.loadEnvFile('.env');
  } catch {
    // Sem `.env`: usa o ambiente atual.
  }
}

const A = 'co_iso_a';
const B = 'co_iso_b';
const base = { services: [...SERVICES], mfaEnabled: true, mfaRequired: true, companyName: null, name: 'Teste', email: 't@exemplo.test' };
const adminA: SessionUser = { ...base, id: '00000000-0000-0000-0000-0000000001aa', role: 'company_admin', companyId: A };
const adminB: SessionUser = { ...base, id: '00000000-0000-0000-0000-0000000001bb', role: 'company_admin', companyId: B };
const req = (user: SessionUser) => ({ user }) as unknown as AuthedRequest;
const contextA = { companyId: A, isPlatformAdmin: false };
const platform = { companyId: null, isPlatformAdmin: true };

/** Tabelas com dados por empresa e a coluna que as liga à empresa. */
const TENANT_TABLES: Array<[table: string, column: string]> = [
  ['companies', 'id'],
  ['users', 'company_id'],
  ['profiles', 'company_id'],
  ['cards', 'company_id'],
  ['contact_shares', 'company_id'],
  ['analytics_events', 'company_id'],
  ['uploads', 'company_id'],
  ['audit_logs', 'company_id'],
];

// O corpo do `describe` corre mesmo quando os testes são saltados, por isso o canal é criado no `beforeAll`:
// aqui só se pergunta se existe algum.
const hasAccounts = enabled && testAccounts(loadEnv({ ...process.env, NODE_ENV: 'test' })) !== null;

describe.runIf(hasAccounts)('Isolamento entre empresas (base de dados real)', () => {
  const env = loadEnv({ ...process.env, NODE_ENV: 'test' });
  const database = new DatabaseService(env);
  // Só o teste cria e apaga as contas temporárias; a aplicação nunca usa este canal.
  let accounts: ReturnType<typeof testAccounts>;
  const supabaseAdmin = {
    configured: true,
    setRole: vi.fn(async () => undefined),
    deleteUser: vi.fn(async () => undefined),
    listMfaFactors: vi.fn(async (): Promise<{ id: string; status: string }[]> => []),
    deleteMfaFactor: vi.fn(async () => undefined),
  };
  const audit = { record: vi.fn(async () => undefined) } as unknown as AuditService;
  const members = new MembersController(
    database,
    new MembersService(supabaseAdmin as unknown as SupabaseAdminService, env),
    supabaseAdmin as unknown as SupabaseAdminService,
    audit,
  );
  const companies = new CompaniesController(database, audit, {} as MembersService, {} as UploadsService);
  const uploads = new UploadsService(database, supabaseAdmin as unknown as SupabaseAdminService, {} as ImageProcessorService, env);
  let memberA = '';
  let memberB = '';

  // Desde a 0013 (ADR-0036) o operador da plataforma **não** alcança `app.profiles` nem
  // `app.contact_shares`: são dados privados do cliente. Criam-se e apagam-se no contexto da própria
  // organização, como na aplicação — o que é, aliás, o que este ficheiro existe para verificar.
  const comoEmpresa = (id: string) => ({ companyId: id, isPlatformAdmin: false });

  async function cleanupRows() {
    for (const empresa of [A, B]) {
      await database.withContext(comoEmpresa(empresa), async (db) => {
        await db.query(`delete from app.contact_shares where company_id = $1`, [empresa]);
      });
    }
    await database.withContext(platform, async (db) => {
      await db.query(`delete from app.analytics_events where company_id in ($1, $2)`, [A, B]);
      await db.query(`delete from app.cards where company_id in ($1, $2)`, [A, B]);
    });
    for (const empresa of [A, B]) {
      await database.withContext(comoEmpresa(empresa), (db) =>
        db.query(`delete from app.profiles where company_id = $1`, [empresa]),
      );
    }
    // Os uploads e os membros espelhados saem em cascata / ficam sem empresa ao apagar as empresas.
    await database.withContext(platform, (db) =>
      db.query(`delete from app.companies where id in ($1, $2)`, [A, B]),
    );
  }

  beforeAll(async () => {
    accounts = testAccounts(env);
    if (!accounts) throw new Error('Sem canal administrativo: o teste devia ter sido saltado.');
    await cleanupRows();
    memberA = await accounts.create(`iso-a-${Date.now()}@exemplo.test`);
    memberB = await accounts.create(`iso-b-${Date.now()}@exemplo.test`);
    await database.withContext(platform, async (db) => {
      await db.query(`insert into app.companies (id, name, contact_email) values ($1, 'ISO A', 'a@exemplo.test'), ($2, 'ISO B', 'b@exemplo.test')`, [A, B]);
      // (os perfis entram a seguir, no contexto de cada organização)
      await db.query(
        `insert into app.users (id, email, role, company_id, status) values
           ($1, 'iso-a@exemplo.test', 'company_editor', $3, 'active'), ($2, 'iso-b@exemplo.test', 'company_editor', $4, 'active')`,
        [memberA, memberB, A, B],
      );
    });
    await database.withContext(comoEmpresa(A), (db) =>
      db.query(`insert into app.profiles (id, company_id, slug, display_name) values ('p_iso_a', $1, 'iso-perfil-a', 'Perfil A')`, [A]),
    );
    await database.withContext(comoEmpresa(B), (db) =>
      db.query(`insert into app.profiles (id, company_id, slug, display_name) values ('p_iso_b', $1, 'iso-perfil-b', 'Perfil B')`, [B]),
    );
    await database.withContext(platform, async (db) => {
      await db.query(`insert into app.cards (id, company_id, label, token, status, profile_id) values
        ('c_iso_a', $1, 'Cartão A', 'IsoCardAAAAAAAAAAAAAAA', 'active', 'p_iso_a'),
        ('c_iso_b', $2, 'Cartão B', 'IsoCardBBBBBBBBBBBBBBB', 'active', 'p_iso_b')`, [A, B]);
      await db.query(`insert into app.analytics_events (company_id, card_id, profile_id, type) values ($1, 'c_iso_b', 'p_iso_b', 'view')`, [B]);
      await db.query(
        `insert into app.uploads (id, company_id, user_id, purpose, content_type, size, status, public_path) values
           ('f_iso_b_ready', $1, $2, 'profile_photo', 'image/webp', 100, 'ready', 'profile_photo/iso-b.webp'),
           ('f_iso_b_pending', $1, $2, 'profile_photo', 'image/jpeg', 100, 'pending', null)`,
        [B, adminB.id],
      );
    });
    await database.withContext(comoEmpresa(B), (db) =>
      db.query(
        `insert into app.contact_shares (company_id, profile_id, sender_user_id, channel, recipient_phone, recipient_masked)
         values ($1, 'p_iso_b', $2, 'whatsapp', '+258841234567', '+258 ••• •• 67')`,
        [B, memberB],
      ),
    );
  });

  afterAll(async () => {
    await cleanupRows();
    await accounts?.cleanup();
    await database.onModuleDestroy();
  });

  describe('RLS sozinha (consultas sem filtro por empresa)', () => {
    it.each(TENANT_TABLES)('%s: no contexto da empresa A não aparece nenhuma linha de outra empresa', async (table, column) => {
      const visible = await database.withContext(contextA, (db) =>
        db.query<{ n: number }>(`select count(*)::int as n from app.${table} where ${column} is distinct from $1`, [A]),
      );
      expect(visible.rows[0]?.n).toBe(0);
    });

    it('a empresa B existe mesmo (o zero acima não é por falta de dados)', async () => {
      // Os dados de operação conta-os o operador da plataforma; os dados privados do cliente conta-os a
      // própria organização, porque desde a 0013 (ADR-0036) o operador não lhes chega — e é essa a regra que
      // o pedido de evolução exige: «não deve possuir acesso indiscriminado aos dados privados dos clientes».
      const operacao = await database.withContext(platform, (db) =>
        db.query<{ t: string; n: number }>(
          `select 'cards' t, count(*)::int n from app.cards where company_id = $1
           union all select 'users', count(*)::int from app.users where company_id = $1
           union all select 'uploads', count(*)::int from app.uploads where company_id = $1`,
          [B],
        ),
      );
      const privados = await database.withContext(comoEmpresa(B), (db) =>
        db.query<{ t: string; n: number }>(
          `select 'profiles' t, count(*)::int n from app.profiles where company_id = $1
           union all select 'contact_shares', count(*)::int from app.contact_shares where company_id = $1`,
          [B],
        ),
      );
      expect([...operacao.rows, ...privados.rows].every((row) => row.n > 0)).toBe(true);
    });

    it('escritas da empresa A sobre linhas da B não afetam nada; inserir na B é recusado', async () => {
      const affected = await database.withContext(contextA, async (db) => [
        (await db.query(`update app.profiles set display_name = 'invadido' where id = 'p_iso_b'`)).rowCount,
        (await db.query(`update app.cards set status = 'blocked' where id = 'c_iso_b'`)).rowCount,
        (await db.query(`delete from app.cards where id = 'c_iso_b'`)).rowCount,
        (await db.query(`update app.users set role = 'company_admin' where id = $1`, [memberB])).rowCount,
        (await db.query(`update app.companies set name = 'invadido' where id = $1`, [B])).rowCount,
        (await db.query(`update app.uploads set status = 'consumed' where id = 'f_iso_b_ready'`)).rowCount,
      ]);
      expect(affected).toEqual([0, 0, 0, 0, 0, 0]);

      await expect(
        database.withContext(contextA, (db) =>
          db.query(`insert into app.profiles (id, company_id, slug, display_name) values ('p_iso_x', $1, 'iso-x', 'X')`, [B]),
        ),
      ).rejects.toThrow(/row-level security/);
      // Criar empresas é só do platform_admin, mesmo dentro de uma empresa.
      await expect(
        database.withContext(contextA, (db) => db.query(`insert into app.companies (id, name, contact_email) values ('co_iso_x', 'X', 'x@exemplo.test')`)),
      ).rejects.toThrow(/row-level security/);

      // Lido no contexto da própria B: o operador da plataforma já não alcança `app.profiles`.
      const intact = await database.withContext(comoEmpresa(B), (db) =>
        db.query<{ name: string; status: string }>(
          `select p.display_name as name, c.status from app.profiles p join app.cards c on c.profile_id = p.id where p.id = 'p_iso_b'`,
        ),
      );
      expect(intact.rows[0]).toEqual({ name: 'Perfil B', status: 'active' });
    });
  });

  describe('membros', () => {
    it('a empresa A só lista os seus membros', async () => {
      const list = await members.list(req(adminA));
      expect(list.items.map((member) => member.id)).toEqual([memberA]);
    });

    it('mudar o papel ou remover um membro da B dá 404, sem tocar no Supabase Auth', async () => {
      await expect(members.changeRole(memberB, { role: 'company_admin' }, req(adminA))).rejects.toBeInstanceOf(NotFoundException);
      await expect(members.remove(memberB, req(adminA))).rejects.toBeInstanceOf(NotFoundException);
      expect(supabaseAdmin.setRole).not.toHaveBeenCalled();
      expect(supabaseAdmin.deleteUser).not.toHaveBeenCalled();
    });

    it('repor o MFA de um membro da B dá 404 sem tocar no Supabase; na própria empresa a posse passa', async () => {
      await expect(members.resetMemberMfa(memberB, req(adminA))).rejects.toBeInstanceOf(NotFoundException);
      expect(supabaseAdmin.listMfaFactors).not.toHaveBeenCalled();
      expect(supabaseAdmin.deleteMfaFactor).not.toHaveBeenCalled();

      // Na própria empresa o pedido passa a verificação de posse: só falha porque a conta de teste não tem MFA.
      await expect(members.resetMemberMfa(memberA, req(adminA))).rejects.toMatchObject({
        response: { error: { code: 'mfa_not_enabled' } },
      });
      expect(supabaseAdmin.listMfaFactors).toHaveBeenCalledWith(memberA);
    });

    it('o mesmo pedido na própria empresa funciona (o 404 acima não é um erro geral)', async () => {
      const updated = await members.changeRole(memberA, { role: 'profile_owner' }, req(adminA));
      expect(updated).toMatchObject({ id: memberA, role: 'profile_owner' });
      expect(supabaseAdmin.setRole).toHaveBeenCalledWith(memberA, 'profile_owner', A);
    });
  });

  describe('empresas', () => {
    it('um company_admin não lê nem altera empresas, nem a sua nem as outras (403 pelo papel)', async () => {
      await expect(companies.list(req(adminA))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(companies.get(B, req(adminA))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(companies.update(B, { name: 'invadido' }, req(adminA))).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('uploads', () => {
    it('a empresa A não envia para um pedido da B (404) nem consome um ficheiro da B (422, como um id desconhecido)', async () => {
      await expect(uploads.receive(adminA, 'f_iso_b_pending', new Uint8Array(100), 'image/jpeg')).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        database.withContext(contextA, (db) => uploads.consume(db, adminA, 'f_iso_b_ready', 'profile_photo')),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      // Mesmo com o id do dono, fora do contexto da B a RLS não deixa ver a linha.
      await expect(
        database.withContext(contextA, (db) => uploads.consume(db, adminB, 'f_iso_b_ready', 'profile_photo')),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      const own = await database.withContext({ companyId: B, isPlatformAdmin: false }, (db) =>
        uploads.consume(db, adminB, 'f_iso_b_ready', 'profile_photo'),
      );
      expect(own).toMatch(/\/public-images\/profile_photo\/iso-b\.webp$/);
    });
  });
});
