// Acesso ao PostgreSQL do Supabase com o papel `app_backend` (CLAUDE.md, regra 3; ADR-0013).
// Cada operação corre numa transação com o contexto da sessão em `set_config(..., true)`:
// as políticas RLS leem `app.company_id`, `app.user_id` (ADR-0027, fase B) e `app.is_platform_admin`, e o
// valor morre com a transação, por isso uma ligação devolvida ao pool nunca leva o contexto de outro pedido.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { ENV, type Env } from '../config/env';

/** Contexto de autorização aplicado à base de dados. Vem sempre da sessão, nunca do cliente. */
export interface DbContext {
  companyId: string | null;
  isPlatformAdmin: boolean;
  /**
   * Id do utilizador da sessão, para a política `users_self_read` do ADR-0027 (fase B). Omitir é o mesmo
   * que não ter sessão identificada — o SessionService define-o na resolução, e os endpoints autenticados
   * recebem-no indiretamente por passarem o `companyId`. Omitido na página pública (`withoutContext`).
   */
  userId?: string | null;
}

/** Subconjunto do cliente `pg` usado aqui (facilita os testes). */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

interface PoolLike {
  connect(): Promise<Queryable & { release(error?: Error | boolean): void }>;
  end(): Promise<void>;
}

/** Locais onde procurar o certificado da CA do Supabase (local em apps/api, Render a partir da raiz). */
const CA_CANDIDATES = ['certs/supabase-ca.crt', 'apps/api/certs/supabase-ca.crt'];

/** Lê a CA do Supabase. Sem ela não há ligação: nunca se desliga a verificação TLS. */
export function loadSupabaseCa(cwd: string = process.cwd()): string {
  for (const candidate of CA_CANDIDATES) {
    const path = join(cwd, candidate);
    if (existsSync(path)) return readFileSync(path, 'utf8');
  }
  throw new Error('Certificado da CA do Supabase não encontrado (apps/api/certs/supabase-ca.crt).');
}

/**
 * Decide o TLS da ligação. Por omissão é sempre obrigatório, com verificação da cadeia contra a CA do
 * Supabase — nunca se desliga a verificação.
 *
 * Há duas exceções, e nenhuma delas existe em produção:
 *
 *  1. **Loopback fora de produção.** Os testes de integração (e o CI) correm contra um cluster PostgreSQL
 *     temporário em 127.0.0.1, que não tem TLS nem o teria com que o fazer (não há certificado para
 *     `localhost` assinado pela CA do Supabase). Aí o tráfego não sai da máquina, por isso não há canal
 *     para interceptar.
 *  2. **`DATABASE_SSL=disable` fora de produção.** O stack local em Docker (ADR-0029) liga-se ao
 *     PostgreSQL pelo nome do serviço na rede privada do compose, que não é loopback. O tráfego também
 *     não sai da máquina, mas o anfitrião não o diz, por isso é preciso declará-lo. É a diferença entre
 *     adivinhar e ser dito: nunca se deduz daqui que uma rede é privada.
 *
 * As duas exigem `NODE_ENV !== 'production'`, e a segunda é recusada ainda antes, no `loadEnv`: com
 * `NODE_ENV=production` e `DATABASE_SSL=disable` a aplicação não arranca. Um `DATABASE_URL` remoto nunca
 * liga em claro por omissão, e em produção nem o loopback o faz.
 */
export function sslOptions(databaseUrl: string, nodeEnv: string, sslMode?: 'require' | 'disable'): pg.PoolConfig['ssl'] {
  if (nodeEnv !== 'production' && sslMode === 'disable') return false;
  const host = new URL(databaseUrl).hostname;
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  if (loopback && nodeEnv !== 'production') return false;
  return { rejectUnauthorized: true, ca: loadSupabaseCa() };
}

/**
 * Corre `work` numa transação com o contexto RLS da sessão.
 * Em erro faz rollback e devolve a ligação ao pool marcada como inválida.
 */
export async function runInContext<T>(
  pool: PoolLike,
  context: DbContext,
  work: (db: Queryable) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.company_id', $1, true),
              set_config('app.user_id', $2, true),
              set_config('app.is_platform_admin', $3, true)`,
      [context.companyId ?? '', context.userId ?? '', context.isPlatformAdmin ? 'true' : 'false'],
    );
    const result = await work(client);
    await client.query('commit');
    client.release();
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
      client.release();
    } catch {
      client.release(true);
    }
    throw error;
  }
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private pool: PoolLike | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Indica se a base de dados está configurada (em desenvolvimento pode faltar). */
  get configured(): boolean {
    return Boolean(this.env.DATABASE_URL);
  }

  private getPool(): PoolLike {
    if (!this.env.DATABASE_URL) throw new Error('DATABASE_URL não configurado.');
    this.pool ??= new pg.Pool({
      connectionString: this.env.DATABASE_URL,
      ssl: sslOptions(this.env.DATABASE_URL, this.env.NODE_ENV, this.env.DATABASE_SSL),
      max: this.env.DATABASE_POOL_MAX,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      // Nenhuma consulta pode prender uma ligação indefinidamente.
      statement_timeout: 10_000,
      application_name: 'nfc-business-api',
    });
    return this.pool;
  }

  /** Executa no contexto de uma empresa (ou do administrador da plataforma). */
  withContext<T>(context: DbContext, work: (db: Queryable) => Promise<T>): Promise<T> {
    return runInContext(this.getPool(), context, work);
  }

  /** Executa sem empresa (páginas públicas): só vê o que a RLS e as vistas públicas permitem. */
  withoutContext<T>(work: (db: Queryable) => Promise<T>): Promise<T> {
    return runInContext(this.getPool(), { companyId: null, isPlatformAdmin: false }, work);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
    this.pool = null;
  }
}
