import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import {
  publicEventRequestSchema,
  publicLeadRequestSchema,
  type PublicCard,
  type PublicEventRequest,
  type PublicHost,
  type PublicLeadRequest,
} from '@nfc-business/shared/schemas';
import type { Request, Response } from 'express';
import { clientIp } from '../common/client-ip';
import { developmentIpSecret, hashIp } from '../common/ip-hash';
import { Public } from '../common/public.decorator';
import { enforceRateLimit, FixedWindowRateLimiter } from '../common/rate-limiter';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ENV, type Env } from '../config/env';
import { PublicCardService, type PublicLookup, type PublicTarget } from './public-card.service';

/** 60 pedidos por minuto por IP nas rotas públicas (regra 4). */
export const PUBLIC_RATE_LIMIT = 60;
/**
 * Eventos por minuto e por cartão, independentemente do IP. O limite por IP não basta: o backend do
 * Render é publicamente acessível e, nesse caminho direto, o `X-Forwarded-For` é escolhido pelo
 * cliente (ADR-0025), logo o IP não é uma identidade de confiança. Uma visita real gera um `view` e,
 * no máximo, alguns cliques; 120 por minuto no mesmo cartão é folgado até numa feira movimentada e
 * limita a inflação das estatísticas.
 */
export const PUBLIC_EVENTS_PER_CARD = 120;
/**
 * Contactos deixados por hora e por IP (T-BE-30). Muito mais apertado do que os eventos: isto escreve dados
 * de uma pessoa numa tabela de cliente, e ninguém preenche cinco formulários numa hora de boa fé.
 */
export const PUBLIC_LEADS_PER_IP_PER_HOUR = 5;
const CACHE_CONTROL = 'public, max-age=60';

/**
 * Rotas públicas, sem sessão (regras 4 e 6): página do cartão, VCF e eventos. Respostas em cache durante 60 s,
 * `noindex` por defeito e o mesmo 404 neutro para tudo o que não seja um cartão ativo.
 */
@Public()
@Controller('public')
export class PublicController {
  private readonly pageLimiter = new FixedWindowRateLimiter(PUBLIC_RATE_LIMIT, 60_000);
  private readonly eventLimiter = new FixedWindowRateLimiter(PUBLIC_RATE_LIMIT, 60_000);
  private readonly cardEventLimiter = new FixedWindowRateLimiter(PUBLIC_EVENTS_PER_CARD, 60_000);
  private readonly leadLimiter = new FixedWindowRateLimiter(PUBLIC_LEADS_PER_IP_PER_HOUR, 3_600_000);
  private readonly ipSecret: string;
  private readonly publicOrigin: string | null;
  /** Segredo do proxy do Vercel (ADR-0041); `null` desliga a verificação e mantém o comportamento antigo. */
  private readonly edgeSecret: string | null;

  constructor(
    @Inject(PublicCardService) private readonly cards: PublicCardService,
    @Inject(ENV) env: Env,
  ) {
    this.ipSecret = env.IP_HASH_SECRET ?? developmentIpSecret();
    this.publicOrigin = env.PUBLIC_APP_URL ?? null;
    this.edgeSecret = env.EDGE_SHARED_SECRET ?? null;
  }

  @Get('cards/:token')
  cardByToken(@Param('token') token: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.card({ token }, req, res);
  }

  @Get('cards/:token/contact.vcf')
  vcfByToken(@Param('token') token: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.vcf({ token }, req, res);
  }

  @Get('profiles/:slug')
  cardBySlug(@Param('slug') slug: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.card({ slug }, req, res);
  }

  @Get('profiles/:slug/contact.vcf')
  vcfBySlug(@Param('slug') slug: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.vcf({ slug }, req, res);
  }

  /** Lista fechada de eventos. Responde sempre 204, exista ou não o cartão, para não revelar nada. */
  @Post('events')
  @HttpCode(204)
  async event(
    @Body(new ZodValidationPipe(publicEventRequestSchema)) body: PublicEventRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    enforceRateLimit(this.eventLimiter, clientIp(req, this.edgeSecret), res);
    // Guardado como hash: a chave do limite não retém o token nem o slug em memória.
    enforceRateLimit(this.cardEventLimiter, hashIp(this.ipSecret, 'token' in body ? body.token : body.slug), res);
    res.setHeader('Cache-Control', 'no-store');
    const target = await this.cards.find('token' in body ? { token: body.token } : { slug: body.slug });
    if (target) await this.cards.recordEvent(target, body.type, hashIp(this.ipSecret, clientIp(req, this.edgeSecret)));
  }

  /**
   * Domínio próprio -> endereço do perfil (T-BE-31, ADR-0039). A página carregada na raiz de um domínio de
   * cliente pergunta aqui que perfil mostrar. Devolve só o `slug`; qualquer domínio desconhecido, por
   * verificar ou de organização inativa dá o mesmo 404 neutro das outras rotas públicas.
   */
  @Get('hosts/:host')
  async host(
    @Param('host') host: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PublicHost> {
    enforceRateLimit(this.pageLimiter, clientIp(req, this.edgeSecret), res);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const slug = await this.cards.slugForHost(host);
    if (slug === null) {
      res.setHeader('Cache-Control', 'no-store');
      throw new NotFoundException({ error: { code: 'not_found' } });
    }
    res.setHeader('Cache-Control', CACHE_CONTROL);
    return { slug };
  }

  /**
   * O visitante deixa o seu contacto (T-BE-30, ADR-0038). **Responde sempre 204**, como os eventos: exista ou
   * não o cartão, esteja ou não o formulário ligado, tenha ou não o limite sido atingido. Um formulário
   * público que distingue casos na resposta é um enumerador de cartões e um medidor de limites servido a
   * quem o quiser abusar.
   *
   * O que é recusado antes de chegar à base de dados: o corpo fora do contrato (422 do `ValidationPipe`, a
   * única exceção à regra do 204 — é um erro do programador, não informação sobre o cartão), o campo-
   * -armadilha preenchido, o limite por IP e, dentro do serviço, o limite por cartão e por dia.
   */
  @Post('leads')
  @HttpCode(204)
  async lead(
    @Body(new ZodValidationPipe(publicLeadRequestSchema)) body: PublicLeadRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    enforceRateLimit(this.leadLimiter, clientIp(req, this.edgeSecret), res);
    res.setHeader('Cache-Control', 'no-store');
    // Campo-armadilha: nenhuma pessoa o vê, por isso quem o preenche não é pessoa. Mesma resposta, sem gravar.
    if (typeof body.website === 'string' && body.website !== '') return;
    const target = await this.cards.find('token' in body ? { token: body.token } : { slug: body.slug });
    if (!target || !target.card.leadForm) return;
    await this.cards.recordLead(
      target,
      { name: body.name, email: body.email, phone: body.phone, message: body.message },
      hashIp(this.ipSecret, clientIp(req, this.edgeSecret)),
    );
  }

  private async card(lookup: PublicLookup, req: Request, res: Response): Promise<PublicCard> {
    const target = await this.resolve(lookup, req, res);
    res.setHeader('Cache-Control', CACHE_CONTROL);
    return target.card;
  }

  private async vcf(lookup: PublicLookup, req: Request, res: Response): Promise<string> {
    const target = await this.resolve(lookup, req, res);
    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    // O slug só tem [a-z0-9-] (isSlug), por isso é seguro no nome do ficheiro.
    res.setHeader('Content-Disposition', `attachment; filename="${target.slug}.vcf"`);
    res.setHeader('Cache-Control', CACHE_CONTROL);
    return this.cards.buildVcf(target, this.publicOrigin);
  }

  private async resolve(lookup: PublicLookup, req: Request, res: Response): Promise<PublicTarget> {
    enforceRateLimit(this.pageLimiter, clientIp(req, this.edgeSecret), res);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const target = await this.cards.find(lookup);
    if (!target) {
      res.setHeader('Cache-Control', 'no-store');
      throw new NotFoundException({ error: { code: 'not_found' } });
    }
    return target;
  }
}

