// Autorização por papel (RBAC, CLAUDE.md regra 2) ∩ serviços contratados (T-BE-25), e contexto RLS a partir
// da sessão, nunca do cliente.
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { can, PERMISSION_SERVICE, permissionsOfRole, type Permission } from '@nfc-business/shared/permissions';
import type { DbContext } from '../database/database.service';
import type { AuthedRequest } from './auth.guard';
import type { SessionUser } from './session-user';

/**
 * Utilizador da sessão com a permissão pedida; senão 403 (ou 401 sem sessão).
 *
 * Este é o único sítio onde a interseção papel ∩ serviços é decidida, e corre em todos os endpoints
 * autenticados. Os serviços vêm da sessão, lidos da base de dados pelo `SessionService`.
 *
 * O código de erro distingue as duas recusas: `forbidden` quando o papel não chega, e
 * `service_not_contracted` quando chega mas a organização não contratou o serviço — a interface precisa de
 * dizer coisas diferentes, e nenhuma das duas revela dados de outra organização.
 */
export function requirePermission(req: AuthedRequest, permission: Permission): SessionUser {
  const user = req.user;
  if (!user) throw new UnauthorizedException({ error: { code: 'unauthenticated' } });
  if (can(user, permission)) return user;
  // Só se fala do serviço quando é ele que falta: se o papel já não concede a permissão, a recusa é do
  // papel, e dizer o contrário mandava a interface explicar um contrato que não é o problema.
  const service = PERMISSION_SERVICE[permission];
  const missingService =
    permissionsOfRole(user.role).includes(permission) && service !== null && !user.services.includes(service);
  throw new ForbiddenException({ error: { code: missingService ? 'service_not_contracted' : 'forbidden' } });
}

/**
 * A empresa da sessão (regra 2), ou 403. Sem empresa — o `platform_admin` — não há recursos de cliente a
 * gerir. Vive aqui, com o resto da autorização, e não repetido em cada controlador: três cópias de uma
 * verificação de acesso são três sítios onde ela pode divergir.
 */
export function requireCompany(user: SessionUser): string {
  if (!user.companyId) throw new ForbiddenException({ error: { code: 'forbidden' } });
  return user.companyId;
}

/** Contexto RLS da sessão: a empresa e o papel vêm sempre da sessão no servidor. */
export function dbContextOf(user: SessionUser): DbContext {
  return { companyId: user.companyId, isPlatformAdmin: user.role === 'platform_admin' };
}

/** Autor das entradas de auditoria a partir da sessão. */
export function auditActorOf(user: SessionUser) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    companyId: user.companyId,
    isPlatformAdmin: user.role === 'platform_admin',
  };
}
