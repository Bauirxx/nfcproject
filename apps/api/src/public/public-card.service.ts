// Página pública (CLAUDE.md, regra 4): lê só a vista `app.public_cards` (cartões ativos, campos públicos).
// Qualquer token ou endereço desconhecido, mal formado, inativo, perdido ou bloqueado dá o mesmo `null` (404 neutro).
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CARD_MODES,
  CONTACT_TYPES,
  DEFAULT_THEME,
  SOCIAL_PLATFORM_KEYS,
  type CardMode,
  type PublicEventType,
} from '@nfc-business/shared/constants';
import { toSafeImageUrl } from '@nfc-business/shared/links';
import { publicCardSchema, type PublicCard } from '@nfc-business/shared/schemas';
import {
  isAllowedSocialUrl,
  isCardToken,
  isRedirectDomain,
  isRedirectUrlShape,
  isSlug,
} from '@nfc-business/shared/validators';
import { buildVCard } from '@nfc-business/shared/vcard';
import { DatabaseService } from '../database/database.service';

/** Linha da vista `app.public_cards`. O `company_id` serve só para os eventos; nunca sai para o cliente. */
export interface PublicCardRow {
  card_id: string;
  token: string;
  company_id: string;
  mode: CardMode;
  redirect_url: string | null;
  profile_id: string;
  slug: string;
  display_name: string;
  title: string | null;
  company: string | null;
  bio: string | null;
  photo_url: string | null;
  theme: unknown;
  contacts: unknown;
  social_links: unknown;
  /** Já é a conjunção «serviço contratado e interruptor do perfil», calculada pela vista (T-BE-30). */
  lead_form: boolean;
}

export interface PublicTarget {
  cardId: string;
  token: string;
  companyId: string;
  profileId: string;
  slug: string;
  card: PublicCard;
}

export type PublicLookup = { token: string } | { slug: string };

const COLUMNS = `card_id, token, company_id, mode, redirect_url, profile_id, slug, display_name, title,
  company, bio, photo_url, theme, contacts, social_links, lead_form`;

const CONTACT_TYPE_SET = new Set<string>(CONTACT_TYPES);
const PLATFORM_SET = new Set<string>(SOCIAL_PLATFORM_KEYS);

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null) : [];
}

/**
 * Converte a linha da vista no contrato `PublicCard`. Defesa em profundidade: mesmo que a base de dados tenha
 * algo inesperado, só saem tipos de contacto conhecidos, redes em https de domínios permitidos e imagens seguras.
 * Devolve `null` se o resultado não cumprir o contrato.
 */
export function toPublicCard(row: PublicCardRow): PublicCard | null {
  const contacts = asArray(row.contacts)
    .filter((contact) => typeof contact.type === 'string' && CONTACT_TYPE_SET.has(contact.type) && typeof contact.value === 'string')
    .map((contact) => ({ type: contact.type, value: contact.value }));
  const socialLinks = asArray(row.social_links)
    .filter(
      (link) =>
        typeof link.platform === 'string' &&
        PLATFORM_SET.has(link.platform) &&
        typeof link.url === 'string' &&
        isAllowedSocialUrl(link.platform as (typeof SOCIAL_PLATFORM_KEYS)[number], link.url),
    )
    .map((link) => ({ platform: link.platform, url: link.url }));
  const storedTheme = typeof row.theme === 'object' && row.theme !== null ? (row.theme as Record<string, unknown>) : {};
  const theme = { ...DEFAULT_THEME, ...storedTheme };

  // Defesa em profundidade também aqui: um modo desconhecido lê-se como `profile`, e um destino que já não
  // tenha forma de destino (a lista de domínios pode ter mudado desde que foi gravado) não sai da API.
  const mode: CardMode = CARD_MODES.includes(row.mode) ? row.mode : 'profile';
  const redirectUrl =
    mode === 'redirect' && typeof row.redirect_url === 'string' && isRedirectUrlShape(row.redirect_url)
      ? row.redirect_url
      : null;

  const parsed = publicCardSchema.safeParse({
    mode: redirectUrl === null ? 'profile' : mode,
    redirectUrl,
    leadForm: row.lead_form === true,
    profileId: row.profile_id,
    displayName: row.display_name,
    title: row.title,
    company: row.company,
    bio: row.bio,
    photoUrl: toSafeImageUrl(row.photo_url),
    contacts,
    socialLinks,
    theme: { ...theme, logoUrl: toSafeImageUrl(typeof theme.logoUrl === 'string' ? theme.logoUrl : null) },
  });
  return parsed.success ? parsed.data : null;
}

/** Cada evento público corresponde a uma métrica; o `contact_sent` só é registado pelo backend no envio. */
export const DEDUPE_WINDOW_MINUTES = 30;

/**
 * Contactos aceites por cartão e por dia (T-BE-30). O limite por IP não chega: num evento com rede
 * partilhada todos os visitantes saem do mesmo endereço, e no caminho direto ao backend o IP é escolhido
 * pelo cliente (ADR-0025). Vinte num dia é muito acima do que um cartão real recebe.
 */
export const LEADS_PER_CARD_PER_DAY = 20;

/** O que o visitante deixou, já validado pelo schema partilhado. */
export interface LeadInput {
  name: string;
  email?: string | undefined;
  phone?: string | undefined;
  message?: string | undefined;
}

@Injectable()
export class PublicCardService {
  private readonly logger = new Logger('PublicCard');

  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /** Procura o cartão ativo pelo token ou pelo endereço amigável. Entradas mal formadas nem chegam à base de dados. */
  async find(lookup: PublicLookup): Promise<PublicTarget | null> {
    const byToken = 'token' in lookup;
    const key = byToken ? lookup.token : lookup.slug;
    if (byToken ? !isCardToken(key) : !isSlug(key)) return null;

    const row = await this.database.withoutContext(async (db) => {
      const result = await db.query<PublicCardRow>(
        byToken
          ? `select ${COLUMNS} from app.public_cards where token = $1 limit 1`
          : `select ${COLUMNS} from app.public_cards where slug = $1 order by card_id limit 1`,
        [key],
      );
      return result.rows[0];
    });
    if (!row) return null;

    const card = toPublicCard(row);
    if (!card) {
      // Dados fora do contrato: responde como inexistente (404 neutro) e regista sem dados pessoais.
      this.logger.warn(`Cartão público fora do contrato: ${row.card_id}`);
      return null;
    }
    return { cardId: row.card_id, token: row.token, companyId: row.company_id, profileId: row.profile_id, slug: row.slug, card };
  }

  /**
   * Resolve um domínio próprio verificado no endereço do perfil que ele serve (T-BE-31, ADR-0039).
   *
   * Lê **só** a vista `app.public_hosts`, pelo mesmo critério da `public_cards`: o que é visível sem sessão
   * está definido numa vista e não numa consulta da aplicação. Devolve `null` para tudo o resto — domínio
   * desconhecido, por verificar, de organização inativa ou mal formado.
   */
  async slugForHost(hostname: string): Promise<string | null> {
    const host = hostname.trim().toLowerCase();
    if (!isRedirectDomain(host)) return null;
    const row = await this.database.withoutContext(async (db) => {
      const result = await db.query<{ slug: string }>(
        'select slug from app.public_hosts where hostname = $1 limit 1',
        [host],
      );
      return result.rows[0];
    });
    return row ? row.slug : null;
  }

  /** vCard 4.0 gerado no servidor, com escape de todos os campos (regra 4). */
  buildVcf(target: PublicTarget, publicOrigin: string | null): string {
    return buildVCard({
      displayName: target.card.displayName,
      title: target.card.title,
      company: target.card.company,
      contacts: target.card.contacts,
      socialLinks: target.card.socialLinks,
      cardUrl: publicOrigin ? `${publicOrigin}/c/${target.token}` : null,
      revision: new Date().toISOString(),
    });
  }

  /**
   * Grava um contacto deixado no formulário público (T-BE-30, ADR-0038).
   *
   * A organização e o perfil vêm do `target`, resolvido no servidor a partir do token: o visitante nunca
   * escolhe a que organização escreve. O limite por cartão e por dia é contado **na base de dados**, e não
   * em memória, porque o backend pode correr em mais do que uma instância e o IP não é identidade de
   * confiança (ADR-0025). Devolve `false` quando o limite foi atingido — o endpoint responde 204 na mesma,
   * para não dizer a um robô o que correu mal.
   */
  async recordLead(target: PublicTarget, lead: LeadInput, ipHash: string): Promise<boolean> {
    return this.database.withContext({ companyId: target.companyId, isPlatformAdmin: false }, async (db) => {
      const recent = await db.query<{ n: number }>(
        `select count(*)::int as n from app.leads
          where card_id = $1 and created_at > now() - interval '1 day'`,
        [target.cardId],
      );
      if ((recent.rows[0]?.n ?? 0) >= LEADS_PER_CARD_PER_DAY) return false;
      await db.query(
        `insert into app.leads (company_id, profile_id, card_id, name, email, phone, message, ip_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          target.companyId,
          target.profileId,
          target.cardId,
          lead.name,
          lead.email ?? null,
          lead.phone ?? null,
          lead.message ?? null,
          ipHash,
        ],
      );
      // A estatística é registada pelo backend, como o `contact_sent` (regra 6): não há deduplicação aqui,
      // porque dois contactos deixados no mesmo cartão são dois factos distintos.
      await db.query(
        `insert into app.analytics_events (company_id, card_id, profile_id, type, ip_hash)
         values ($1, $2, $3, 'lead_submitted', $4)`,
        [target.companyId, target.cardId, target.profileId, ipHash],
      );
      return true;
    });
  }

  /**
   * Regista um evento público na empresa do cartão (resolvida no servidor), com deduplicação de 30 minutos
   * por cartão, tipo e hash do IP (regra 6).
   */
  async recordEvent(target: PublicTarget, type: PublicEventType, ipHash: string): Promise<void> {
    await this.database.withContext({ companyId: target.companyId, isPlatformAdmin: false }, (db) =>
      db.query(
        `insert into app.analytics_events (company_id, card_id, profile_id, type, ip_hash)
         select $1, $2, $3, $4, $5
          where not exists (
            select 1 from app.analytics_events
             where card_id = $2 and type = $4 and ip_hash = $5
               and created_at > now() - make_interval(mins => $6)
          )`,
        [target.companyId, target.cardId, target.profileId, type, ipHash, DEDUPE_WINDOW_MINUTES],
      ),
    );
  }
}
