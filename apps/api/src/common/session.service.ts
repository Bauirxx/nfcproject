import { Inject, Injectable, Logger } from '@nestjs/common';
import { MFA_REQUIRED_ROLES, ROLES, SERVICES, type Role, type Service } from '@nfc-business/shared/constants';
import type { Request } from 'express';
import { DatabaseService } from '../database/database.service';
import { readAal, SupabaseAuthService } from '../supabase/supabase-auth.service';
import type { AuthAssurance, AuthIdentity, ResolvedSession, SessionUser } from './session-user';

const ROLE_SET = new Set<string>(ROLES);
const SERVICE_SET = new Set<string>(SERVICES);

/** Linha de `app.users` lida pela auto-leitura da regra 2 (ADR-0027, fase B). */
interface UserMirror {
  role: Role;
  companyId: string | null;
  /** Nome escrito no espelho (gerido pelo convite/perfil). Pode faltar: o nome do Supabase é o recurso. */
  name: string | null;
  /** Estado da empresa (nulo para `platform_admin`); `inactive` corta a sessão. */
  companyStatus: 'active' | 'inactive' | null;
}

export type { ResolvedSession, SessionUser } from './session-user';

/** Cookie HttpOnly com o access token (CLAUDE.md, regra 1). */
export const ACCESS_TOKEN_COOKIE = 'nfc_access';

/** Lê um cookie do cabeçalho `Cookie` sem depender de middleware de cookies. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

@Injectable()
export class SessionService {
  private readonly logger = new Logger('Session');

  constructor(
    @Inject(SupabaseAuthService) private readonly supabaseAuth: SupabaseAuthService,
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  /** Access token do cookie do pedido, se existir. */
  accessToken(request: Request): string | null {
    return readCookie(request.headers.cookie, ACCESS_TOKEN_COOKIE);
  }

  /** Sessão completa a partir do cookie, ou `null` se não houver sessão válida. */
  async resolve(request: Request): Promise<ResolvedSession | null> {
    const token = this.accessToken(request);
    if (!token) return null;
    const identity = await this.supabaseAuth.getUser(token);
    if (!identity) return null;
    return this.toSession(identity, readAal(token));
  }

  /** Utilizador da sessão para o cliente: `null` sem sessão ou com o segundo fator por verificar. */
  async getUser(request: Request): Promise<SessionUser | null> {
    const session = await this.resolve(request);
    return session && !session.mfaPending ? session.user : null;
  }

  /**
   * Completa a identidade com o papel e a empresa de `app.users` (ADR-0027, fase B) e o estado do MFA.
   * Devolve `null` se o utilizador não tiver linha em `app.users` — negar por defeito (regra 2): o
   * `app_metadata` é só um espelho, a fonte da verdade é o espelho no schema da aplicação. Também
   * nega quando a empresa está `inactive` (T-BE-21), exceto para `platform_admin` (sem empresa).
   */
  async toSession(identity: AuthIdentity, aal: AuthAssurance): Promise<ResolvedSession | null> {
    const mirror = await this.readMirror(identity.id);
    if (!mirror) return null;
    if (mirror.role !== 'platform_admin' && mirror.companyStatus !== 'active') return null;
    const mfaRequired = MFA_REQUIRED_ROLES.includes(mirror.role);
    const company = await this.companyContext(mirror.companyId, identity.id);
    const user: SessionUser = {
      id: identity.id,
      name: mirror.name && mirror.name.trim() !== '' ? mirror.name : identity.name,
      email: identity.email,
      role: mirror.role,
      companyId: mirror.companyId,
      companyName: company.name,
      services: company.services,
      mfaEnabled: identity.mfaEnabled,
      mfaRequired,
    };
    return {
      user,
      aal,
      mfaPending: identity.mfaEnabled && aal !== 'aal2',
      mfaSetupRequired: mfaRequired && !identity.mfaEnabled,
    };
  }

  /**
   * Lê a linha do próprio utilizador em `app.users` pela política `users_self_read` (ADR-0027), com
   * `app.user_id` posto na transação a partir do `sub` do token já validado. Sem base de dados ou com erro,
   * devolve `null`: o caminho crítico de autenticação da plataforma nunca é silenciado por falha de rede.
   */
  private async readMirror(userId: string): Promise<UserMirror | null> {
    if (!this.database.configured) return null;
    try {
      return await this.database.withContext({ companyId: null, userId, isPlatformAdmin: false }, async (db) => {
        const result = await db.query<{
          role: string;
          company_id: string | null;
          name: string | null;
          company_status: string | null;
        }>(
          `select u.role, u.company_id, u.name, c.status as company_status
             from app.users u
             left join app.companies c on c.id = u.company_id
            where u.id::text = $1`,
          [userId],
        );
        const row = result.rows[0];
        if (!row || !ROLE_SET.has(row.role)) return null;
        const companyStatus =
          row.company_status === 'active' || row.company_status === 'inactive' ? row.company_status : null;
        return { role: row.role as Role, companyId: row.company_id, name: row.name, companyStatus };
      });
    } catch (error) {
      this.logger.warn(`Falha a ler o espelho de app.users: ${error instanceof Error ? error.message : 'erro'}`);
      return null;
    }
  }

  /**
   * Nome e serviços contratados da organização da sessão, lidos com o contexto RLS dessa organização (e com
   * o `app.user_id`, para a RLS mais permissiva quando necessário). Vai tudo na mesma consulta: os serviços
   * decidem permissões (T-BE-25) e não devem ter um modo de falha diferente do resto da sessão.
   *
   * Sem base de dados ou em erro: sem nome e **sem serviços**. É negar por defeito (regra 2) — com a
   * permissão efetiva a ser papel ∩ serviços, uma leitura falhada tira acesso em vez de o dar. O
   * `platform_admin` não é afetado: não tem organização e nenhuma permissão dele depende de um serviço.
   */
  private async companyContext(
    companyId: string | null,
    userId: string,
  ): Promise<{ name: string | null; services: Service[] }> {
    if (!companyId || !this.database.configured) return { name: null, services: [] };
    try {
      return await this.database.withContext({ companyId, userId, isPlatformAdmin: false }, async (db) => {
        const result = await db.query<{ name: string; services: string[] | null }>(
          `select c.name,
                  coalesce(array_agg(cs.service) filter (where cs.service is not null), '{}') as services
             from app.companies c
             left join app.company_services cs on cs.company_id = c.id
            where c.id = $1
            group by c.name`,
          [companyId],
        );
        const row = result.rows[0];
        if (!row) return { name: null, services: [] };
        // Um serviço que a base de dados tenha e o código não conheça é ignorado: a interseção só pode usar
        // serviços que existam nesta versão do código.
        const services = (row.services ?? []).filter((service): service is Service => SERVICE_SET.has(service));
        return { name: row.name, services };
      });
    } catch (error) {
      this.logger.warn(`Falha a ler a organização da sessão: ${error instanceof Error ? error.message : 'erro'}`);
      return { name: null, services: [] };
    }
  }
}
