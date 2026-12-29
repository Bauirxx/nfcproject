// Membros das empresas: convites, papéis e remoção (CLAUDE.md, regras 1 e 2; ADR-0017).
// A conta vive no Supabase Auth (papel e empresa no app_metadata) e é espelhada em `app.users` (RLS por empresa).
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MemberRole } from '@nfc-business/shared/constants';
import type { Member } from '@nfc-business/shared/schemas';
import { ENV, type Env } from '../config/env';
import type { Queryable } from '../database/database.service';
import { SupabaseAdminService } from '../supabase/supabase-admin.service';

export interface MemberRow {
  id: string;
  name: string | null;
  email: string;
  role: MemberRole;
  status: 'active' | 'invited';
  created_at: Date;
}

export const MEMBER_SELECT = `select id::text as id, name, email, role, status, created_at from app.users`;

export function toMember(row: MemberRow): Member {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    createdAt: row.created_at.toISOString(),
  };
}

@Injectable()
export class MembersService {
  private readonly logger = new Logger('Members');
  private readonly inviteRedirect: string | null;

  constructor(
    @Inject(SupabaseAdminService) private readonly admin: SupabaseAdminService,
    @Inject(ENV) env: Env,
  ) {
    this.inviteRedirect = env.PUBLIC_APP_URL ? `${env.PUBLIC_APP_URL}/convite` : null;
  }

  /**
   * Numa organização `individual` há exatamente um membro: o próprio particular (T-BE-24). Verifica-se no
   * servidor, dentro da transação do convite, e não no frontend — o `kind` e a contagem vêm da base de dados.
   *
   * A organização é lida pela RLS: a `companies_read` deixa o administrador ler a sua própria empresa. Se a
   * linha não aparecer (apagada, ou fora do contexto), é 404, o mesmo que qualquer outro recurso alheio.
   */
  async assertCanInvite(db: Queryable, companyId: string): Promise<void> {
    const result = await db.query<{ kind: string; members: number }>(
      `select c.kind, (select count(*)::int from app.users u where u.company_id = c.id) as members
         from app.companies c where c.id = $1`,
      [companyId],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    if (row.kind === 'individual' && row.members >= 1) {
      throw new ConflictException({ error: { code: 'individual_single_member' } });
    }
  }

  /**
   * Convida e espelha em `app.users` (estado `invited`) dentro da transação do chamador. Se a escrita na base de
   * dados falhar depois do convite, a conta criada é removida para não ficar órfã.
   */
  async invite(db: Queryable, email: string, role: MemberRole, companyId: string): Promise<Member> {
    const normalized = email.trim().toLowerCase();
    const result = await this.admin.invite(normalized, role, companyId, this.inviteRedirect);
    if (result.status === 'already_exists') throw new ConflictException({ error: { code: 'already_member' } });
    try {
      const inserted = await db.query<MemberRow>(
        `insert into app.users (id, email, role, company_id, status) values ($1, $2, $3, $4, 'invited')
         returning id::text as id, name, email, role, status, created_at`,
        [result.userId, normalized, role, companyId],
      );
      return toMember(inserted.rows[0]!);
    } catch (error) {
      this.logger.error(`Falha a espelhar o convite; a remover a conta criada: ${error instanceof Error ? error.message : 'erro'}`);
      await this.admin.deleteUser(result.userId).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Reenvia o convite a um membro que ainda não o aceitou (T-BE-41). Um convite que se perdeu, que caiu no
   * spam ou que aterrou no endereço errado por causa do Site URL do Supabase deixava a conta num beco: não
   * havia forma de repetir o email, e convidar outra vez o mesmo endereço dava 409 `already_member`.
   *
   * Quem já tem a conta ativa **não** é reconvidado: o convite é um link de uso único para definir a
   * palavra-passe, e reemiti-lo a uma conta em uso seria um caminho de reposição sem as defesas da
   * recuperação (regra 1). Quem já entrou usa a recuperação de palavra-passe.
   *
   * Devolve o membro tal como está: o reenvio não muda papel, empresa nem estado.
   */
  async resendInvite(db: Queryable, companyId: string, id: string): Promise<Member> {
    const row = await this.memberOr404(db, companyId, id);
    if (row.status !== 'invited') throw new ConflictException({ error: { code: 'member_already_active' } });
    const result = await this.admin.resendInvite(row.email, this.inviteRedirect);
    if (result.status === 'already_active') throw new ConflictException({ error: { code: 'member_already_active' } });
    if (result.status === 'too_soon') throw new ConflictException({ error: { code: 'invite_too_soon' } });
    return toMember(row);
  }

  /**
   * Reenvia o convite aos administradores de uma empresa que ainda não o aceitaram (T-BE-41). É o caminho do
   * `platform_admin`, que cria o cliente e convida o primeiro administrador dele mas **não** gere listas de
   * membros: por isso recebe só a contagem do que foi reenviado, e nunca a lista de quem são.
   *
   * Zero por reenviar é 409 e não 204: um 204 aqui dizia «feito» a quem não enviou email nenhum.
   */
  async resendCompanyAdminInvites(db: Queryable, companyId: string): Promise<number> {
    const result = await db.query<{ email: string }>(
      `select email from app.users where company_id = $1 and role = 'company_admin' and status = 'invited'
        order by created_at`,
      [companyId],
    );
    if (result.rows.length === 0) throw new ConflictException({ error: { code: 'no_pending_invites' } });
    let enviados = 0;
    let demasiadoCedo = false;
    for (const row of result.rows) {
      const sent = await this.admin.resendInvite(row.email, this.inviteRedirect);
      if (sent.status === 'sent') enviados += 1;
      if (sent.status === 'too_soon') demasiadoCedo = true;
    }
    // Nenhum enviado e pelo menos um travado pelo limite do Supabase: é essa a razão, e diz-se.
    if (enviados === 0 && demasiadoCedo) throw new ConflictException({ error: { code: 'invite_too_soon' } });
    if (enviados === 0) throw new ConflictException({ error: { code: 'member_already_active' } });
    return enviados;
  }

  /**
   * Apaga os fatores MFA verificados do utilizador (ADR-0023). O Supabase termina todas as sessões ativas ao
   * apagar um fator verificado; além disso, um papel que exige MFA fica obrigado a configurá-lo no próximo
   * login (`mfaSetupRequired` no guard). Sem nenhum fator verificado não há nada a repor: 409.
   */
  async resetMfa(userId: string): Promise<void> {
    const factors = await this.admin.listMfaFactors(userId);
    const verified = factors.filter((factor) => factor.status === 'verified');
    if (verified.length === 0) throw new ConflictException({ error: { code: 'mfa_not_enabled' } });
    for (const factor of verified) await this.admin.deleteMfaFactor(userId, factor.id);
  }

  /** Membro da empresa da sessão; qualquer outro utilizador dá 404 (regra 2). */
  async memberOr404(db: Queryable, companyId: string, id: string): Promise<MemberRow> {
    const result = await db.query<MemberRow>(`${MEMBER_SELECT} where id::text = $1 and company_id = $2 for update`, [
      id,
      companyId,
    ]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    return row;
  }
}
