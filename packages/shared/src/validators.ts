// Validadores sem dependências, usados pelo frontend (incluindo a página pública) e pelo backend.
import { DEFAULT_PHONE_PREFIX, LIMITS, SOCIAL_PLATFORMS, type SocialPlatform } from './constants';

const E164_PATTERN = /^\+[1-9]\d{7,14}$/;
// Parte local conservadora: sem `?`, `&`, `=` nem `%`, que teriam significado num link mailto:.
const EMAIL_PATTERN =
  /^[A-Za-z0-9._+'-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CARD_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
// Domínio em minúsculas, dois ou mais rótulos, cada um sem começar nem acabar em hífen.
const REDIRECT_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const PHONE_INPUT_PATTERN = /^[+\d\s().-]+$/;
// eslint-disable-next-line no-control-regex
const URL_FORBIDDEN_PATTERN = /[\s\u0000-\u001F\u007F<>"`\\]/;
// eslint-disable-next-line no-control-regex
const CONTROL_PATTERN = /[\u0000-\u001F\u007F]/;
// eslint-disable-next-line no-control-regex
const CONTROL_EXCEPT_NEWLINE_PATTERN = /[\u0000-\u0009\u000B-\u001F\u007F]/;
const LINK_PATTERN =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|info|biz|io|co|me|ly|app|dev|link|site|online|xyz|mz|pt|br|za|uk)\b)/i;

/** Número em E.164: `+`, indicativo e 8 a 15 dígitos no total. */
export function isE164(value: string): boolean {
  return E164_PATTERN.test(value);
}

/**
 * Converte o que o utilizador escreveu para E.164. Sem `+` nem `00`, assume o indicativo por defeito (+258).
 * Devolve `null` se o resultado não for um número válido.
 */
export function normalizePhone(input: string, defaultPrefix: string = DEFAULT_PHONE_PREFIX): string | null {
  const trimmed = input.trim();
  if (trimmed === '' || !PHONE_INPUT_PATTERN.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  const prefixDigits = defaultPrefix.replace(/\D/g, '');

  let candidate: string;
  if (trimmed.startsWith('+')) {
    candidate = `+${digits}`;
  } else if (digits.startsWith('00')) {
    candidate = `+${digits.slice(2)}`;
  } else if (digits.startsWith(prefixDigits) && digits.length > 9) {
    // Já inclui o indicativo, por exemplo 258841234567.
    candidate = `+${digits}`;
  } else {
    candidate = `+${prefixDigits}${digits.replace(/^0+/, '')}`;
  }
  return isE164(candidate) ? candidate : null;
}

export function isEmail(value: string): boolean {
  if (value.length > LIMITS.emailMax) return false;
  const at = value.lastIndexOf('@');
  if (at < 1 || at > 64) return false;
  if (value.startsWith('.') || value.includes('..') || value[at - 1] === '.') return false;
  return EMAIL_PATTERN.test(value);
}

/** Aceita apenas URLs https absolutos, sem credenciais e com um domínio real. */
/**
 * O host de uma origem configurada, **seja qual for o esquema**.
 *
 * Existe por causa de uma armadilha: a origem da própria plataforma é usada para recusar um cartão que
 * aponte para si mesmo (T-BE-29) e um cliente que tente registar o domínio do painel como seu (T-BE-31).
 * Lê-la com `parseHttpsUrl` fazia essas duas defesas **desaparecerem em silêncio** fora de produção, onde a
 * origem é `http://127.0.0.1:8080` — e uma defesa que só existe em produção é uma defesa que nunca se vê
 * falhar. O destino continua a ter de ser `https`; o que aqui se aceita é só a origem que nós próprios
 * configurámos.
 */
export function hostnameOf(value: string | null | undefined): string | null {
  if (!value || value.length > LIMITS.urlMax) return null;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

export function parseHttpsUrl(value: string): URL | null {
  if (value.length > LIMITS.urlMax || URL_FORBIDDEN_PATTERN.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (!url.hostname.includes('.') || url.hostname.endsWith('.')) return null;
  return url;
}

export function isHttpsUrl(value: string): boolean {
  return parseHttpsUrl(value) !== null;
}

/** O link tem de ser https e pertencer a um dos domínios permitidos para a rede social. */
export function isAllowedSocialUrl(platform: SocialPlatform, value: string): boolean {
  const url = parseHttpsUrl(value);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return SOCIAL_PLATFORMS[platform].domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Domínio aceitável na lista de destinos de redirecionamento (T-BE-29): só o nome, em minúsculas, com pelo
 * menos dois rótulos e sem esquema, porta nem caminho. `exemplo.co.mz` serve; `https://exemplo.co.mz/loja`
 * não — o que se aprova é o domínio, e o endereço concreto é escolhido depois pelo cliente.
 */
export function isRedirectDomain(value: string): boolean {
  if (value.length < 4 || value.length > LIMITS.redirectDomainMax) return false;
  if (value !== value.toLowerCase().trim()) return false;
  return REDIRECT_DOMAIN_PATTERN.test(value);
}

/**
 * Destino de redirecionamento aceitável (T-BE-29, regra 4): https, sem credenciais, sem porta explícita,
 * dentro do limite de tamanho e **de um domínio aprovado pela plataforma** — o próprio domínio ou um
 * subdomínio dele. A lista vem da base de dados: este validador não a inventa, para a mesma regra correr no
 * formulário e no servidor.
 */
export function isAllowedRedirectUrl(value: string, domains: readonly string[]): boolean {
  const url = redirectUrlOrNull(value);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return domains.some((raw) => {
    const domain = raw.trim().toLowerCase();
    return domain !== '' && (host === domain || host.endsWith(`.${domain}`));
  });
}

/**
 * A parte do destino que não depende da lista: https, sem credenciais, sem porta e dentro do limite. O
 * schema Zod usa isto (a lista de domínios vive na base de dados e não cabe num schema partilhado); o
 * servidor junta-lhe a lista.
 */
export function redirectUrlOrNull(value: string): URL | null {
  if (value.length > LIMITS.redirectUrlMax) return null;
  const url = parseHttpsUrl(value);
  // Porta explícita recusada: o destino é mostrado ao visitante, e `https://banco.co.mz:8443` é o género de
  // endereço que parece o do banco e não é servido por ele.
  return url && url.port === '' ? url : null;
}

export function isRedirectUrlShape(value: string): boolean {
  return redirectUrlOrNull(value) !== null;
}

/** Token de cartão: 128 bits em base64url, ou seja, 22 caracteres. */
export function isCardToken(value: string): boolean {
  return CARD_TOKEN_PATTERN.test(value);
}

export function isSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

export function isHexColor(value: string): boolean {
  return HEX_COLOR_PATTERN.test(value);
}

export function containsLink(value: string): boolean {
  return LINK_PATTERN.test(value);
}

export function containsHtml(value: string): boolean {
  return /[<>]/.test(value);
}

/** Texto de uma linha (nomes, cargos): sem caracteres de controlo. */
export function isSingleLineText(value: string): boolean {
  return !CONTROL_PATTERN.test(value);
}

/** Texto com quebras de linha (descrição): sem outros caracteres de controlo. */
export function isMultilineText(value: string): boolean {
  return !CONTROL_EXCEPT_NEWLINE_PATTERN.test(value);
}

/** Nota opcional do envio de contacto: texto simples até 200 caracteres, sem links nem HTML (CLAUDE.md, regra 6). */
export function isValidNote(value: string): boolean {
  return value.length <= LIMITS.noteMax && isMultilineText(value) && !containsHtml(value) && !containsLink(value);
}
