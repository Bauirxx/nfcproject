// Regras de domínio partilhadas pelos handlers da API simulada.
import type { AuditAction, MemberRole, Service } from '@nfc-business/shared/constants';
import { requiresMfa, type AccessContext } from '@nfc-business/shared/permissions';
import type { SessionUser } from '@nfc-business/shared/schemas';
import { nextId, randomToken, type DbCard, type DbUser, type MockDb } from './db';

/** Validade do access token (CLAUDE.md, regra 1). */
export const ACCESS_TOKEN_TTL = 15 * 60_000;

export function isoNow(): string {
  return new Date().toISOString();
}

/** Data civil local `AAAA-MM-DD`, a mesma que a interface usa nos intervalos das estatísticas. */
export function civilDate(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function companyName(db: MockDb, companyId: string | null): string | null {
  if (companyId === null) return null;
  return db.companies.find((company) => company.id === companyId)?.name ?? null;
}

/**
 * Serviços contratados pela organização (T-BE-25). Sem organização — o `platform_admin` — a lista é vazia,
 * como no backend: nenhuma permissão dele depende de um serviço.
 */
export function servicesOf(db: MockDb, companyId: string | null): Service[] {
  if (companyId === null) return [];
  return db.companies.find((company) => company.id === companyId)?.services ?? [];
}

/** Contexto de decisão de permissões: papel da sessão e serviços da organização dela. */
export function accessOf(db: MockDb, user: DbUser): AccessContext {
  return { role: user.role, services: servicesOf(db, user.companyId) };
}

export function toSessionUser(db: MockDb, user: DbUser): SessionUser {
  return {
    id: user.id,
    name: user.name ?? user.email,
    email: user.email,
    role: user.role,
    companyId: user.companyId,
    companyName: companyName(db, user.companyId),
    services: servicesOf(db, user.companyId),
    mfaEnabled: user.totpSecret !== null,
    mfaRequired: requiresMfa(user.role),
  };
}

/** Acrescenta uma entrada à auditoria, que fica ordenada da mais recente para a mais antiga. */
export function recordAudit(
  db: MockDb,
  actor: DbUser,
  action: AuditAction,
  target: string | null = null,
  companyId: string | null = actor.companyId,
): void {
  db.audit.unshift({
    id: nextId('a'),
    action,
    actorName: actor.name ?? actor.email,
    actorEmail: actor.email,
    target,
    companyId,
    createdAt: isoNow(),
  });
}

/** Métricas das estatísticas (CLAUDE.md, regra 6): os cliques juntam WhatsApp e email. */
export type Metric = 'views' | 'clicks' | 'vcfDownloads' | 'contactsSent' | 'leads';

export function counterKey(cardId: string, date: string, metric: Metric): string {
  return `${cardId}|${date}|${metric}`;
}

/** Regista um evento nas estatísticas do cartão, no dia civil local. */
export function bumpCounter(db: MockDb, cardId: string, metric: Metric, date: string = civilDate()): void {
  const key = counterKey(cardId, date, metric);
  db.counters[key] = (db.counters[key] ?? 0) + 1;
}

/** Cartão ativo usado nos links de partilha de um perfil. */
export function activeCardOf(db: MockDb, profileId: string): DbCard | undefined {
  return db.cards.find((card) => card.profileId === profileId && card.status === 'active');
}

/** Resumo do dispositivo, como o backend o devolveria: «Chrome em Android». */
export function describeDevice(userAgent: string): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : 'Browser';
  const system = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad/.test(userAgent)
      ? 'iPhone'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  return system ? `${browser} em ${system}` : browser;
}

/** Cria a sessão: novos «cookies» e novo token CSRF. */
export function startSession(db: MockDb, user: DbUser): void {
  const now = isoNow();
  const session = {
    id: nextId('s'),
    userId: user.id,
    device: describeDevice(navigator.userAgent),
    createdAt: now,
    lastSeenAt: now,
  };
  db.sessions.push(session);
  db.cookies = { sessionId: session.id, accessExpiresAt: Date.now() + ACCESS_TOKEN_TTL, mfaPendingUserId: null };
  db.csrfToken = randomToken(24);
  recordAudit(db, user, 'auth.login');
}

/** Termina a sessão deste browser (logout): remove-a da lista, limpa os «cookies» e muda o token CSRF. */
export function endCurrentSession(db: MockDb): void {
  const current = db.cookies.sessionId;
  if (current !== null) db.sessions = db.sessions.filter((session) => session.id !== current);
  db.cookies = { sessionId: null, accessExpiresAt: 0, mfaPendingUserId: null };
  db.csrfToken = randomToken(24);
}

/** Termina as sessões de um utilizador; `exceptSessionId` mantém uma (por exemplo, a atual). */
export function endSessions(db: MockDb, userId: string, exceptSessionId: string | null = null): void {
  db.sessions = db.sessions.filter((session) => session.userId !== userId || session.id === exceptSessionId);
  const current = db.cookies.sessionId;
  if (current !== null && !db.sessions.some((session) => session.id === current)) endCurrentSession(db);
}

/** Validade de um convite. */
export const INVITE_TTL_MS = 7 * 24 * 3_600_000;

/** Já existe uma conta com este email, em qualquer empresa: os emails são únicos na plataforma. */
export function emailTaken(db: MockDb, email: string): boolean {
  return db.users.some((user) => user.email === email);
}

/** Cria a conta convidada e o link de convite (o email não é simulado). A conta só fica ativa em `invite/accept`. */
/**
 * Reemite o link de convite de quem ainda não o aceitou (T-BE-41). O link antigo deixa de servir, como no
 * Supabase: um convite é de uso único e reenviar gera outro.
 */
export function reissueInvite(db: MockDb, userId: string): void {
  for (const [token, entry] of Object.entries(db.inviteTokens)) {
    if (entry.userId === userId) delete db.inviteTokens[token];
  }
  db.inviteTokens[randomToken(24)] = {
    userId,
    expiresAt: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
  };
}

export function inviteUser(db: MockDb, email: string, role: MemberRole, companyId: string): DbUser & { role: MemberRole } {
  const user: DbUser & { role: MemberRole } = {
    id: nextId('u'),
    name: null,
    email,
    password: null,
    role,
    companyId,
    status: 'invited',
    totpSecret: null,
    pendingTotpSecret: null,
    createdAt: isoNow(),
  };
  db.users.push(user);
  db.inviteTokens[randomToken(24)] = {
    userId: user.id,
    expiresAt: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
  };
  return user;
}
