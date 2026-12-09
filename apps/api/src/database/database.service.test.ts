import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../config/env';
import { DatabaseService, loadSupabaseCa, runInContext, sslOptions } from './database.service';

function fakePool(failOn?: string) {
  const calls: Array<{ text: string; values?: unknown[] }> = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      if (failOn && text.includes(failOn)) throw new Error('falhou');
      return { rows: [], rowCount: 0 } as never;
    }),
    release,
  };
  return { pool: { connect: vi.fn(async () => client), end: vi.fn(async () => {}) }, calls, release };
}

describe('runInContext', () => {
  it('define o contexto da sessão dentro da transação e faz commit', async () => {
    const { pool, calls, release } = fakePool();
    const result = await runInContext(pool, { companyId: 'c_acme', userId: 'u1', isPlatformAdmin: false }, async (db) => {
      await db.query('select 1');
      return 'ok';
    });

    expect(result).toBe('ok');
    expect(calls.map((call) => call.text.split(' ')[0])).toEqual(['begin', 'select', 'select', 'commit']);
    // `true` no terceiro argumento: o valor é local à transação e não passa para o próximo pedido.
    expect(calls[1]?.text).toContain("set_config('app.company_id', $1, true)");
    expect(calls[1]?.text).toContain("set_config('app.user_id', $2, true)");
    expect(calls[1]?.text).toContain("set_config('app.is_platform_admin', $3, true)");
    expect(calls[1]?.values).toEqual(['c_acme', 'u1', 'false']);
    expect(release).toHaveBeenCalledWith();
  });

  it('sem empresa usa um valor vazio que não corresponde a nenhuma linha', async () => {
    const { pool, calls } = fakePool();
    await runInContext(pool, { companyId: null, isPlatformAdmin: false }, async () => undefined);
    expect(calls[1]?.values).toEqual(['', '', 'false']);
  });

  it('marca o administrador da plataforma', async () => {
    const { pool, calls } = fakePool();
    await runInContext(pool, { companyId: null, isPlatformAdmin: true }, async () => undefined);
    expect(calls[1]?.values).toEqual(['', '', 'true']);
  });

  it('o app.user_id (ADR-0027) é opcional: omitido fica vazio, para a página pública', async () => {
    const { pool, calls } = fakePool();
    await runInContext(pool, { companyId: null, userId: null, isPlatformAdmin: false }, async () => undefined);
    expect(calls[1]?.values).toEqual(['', '', 'false']);
  });

  it('passa o user_id quando dado, para a política users_self_read (ADR-0027)', async () => {
    const { pool, calls } = fakePool();
    await runInContext(pool, { companyId: 'c_acme', userId: 'u1', isPlatformAdmin: false }, async () => undefined);
    expect(calls[1]?.values).toEqual(['c_acme', 'u1', 'false']);
  });

  it('faz rollback e propaga o erro do trabalho', async () => {
    const { pool, calls, release } = fakePool('insert');
    await expect(
      runInContext(pool, { companyId: 'c_acme', userId: 'u1', isPlatformAdmin: false }, async (db) => {
        await db.query('insert into app.cards values (1)');
      }),
    ).rejects.toThrow('falhou');
    expect(calls.at(-1)?.text).toBe('rollback');
    expect(release).toHaveBeenCalledWith();
  });

  it('descarta a ligação quando o próprio rollback falha', async () => {
    const { pool, release } = fakePool('rollback');
    await expect(
      runInContext(pool, { companyId: 'c', isPlatformAdmin: false }, async () => {
        throw new Error('trabalho');
      }),
    ).rejects.toThrow('trabalho');
    expect(release).toHaveBeenCalledWith(true);
  });
});

describe('loadSupabaseCa', () => {
  it('encontra o certificado a partir de apps/api ou da raiz do repositório', () => {
    const root = mkdtempSync(join(tmpdir(), 'nfc-ca-'));
    mkdirSync(join(root, 'apps/api/certs'), { recursive: true });
    writeFileSync(join(root, 'apps/api/certs/supabase-ca.crt'), 'CERT');
    expect(loadSupabaseCa(root)).toBe('CERT');
    expect(loadSupabaseCa(join(root, 'apps/api'))).toBe('CERT');
  });

  it('falha sem certificado (nunca desliga a verificação TLS)', () => {
    expect(() => loadSupabaseCa(mkdtempSync(join(tmpdir(), 'nfc-noca-')))).toThrow(/CA do Supabase/);
  });
});

describe('sslOptions', () => {
  const remote = 'postgresql://app_backend:x@aws-0-eu-west-3.pooler.supabase.com:5432/postgres';

  it('exige TLS verificado contra a CA do Supabase numa ligação remota', () => {
    const options = sslOptions(remote, 'development');
    expect(options).toMatchObject({ rejectUnauthorized: true });
    expect(typeof (options as { ca: string }).ca).toBe('string');
  });

  it('exige TLS em produção mesmo no loopback', () => {
    expect(sslOptions('postgresql://app_backend:x@127.0.0.1:5432/postgres', 'production')).toMatchObject({
      rejectUnauthorized: true,
    });
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('liga sem TLS a %s fora de produção (testes de integração)', (host) => {
    expect(sslOptions(`postgresql://app_backend:x@${host}:55432/postgres`, 'test')).toBe(false);
  });

  it('liga sem TLS a um anfitrião qualquer com DATABASE_SSL=disable fora de produção (Docker, ADR-0029)', () => {
    // Na rede do compose o anfitrião é o nome do serviço, que não é loopback: tem de ser declarado.
    expect(sslOptions('postgresql://app_backend:x@db:5432/postgres', 'development', 'disable')).toBe(false);
  });

  it('DATABASE_SSL=disable é ignorado em produção', () => {
    // Cinto e suspensórios: o `loadEnv` já recusa a combinação, mas a função não depende disso.
    expect(sslOptions('postgresql://app_backend:x@db:5432/postgres', 'production', 'disable')).toMatchObject({
      rejectUnauthorized: true,
    });
  });

  it('DATABASE_SSL=require não abre nenhuma exceção', () => {
    expect(sslOptions(remote, 'development', 'require')).toMatchObject({ rejectUnauthorized: true });
  });

  it('um anfitrião parecido com o loopback continua a exigir TLS', () => {
    // `localhost.exemplo.test` não é o próprio computador: resolve para onde o DNS quiser.
    expect(sslOptions('postgresql://app_backend:x@localhost.exemplo.test:5432/postgres', 'test')).toMatchObject({
      rejectUnauthorized: true,
    });
  });
});

describe('DatabaseService', () => {
  it('recusa operar sem DATABASE_URL', () => {
    const service = new DatabaseService(loadEnv({ NODE_ENV: 'test' }));
    expect(service.configured).toBe(false);
    expect(() => service.withoutContext(async () => 1)).toThrow(/DATABASE_URL/);
  });
});
