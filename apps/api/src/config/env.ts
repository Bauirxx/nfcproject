// Configuração do backend lida do ambiente (CLAUDE.md, regra 9: nenhum segredo no código).
// Validada no arranque; uma configuração inválida impede a aplicação de subir.
import { emailSchema } from '@nfc-business/shared/schemas';
import { z } from 'zod';

/** Anfitriões que são o próprio computador. O `[::1]` é como o `URL` devolve o IPv6 de loopback. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Origem pública válida: HTTPS em qualquer lado, ou HTTP só no próprio computador (desenvolvimento, onde o
 * Vite serve em `127.0.0.1`).
 *
 * Compara-se o anfitrião **inteiro**, não o prefixo do endereço: `http://localhost.atacante.test` começa por
 * `http://localhost` e não é o próprio computador nenhum. Como o `PUBLIC_APP_URL` é a origem que o
 * `CsrfGuard` passa a aceitar, um valor desses alargaria o CSRF a um domínio de outra pessoa.
 */
export function isPublicAppUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
}

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /**
   * URL do projeto Supabase. Obrigatório em produção; vem de um `.env` fora do repositório.
   * Normalizado para a origem, para tolerar valores colados com caminho (por exemplo `/rest/v1/`).
   */
  SUPABASE_URL: z
    .string()
    .url()
    .transform((value) => new URL(value).origin)
    .optional(),
  /** Chave pública (anon/publishable) do Supabase, usada pelo backend ao chamar o Supabase Auth. */
  SUPABASE_ANON_KEY: z.string().min(1).optional(),
  /**
   * Ligação PostgreSQL com o papel `app_backend` (sem BYPASSRLS), pelo Session pooler do Supabase (ADR-0013).
   * Segredo: só no `.env` local ou nas variáveis do Render.
   */
  DATABASE_URL: z
    .string()
    .url()
    .refine((value) => /^postgres(ql)?:\/\//.test(value), 'postgres_url')
    .optional(),
  /**
   * Chave service_role do Supabase, usada APENAS pelo `SupabaseAdminService` (convites, membros e Storage),
   * exceção isolada à regra 3 decidida no ADR-0017. Segredo: só no `.env` local e nas variáveis do Render.
   * Sem ela, convites e uploads respondem 503.
   */
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20, 'too_short').optional(),
  /** Chave da API do Resend (email transacional do envio de contacto). Sem ela, o canal email responde 503. */
  RESEND_API_KEY: z.string().min(10, 'too_short').optional(),
  /** Remetente dos emails, por exemplo `NFC Business <contacto@o-seu-dominio>` (domínio com SPF, DKIM e DMARC). */
  EMAIL_FROM: z.string().min(3).max(200).default('NFC Business <onboarding@resend.dev>'),
  /**
   * Destino dos alertas de operação (ADR-0021): erros 5xx, picos de envios e limites atingidos. Sem ele (ou sem
   * RESEND_API_KEY), os alertas ficam só nos logs, com o campo `alert`.
   */
  ALERT_EMAIL_TO: emailSchema.optional(),
  /**
   * TLS da ligação à base de dados. Por omissão é obrigatório e verificado contra a CA do Supabase.
   * `disable` liga em claro e serve só ao stack local em Docker (ADR-0029), onde o PostgreSQL está numa
   * rede privada de contentores e não tem TLS. Em produção é **recusado no arranque** (ver `loadEnv`):
   * nunca se desliga a verificação num ambiente real.
   */
  DATABASE_SSL: z.enum(['require', 'disable']).optional(),
  /** Máximo de ligações do pool; o pooler do Supabase também limita. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
  /**
   * Segredo para o hash dos IPs nas estatísticas (regra 6): HMAC com sal diário derivado deste segredo.
   * Obrigatório em produção; em desenvolvimento, sem ele, usa-se um valor aleatório por arranque.
   */
  IP_HASH_SECRET: z.string().min(32, 'too_short').optional(),
  /**
   * Número de proxies de confiança à frente do backend (`trust proxy` do Express), para obter o IP real do
   * visitante nos limites e no hash. Vercel -> Render = 2; ligação direta ao Render = 1 (ADR-0014).
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /** Origem pública do frontend (por exemplo https://nfc-business.vercel.app), usada no link do VCF. */
  PUBLIC_APP_URL: z
    .string()
    .url()
    .refine(isPublicAppUrl, 'https_required')
    .transform((value) => new URL(value).origin)
    .optional(),
});

export type Env = z.infer<typeof envSchema>;

/** Lê e valida o ambiente. Lança com a lista de campos em falta; em produção o Supabase é obrigatório. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join('.') || '(raiz)').join(', ');
    throw new Error(`Configuração de ambiente inválida: ${fields}.`);
  }
  const env = result.data;
  if (env.NODE_ENV === 'production') {
    // Indica só os nomes em falta (nunca valores), para o diagnóstico no painel do alojamento.
    const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'DATABASE_URL', 'IP_HASH_SECRET'] as const;
    const missing = required.filter((name) => !env[name]);
    if (missing.length > 0) {
      throw new Error(`Configuração de ambiente inválida: faltam em produção ${missing.join(', ')}.`);
    }
    // A exceção do Docker (ADR-0029) não é para aqui: em produção a ligação é pela Internet.
    if (env.DATABASE_SSL === 'disable') {
      throw new Error('Configuração de ambiente inválida: DATABASE_SSL=disable não é permitido em produção.');
    }
  }
  return env;
}

/** Símbolo de injeção da configuração validada. */
export const ENV = Symbol('ENV');
