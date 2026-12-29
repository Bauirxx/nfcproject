import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  adminMfaResetRequestSchema,
  memberInviteRequestSchema,
  memberUpdateRequestSchema,
  type AdminMfaResetRequest,
  type Member,
  type MemberInviteRequest,
  type MemberList,
  type MemberUpdateRequest,
} from '@nfc-business/shared/schemas';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import type { SessionUser } from '../common/session-user';
import { enforceRateLimit, FixedWindowRateLimiter } from '../common/rate-limiter';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService } from '../database/database.service';
import { SupabaseAdminService } from '../supabase/supabase-admin.service';
import { MEMBER_SELECT, MembersService, toMember, type MemberRow } from './members.service';

/**
 * Reenvios de convite por hora (T-BE-41). Dois limites, porque protegem coisas diferentes: o primeiro é por
 * membro, para o mesmo endereço não ser inundado; o segundo é por empresa, para um administrador não
 * transformar a plataforma num enviador de spam através dos endereços que ele próprio escolhe. O limite do
 * Supabase entre dois emails para o mesmo endereço continua a valer por cima destes.
 */
export const RESENDS_PER_MEMBER_PER_HOUR = 3;
export const RESENDS_PER_COMPANY_PER_HOUR = 10;

function requireCompany(user: SessionUser): string {
  if (!user.companyId) throw new ForbiddenException({ error: { code: 'forbidden' } });
  return user.companyId;
}

/**
 * Membros da empresa da sessão (company_admin, `members.manage`). O próprio não muda o seu papel nem se remove,
 * para nunca ficar uma empresa sem administrador.
 */
@Controller('members')
export class MembersController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(MembersService) private readonly members: MembersService,
    @Inject(SupabaseAdminService) private readonly admin: SupabaseAdminService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private readonly resendPerMember = new FixedWindowRateLimiter(RESENDS_PER_MEMBER_PER_HOUR, 3_600_000);
  private readonly resendPerCompany = new FixedWindowRateLimiter(RESENDS_PER_COMPANY_PER_HOUR, 3_600_000);

  @Get()
  async list(@Req() req: AuthedRequest): Promise<MemberList> {
    const user = requirePermission(req, 'members.manage');
    const companyId = requireCompany(user);
    const rows = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<MemberRow>(`${MEMBER_SELECT} where company_id = $1 order by created_at, email`, [
        companyId,
      ]);
      return result.rows;
    });
    return { items: rows.map(toMember) };
  }

  @Post()
  async invite(
    @Body(new ZodValidationPipe(memberInviteRequestSchema)) body: MemberInviteRequest,
    @Req() req: AuthedRequest,
  ): Promise<Member> {
    const user = requirePermission(req, 'members.manage');
    const companyId = requireCompany(user);
    const member = await this.database.withContext(dbContextOf(user), async (db) => {
      // Um particular é uma organização de um: o segundo convite é recusado (T-BE-24).
      await this.members.assertCanInvite(db, companyId);
      return this.members.invite(db, body.email, body.role, companyId);
    });
    await this.audit.record({ action: 'member.invited', actor: auditActorOf(user), target: member.email });
    return member;
  }

  /**
   * Reenvia o convite a um membro que ainda não o aceitou (T-BE-41). O caminho é `:id/invite` e não um
   * segundo `POST /api/members`, porque o alvo é um membro que já existe: convidar outra vez o mesmo
   * endereço dava 409 `already_member`, que é exatamente o beco que esta tarefa fecha.
   *
   * Devolve o membro (inalterado) em vez de 204, para o painel poder confirmar o estado sem outra leitura.
   */
  @Post(':id/invite')
  @HttpCode(200)
  async resendInvite(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Member> {
    const user = requirePermission(req, 'members.manage');
    const companyId = requireCompany(user);
    enforceRateLimit(this.resendPerMember, `member:${id}`, res);
    enforceRateLimit(this.resendPerCompany, `company:${companyId}`, res);
    const member = await this.database.withContext(dbContextOf(user), (db) =>
      this.members.resendInvite(db, companyId, id),
    );
    await this.audit.record({
      action: 'member.invited',
      actor: auditActorOf(user),
      target: member.email,
      // Sem ação nova no `audit_logs`: a lista de ações é fechada e acrescentar uma obrigaria a uma
      // migração e a aplicá-la em produção **antes** deste código. O `resent` distingue-as na mesma.
      metadata: { resent: true },
    });
    return member;
  }

  @Patch(':id')
  async changeRole(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(memberUpdateRequestSchema)) body: MemberUpdateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Member> {
    const user = requirePermission(req, 'members.manage');
    const companyId = requireCompany(user);
    const member = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.members.memberOr404(db, companyId, id);
      if (current.id === user.id) throw new ConflictException({ error: { code: 'cannot_change_self' } });
      // Primeiro no Supabase (é o que vale na sessão); depois o espelho, na mesma transação.
      await this.admin.setRole(current.id, body.role, companyId);
      const updated = await db.query<MemberRow>(
        `update app.users set role = $3 where id::text = $1 and company_id = $2
         returning id::text as id, name, email, role, status, created_at`,
        [id, companyId, body.role],
      );
      return toMember(updated.rows[0]!);
    });
    await this.audit.record({ action: 'member.role_changed', actor: auditActorOf(user), target: member.email });
    return member;
  }

  /**
   * Reposição do MFA de um administrador de empresa, por email (platform_admin, ADR-0023). Vai por email porque
   * o platform_admin não vê as listas de membros; só `company_admin` é alvo, porque para os outros papéis é o
   * administrador da empresa que repõe. O caminho não tem `:id`, por isso não colide com `:id/mfa-reset`.
   */
  @Post('admin-mfa-reset')
  @HttpCode(204)
  async resetAdminMfa(
    @Body(new ZodValidationPipe(adminMfaResetRequestSchema)) body: AdminMfaResetRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const user = requirePermission(req, 'companies.resetAdminMfa');
    const email = body.email.trim().toLowerCase();
    const target = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<{ id: string; email: string }>(
        `select id::text as id, email from app.users where lower(email) = $1 and role = 'company_admin'`,
        [email],
      );
      const row = result.rows[0];
      // Email desconhecido ou de um papel que não é administrador: a mesma resposta, sem dizer qual.
      if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
      return row;
    });
    await this.members.resetMfa(target.id);
    await this.audit.record({ action: 'member.mfa_reset', actor: auditActorOf(user), target: target.email });
  }

  /**
   * Reposição do MFA de um membro da empresa da sessão (company_admin, ADR-0023). O próprio não se repõe: se
   * perder o segundo fator, é o platform_admin que o repõe.
   */
  @Post(':id/mfa-reset')
  @HttpCode(204)
  async resetMemberMfa(@Param('id') id: string, @Req() req: AuthedRequest): Promise<void> {
    const user = requirePermission(req, 'members.resetMfa');
    const companyId = requireCompany(user);
    const target = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.members.memberOr404(db, companyId, id);
      if (current.id === user.id) throw new ConflictException({ error: { code: 'cannot_change_self' } });
      return current;
    });
    // Fora da transação: é uma chamada de rede ao Supabase e não queremos a linha bloqueada à espera.
    await this.members.resetMfa(target.id);
    await this.audit.record({ action: 'member.mfa_reset', actor: auditActorOf(user), target: target.email });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: AuthedRequest): Promise<void> {
    const user = requirePermission(req, 'members.manage');
    const companyId = requireCompany(user);
    const email = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.members.memberOr404(db, companyId, id);
      if (current.id === user.id) throw new ConflictException({ error: { code: 'cannot_change_self' } });
      // Os perfis do membro ficam sem dono (on delete set null) e as sessões terminam com a conta.
      await this.admin.deleteUser(current.id);
      return current.email;
    });
    await this.audit.record({ action: 'member.removed', actor: auditActorOf(user), target: email });
  }
}
