import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

describe('loadEnv', () => {
  it('aplica valores por defeito seguros', () => {
    const env = loadEnv({});
    expect(env).toMatchObject({ NODE_ENV: 'development', PORT: 3000 });
  });

  it('converte a porta e aceita o Supabase opcional em desenvolvimento', () => {
    const env = loadEnv({ PORT: '8080', SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'chave' });
    expect(env.PORT).toBe(8080);
    expect(env.SUPABASE_URL).toBe('https://proj.supabase.co');
  });

  it('normaliza o URL do Supabase para a origem (tolera caminho colado)', () => {
    const env = loadEnv({ SUPABASE_URL: 'https://proj.supabase.co/rest/v1/', SUPABASE_ANON_KEY: 'chave' });
    expect(env.SUPABASE_URL).toBe('https://proj.supabase.co');
  });

  it('aceita o segredo do proxy do Vercel e trata a ausência como «desligado»', () => {
    expect(loadEnv({}).EDGE_SHARED_SECRET).toBeUndefined();
    expect(loadEnv({ EDGE_SHARED_SECRET: 'a'.repeat(32) }).EDGE_SHARED_SECRET).toBe('a'.repeat(32));
  });

  it('recusa um segredo do proxy curto demais ou por resolver', () => {
    // A Vercel envia o texto literal `$ORIGIN_SECRET` quando a variável referida no `transform` não existe
    // no ambiente. Aceitá-lo seria tomar uma falha de configuração por um segredo (ADR-0041).
    expect(() => loadEnv({ EDGE_SHARED_SECRET: 'curto' })).toThrow(/ambiente inválida/);
    expect(() => loadEnv({ EDGE_SHARED_SECRET: '$ORIGIN_SECRET' })).toThrow(/ambiente inválida/);
    expect(() => loadEnv({ EDGE_SHARED_SECRET: `$${'a'.repeat(40)}` })).toThrow(/ambiente inválida/);
  });

  it('recusa valores inválidos', () => {
    expect(() => loadEnv({ NODE_ENV: 'staging' })).toThrow(/ambiente inválida/);
    expect(() => loadEnv({ PORT: '0' })).toThrow(/ambiente inválida/);
    expect(() => loadEnv({ SUPABASE_URL: 'não-é-url' })).toThrow(/ambiente inválida/);
  });

  it('exige o Supabase e a base de dados em produção', () => {
    const supabase = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'chave' };
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/produção/);
    const database = { DATABASE_URL: 'postgresql://app_backend.x:p@host:5432/postgres' };
    expect(() => loadEnv({ NODE_ENV: 'production', ...supabase })).toThrow(
      'Configuração de ambiente inválida: faltam em produção DATABASE_URL, IP_HASH_SECRET.',
    );
    expect(() => loadEnv({ NODE_ENV: 'production', ...supabase, ...database })).toThrow(/IP_HASH_SECRET/);
    expect(
      loadEnv({ NODE_ENV: 'production', ...supabase, ...database, IP_HASH_SECRET: 'x'.repeat(32) }).NODE_ENV,
    ).toBe('production');
  });

  it('valida o segredo dos IPs e a origem pública', () => {
    expect(() => loadEnv({ IP_HASH_SECRET: 'curto' })).toThrow(/IP_HASH_SECRET/);
    expect(() => loadEnv({ PUBLIC_APP_URL: 'http://exemplo.com' })).toThrow(/PUBLIC_APP_URL/);
    expect(loadEnv({ PUBLIC_APP_URL: 'https://app.exemplo.com/c/abc' }).PUBLIC_APP_URL).toBe('https://app.exemplo.com');
  });

  it('só aceita URLs PostgreSQL na base de dados', () => {
    expect(() => loadEnv({ DATABASE_URL: 'https://host/db' })).toThrow(/DATABASE_URL/);
    expect(loadEnv({ DATABASE_URL: 'postgres://u:p@host:5432/db' }).DATABASE_POOL_MAX).toBe(5);
  });

  describe('DATABASE_SSL', () => {
    const producao = {
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'chave',
      DATABASE_URL: 'postgresql://app_backend.x:p@host:5432/postgres',
      IP_HASH_SECRET: 'x'.repeat(32),
    };

    it('por omissão não está definido: o TLS decide-se pelo anfitrião', () => {
      expect(loadEnv({}).DATABASE_SSL).toBeUndefined();
    });

    it('aceita require e disable fora de produção', () => {
      expect(loadEnv({ DATABASE_SSL: 'require' }).DATABASE_SSL).toBe('require');
      expect(loadEnv({ DATABASE_SSL: 'disable' }).DATABASE_SSL).toBe('disable');
    });

    it('recusa disable em produção: a aplicação não arranca', () => {
      // A exceção existe para o stack local em Docker (ADR-0029). Em produção a ligação é pela
      // Internet, e aceitá-la aqui tornaria uma variável de ambiente suficiente para ligar em claro.
      expect(() => loadEnv({ ...producao, DATABASE_SSL: 'disable' })).toThrow(/DATABASE_SSL=disable/);
      expect(loadEnv({ ...producao, DATABASE_SSL: 'require' }).DATABASE_SSL).toBe('require');
    });

    it('recusa um valor que não seja require nem disable', () => {
      expect(() => loadEnv({ DATABASE_SSL: 'prefer' })).toThrow(/DATABASE_SSL/);
    });
  });

  describe('UPLOADS_DRIVER e EMAIL_TRANSPORT (ADR-0030)', () => {
    const producao = {
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'chave',
      DATABASE_URL: 'postgresql://app_backend.x:p@host:5432/postgres',
      IP_HASH_SECRET: 'x'.repeat(32),
    };

    it('por omissão não estão definidos: Supabase Storage e Resend', () => {
      const env = loadEnv({});
      expect(env.UPLOADS_DRIVER).toBeUndefined();
      expect(env.EMAIL_TRANSPORT).toBeUndefined();
    });

    it('aceita os substitutos locais fora de produção, com a pasta', () => {
      const env = loadEnv({
        UPLOADS_DRIVER: 'local',
        UPLOADS_LOCAL_DIR: '/dados/uploads',
        EMAIL_TRANSPORT: 'ficheiro',
        EMAIL_LOCAL_DIR: '/dados/emails',
      });
      expect(env.UPLOADS_DRIVER).toBe('local');
      expect(env.EMAIL_TRANSPORT).toBe('ficheiro');
    });

    it('recusa-os em produção: a aplicação não arranca', () => {
      // Imagens em disco desapareceriam no deploy seguinte de um alojamento efémero, e um email escrito
      // num ficheiro é um email que o destinatário nunca recebe.
      expect(() => loadEnv({ ...producao, UPLOADS_DRIVER: 'local', UPLOADS_LOCAL_DIR: '/dados/uploads' })).toThrow(
        /UPLOADS_DRIVER=local/,
      );
      expect(() => loadEnv({ ...producao, EMAIL_TRANSPORT: 'ficheiro', EMAIL_LOCAL_DIR: '/dados/emails' })).toThrow(
        /EMAIL_TRANSPORT=ficheiro/,
      );
    });

    it('recusa um driver local sem pasta: falharia no primeiro upload, não no arranque', () => {
      expect(() => loadEnv({ UPLOADS_DRIVER: 'local' })).toThrow(/UPLOADS_LOCAL_DIR/);
      expect(() => loadEnv({ EMAIL_TRANSPORT: 'ficheiro' })).toThrow(/EMAIL_LOCAL_DIR/);
    });

    it('recusa um valor fora das duas opções', () => {
      expect(() => loadEnv({ UPLOADS_DRIVER: 's3' })).toThrow(/UPLOADS_DRIVER/);
      expect(() => loadEnv({ EMAIL_TRANSPORT: 'smtp' })).toThrow(/EMAIL_TRANSPORT/);
    });
  });

  describe('variáveis vazias', () => {
    it('trata `CHAVE=` como não definida, em vez de recusar o arranque', () => {
      // O `docker compose` e os painéis de alojamento passam vazio o que não está preenchido.
      const env = loadEnv({ RESEND_API_KEY: '', SUPABASE_STORAGE_SERVICE_ROLE_KEY: '', ALERT_EMAIL_TO: '', PUBLIC_APP_URL: '' });
      expect(env.RESEND_API_KEY).toBeUndefined();
      expect(env.SUPABASE_STORAGE_SERVICE_ROLE_KEY).toBeUndefined();
      expect(env.ALERT_EMAIL_TO).toBeUndefined();
      expect(env.PUBLIC_APP_URL).toBeUndefined();
    });

    it('e continua a recusar um valor curto a sério', () => {
      expect(() => loadEnv({ RESEND_API_KEY: 'curta' })).toThrow(/RESEND_API_KEY/);
    });
  });

  describe('SUPABASE_STORAGE_URL (ADR-0031)', () => {
    it('por omissão não existe: o Storage é o do projeto do Auth', () => {
      expect(loadEnv({}).SUPABASE_STORAGE_URL).toBeUndefined();
    });

    it('normaliza para a origem e aceita a chave do outro projeto', () => {
      const env = loadEnv({
        SUPABASE_STORAGE_URL: 'https://projeto.supabase.co/storage/v1/',
        SUPABASE_STORAGE_SERVICE_ROLE_KEY: 'k'.repeat(40),
      });
      expect(env.SUPABASE_STORAGE_URL).toBe('https://projeto.supabase.co');
    });

    it('recusa o URL sem a chave desse projeto: a do Auth não serve lá', () => {
      expect(() => loadEnv({ SUPABASE_STORAGE_URL: 'https://projeto.supabase.co' })).toThrow(
        /SUPABASE_STORAGE_SERVICE_ROLE_KEY/,
      );
    });
  });

  describe('PUBLIC_APP_URL', () => {
    it.each(['https://nfc.exemplo.test', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173'])(
      'aceita %s (HTTPS, ou HTTP no próprio computador)',
      (value) => {
        expect(loadEnv({ PUBLIC_APP_URL: value }).PUBLIC_APP_URL).toBe(new URL(value).origin);
      },
    );

    it.each(['http://nfc.exemplo.test', 'http://localhost.atacante.test', 'http://127.0.0.1.atacante.test'])(
      'recusa %s',
      (value) => {
        // `localhost.atacante.test` começa por `http://localhost` e é um domínio de outra pessoa: como o
        // PUBLIC_APP_URL é a origem que o CsrfGuard aceita, deixá-lo passar alargaria o CSRF a esse domínio.
        expect(() => loadEnv({ PUBLIC_APP_URL: value })).toThrow(/PUBLIC_APP_URL/);
      },
    );
  });
});
