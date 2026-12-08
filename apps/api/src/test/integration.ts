// Auxiliares dos testes de integração (ADR-0028). Não é importado pela aplicação: só pelos
// `*.integration.test.ts`, e por isso não entra no `dist/server.cjs`.
//
// Os testes de integração precisam de duas coisas que o papel `app_backend` não pode fazer — e não deve
// poder, é isso que a regra 3 pede:
//
//   * criar linhas em `auth.users`, porque `app.users.id` tem uma chave estrangeira para lá;
//   * guardar ficheiros no Storage.
//
// Contra o Supabase isso é a chave `service_role` (ADR-0017). Contra o cluster PostgreSQL temporário é uma
// segunda ligação, com o superutilizador, que só os testes recebem (`TEST_ADMIN_DATABASE_URL`, definido por
// `scripts/test-integration.sh`). Em nenhum dos casos a aplicação ganha privilégios: o `DatabaseService`
// continua a ligar-se como `app_backend`.
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import type { Env } from '../config/env';
import { sslOptions } from '../database/database.service';

/** Canal administrativo dos testes: cria e apaga as contas que a chave estrangeira de `app.users` exige. */
export interface TestAccounts {
  /** Como as contas são criadas, para as mensagens dos testes. */
  readonly kind: 'supabase-auth' | 'postgres-local';
  /** Cria uma conta confirmada e devolve o seu id. */
  create(email: string): Promise<string>;
  /** Apaga as contas criadas por este canal (em cascata, levam as linhas de `app.users`). */
  cleanup(): Promise<void>;
}

/**
 * Devolve o canal disponível, ou `null` quando não há nenhum — nesse caso o teste salta-se.
 * A chave `service_role` tem prioridade: havendo um projeto Supabase configurado, é contra ele que faz
 * sentido testar.
 */
export function testAccounts(env: Env): TestAccounts | null {
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceRole && env.SUPABASE_URL) return supabaseAccounts(env.SUPABASE_URL, serviceRole);
  const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
  if (adminUrl) return localAccounts(adminUrl, env);
  return null;
}

function supabaseAccounts(url: string, serviceRole: string): TestAccounts {
  const auth = createClient(url, serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).auth.admin;
  const created: string[] = [];
  return {
    kind: 'supabase-auth',
    async create(email) {
      const { data, error } = await auth.createUser({ email, email_confirm: true });
      if (error || !data.user) {
        throw new Error(`Não foi possível criar a conta de teste: ${error?.message ?? 'sem utilizador'}`);
      }
      created.push(data.user.id);
      return data.user.id;
    },
    async cleanup() {
      for (const id of created.splice(0)) await auth.deleteUser(id).catch(() => undefined);
    },
  };
}

function localAccounts(adminUrl: string, env: Env): TestAccounts {
  // Pool próprio, com o superutilizador: é o equivalente local da service_role, e morre com o teste.
  const pool = new pg.Pool({
    connectionString: adminUrl,
    ssl: sslOptions(adminUrl, env.NODE_ENV, env.DATABASE_SSL),
    max: 2,
    connectionTimeoutMillis: 10_000,
    application_name: 'nfc-business-testes',
  });
  const created: string[] = [];
  return {
    kind: 'postgres-local',
    async create(email) {
      const result = await pool.query<{ id: string }>(
        `insert into auth.users (email, raw_app_meta_data, email_confirmed_at)
         values ($1, '{}'::jsonb, now()) returning id::text as id`,
        [email],
      );
      const id = result.rows[0]!.id;
      created.push(id);
      return id;
    },
    async cleanup() {
      const ids = created.splice(0);
      if (ids.length > 0) await pool.query(`delete from auth.users where id::text = any($1::text[])`, [ids]);
      await pool.end();
    },
  };
}

/**
 * Storage em memória, para correr a máquina de estados dos uploads sem o Supabase. Guarda o que lhe
 * entregam, para o teste poder afirmar sobre os bytes publicados (que são a saída real do sharp).
 * Não substitui o teste contra o Storage a sério: esse continua a existir, com a `service_role`.
 */
export function fakeStorage(): {
  configured: true;
  putObject(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  removeObjects(bucket: string, paths: string[]): Promise<void>;
  /** Objetos ainda guardados, por `bucket/path`. */
  readonly objects: Map<string, { bytes: Uint8Array; contentType: string }>;
  /** Tudo o que foi escrito, por ordem, incluindo o que já foi apagado. */
  readonly writes: string[];
  /** Tudo o que foi apagado, por ordem. */
  readonly removals: string[];
} {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const writes: string[] = [];
  const removals: string[] = [];
  return {
    configured: true,
    objects,
    writes,
    removals,
    async putObject(bucket, path, bytes, contentType) {
      const key = `${bucket}/${path}`;
      writes.push(key);
      objects.set(key, { bytes, contentType });
    },
    async removeObjects(bucket, paths) {
      for (const path of paths) {
        const key = `${bucket}/${path}`;
        removals.push(key);
        objects.delete(key);
      }
    },
  };
}
