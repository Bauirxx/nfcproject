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
  /**
   * Projeto Supabase do **Storage**, quando for diferente do do Auth. Serve a um caso só: o stack local
   * em Docker, onde o Auth é o GoTrue do compose mas as imagens podem ir para o Storage verdadeiro
   * (ADR-0031). Sem isto, apontar o `SUPABASE_URL` ao projeto real levava o Auth com ele e o stack
   * deixava de ser local. Em produção fica vazio: Auth e Storage são o mesmo projeto.
   */
  SUPABASE_STORAGE_URL: z
    .string()
    .url()
    .transform((value) => new URL(value).origin)
    .optional(),
  /** Chave service_role do projeto do Storage. Obrigatória se o `SUPABASE_STORAGE_URL` for usado. */
  SUPABASE_STORAGE_SERVICE_ROLE_KEY: z.string().min(20, 'too_short').optional(),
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
  /**
   * Onde ficam as imagens dos uploads (regra 8). Por omissão, `supabase`: o Supabase Storage.
   *
   * `local` guarda-as em disco, em `UPLOADS_LOCAL_DIR`, e serve-as em `/api/public/images/`. Serve só ao
   * stack local em Docker (ADR-0030), onde não há Storage — o `storage-api` arrastaria a Data API que a
   * regra 3 mantém fora do caminho. Em produção é **recusado no arranque** (ver `loadEnv`): as imagens
   * de um alojamento efémero como o Render desapareciam no deploy seguinte.
   */
  UPLOADS_DRIVER: z.enum(['supabase', 'local']).optional(),
  /** Pasta do driver `local`, dentro do contentor (por exemplo `/dados/uploads`). */
  UPLOADS_LOCAL_DIR: z.string().min(1).max(300).optional(),
  /**
   * Como sai o email (regra 5). Por omissão, `resend`: POST para a API do Resend.
   *
   * `ficheiro` escreve cada email em `EMAIL_LOCAL_DIR` em vez de o enviar, para se poder abrir no browser
   * sem nenhuma chave e sem nada sair da máquina (ADR-0030). Em produção é **recusado no arranque**: um
   * envio que fica num ficheiro é um envio que o destinatário nunca recebe.
   */
  EMAIL_TRANSPORT: z.enum(['resend', 'ficheiro']).optional(),
  /** Pasta do transporte `ficheiro`, dentro do contentor (por exemplo `/dados/emails`). */
  EMAIL_LOCAL_DIR: z.string().min(1).max(300).optional(),
  /** Máximo de ligações do pool; o pooler do Supabase também limita. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
  /**
   * Segredo para o hash dos IPs nas estatísticas (regra 6): HMAC com sal diário derivado deste segredo.
   * Obrigatório em produção; em desenvolvimento, sem ele, usa-se um valor aleatório por arranque.
   */
  IP_HASH_SECRET: z.string().min(32, 'too_short').optional(),
  /**
   * Número de proxies de confiança à frente do backend (`trust proxy` do Express), para obter o IP real do
   * visitante nos limites e no hash.
   *
   * O valor tem de ser **igual ao número de entradas que o `X-Forwarded-For` traz num pedido honesto** pelo
   * caminho do edge. Um salto a menos faz os limites contarem por proxy e não por visitante (T-BE-22); um
   * salto a mais deixa o cliente escolher o seu IP (ADR-0025). Não é inferível do código — mede-se em cada
   * ambiente com `GET /api/diagnostics/forwarding` (ADR-0032) e confirma-se com `scripts/check-production.sh`.
   *
   * Medido em produção a 2026-12-17: **4** pelo caminho do Vercel (visitante, edge do Vercel, Cloudflare do
   * Render, balanceador do Render). Em local, atrás do nginx do stack Docker, é 1. O `default` continua a
   * ser 1 de propósito: é o valor seguro quando ninguém mediu nada — torna o limite global em vez de
   * forjável.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /**
   * Segredo partilhado com o proxy do Vercel (ADR-0041, T-BE-33). Quando está definido, um pedido que não o
   * traga no cabeçalho `x-origin-secret` deixa de ter a sua cadeia `X-Forwarded-For` acreditada: o IP passa
   * a ser o da ligação. Fecha a forjabilidade do caminho direto ao Render, que o `TRUST_PROXY_HOPS=4` deixa
   * aberta por a cadeia honesta desse caminho ter 3 entradas e não 4.
   *
   * **Opcional de propósito**, para a activação ser gradual: sem ele nada muda. A ordem segura é pôr o
   * segredo no Vercel primeiro e no Render depois — ao contrário, todo o tráfego do site passa a contar num
   * cesto só até o Vercel começar a enviá-lo. Nunca ao contrário disso: não há ordem que quebre nada.
   *
   * Não começa por `$`: a Vercel, quando a variável referida num `transform` não existe no ambiente, envia
   * o texto literal `$ORIGIN_SECRET` em vez do valor. Aceitar um segredo assim seria aceitar a falha de
   * configuração como se fosse o segredo.
   */
  EDGE_SHARED_SECRET: z
    .string()
    .min(32, 'too_short')
    .refine((v) => !v.startsWith('$'), { message: 'looks_like_unresolved_vercel_variable' })
    .optional(),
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
  // Uma variável vazia é **não definida**, não um valor: o `docker compose` e os painéis de alojamento
  // passam `CHAVE=` para as que não estão preenchidas, e sem isto uma chave vazia fazia o arranque falhar
  // com «too_short» em vez de a aplicação seguir sem essa capacidade.
  const limpo = Object.fromEntries(Object.entries(source).filter(([, valor]) => valor !== ''));
  const result = envSchema.safeParse(limpo);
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
    // Os substitutos locais do ADR-0030 são só para a máquina de quem desenvolve.
    if (env.UPLOADS_DRIVER === 'local') {
      throw new Error('Configuração de ambiente inválida: UPLOADS_DRIVER=local não é permitido em produção.');
    }
    if (env.EMAIL_TRANSPORT === 'ficheiro') {
      throw new Error('Configuração de ambiente inválida: EMAIL_TRANSPORT=ficheiro não é permitido em produção.');
    }
  }
  // Um Storage noutro projeto precisa da chave desse projeto: a do Auth não serve lá.
  if (env.SUPABASE_STORAGE_URL && !env.SUPABASE_STORAGE_SERVICE_ROLE_KEY) {
    throw new Error('Configuração de ambiente inválida: SUPABASE_STORAGE_URL exige SUPABASE_STORAGE_SERVICE_ROLE_KEY.');
  }
  // Um driver escolhido sem a pasta onde escrever falharia no primeiro upload, não no arranque.
  if (env.UPLOADS_DRIVER === 'local' && !env.UPLOADS_LOCAL_DIR) {
    throw new Error('Configuração de ambiente inválida: UPLOADS_DRIVER=local exige UPLOADS_LOCAL_DIR.');
  }
  if (env.EMAIL_TRANSPORT === 'ficheiro' && !env.EMAIL_LOCAL_DIR) {
    throw new Error('Configuração de ambiente inválida: EMAIL_TRANSPORT=ficheiro exige EMAIL_LOCAL_DIR.');
  }
  return env;
}

/** Símbolo de injeção da configuração validada. */
export const ENV = Symbol('ENV');
