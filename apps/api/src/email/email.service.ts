// Email transacional pelo Resend (CLAUDE.md, «Módulo de envio de contacto» e regra 5). Modelo fixo, texto do
// utilizador sempre escapado, VCF em anexo e cabeçalhos de cancelamento (RFC 8058).
//
// Com `EMAIL_TRANSPORT=ficheiro` o email é escrito em disco em vez de enviado (ADR-0030): é o que permite
// exercitar o canal email no stack local sem nenhuma chave e sem nada sair da máquina. Em produção essa
// variável é recusada no arranque — um envio que fica num ficheiro é um envio que ninguém recebe.
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ENV, type Env } from '../config/env';

export interface ContactEmail {
  to: string;
  subject: string;
  /** Mensagem já montada pelo modelo fixo (`buildShareMessage`). */
  text: string;
  cardUrl: string;
  unsubscribeUrl: string;
  vcf: { filename: string; content: string };
}

/** Escapa texto para HTML (nome, nota e mensagem do utilizador nunca entram como HTML). */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Corpo HTML do modelo fixo: só o link do cartão e o link de cancelamento são ligações. */
export function renderContactEmailHtml(email: Pick<ContactEmail, 'text' | 'cardUrl' | 'unsubscribeUrl'>): string {
  const paragraphs = escapeHtml(email.text)
    .split('\n')
    .map((line) => (line === escapeHtml(email.cardUrl) ? `<a href="${escapeHtml(email.cardUrl)}">${line}</a>` : line))
    .join('<br>');
  return [
    '<!doctype html><html lang="pt"><body style="font-family:Arial,sans-serif;color:#0f172a">',
    `<p>${paragraphs}</p>`,
    '<p style="color:#64748b;font-size:12px">O contacto segue também em anexo (ficheiro .vcf).</p>',
    `<p style="color:#64748b;font-size:12px"><a href="${escapeHtml(email.unsubscribeUrl)}">Não quero receber mais contactos</a></p>`,
    '</body></html>',
  ].join('');
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger('Email');
  private readonly apiKey: string | null;
  private readonly from: string;
  private readonly localDir: string | null;

  constructor(@Inject(ENV) env: Env) {
    this.apiKey = env.RESEND_API_KEY ?? null;
    this.from = env.EMAIL_FROM;
    // `loadEnv` já garante que o transporte `ficheiro` vem com a pasta e nunca em produção.
    this.localDir = env.EMAIL_TRANSPORT === 'ficheiro' ? (env.EMAIL_LOCAL_DIR ?? null) : null;
  }

  get configured(): boolean {
    return this.localDir !== null || this.apiKey !== null;
  }

  /** Envia o email; qualquer falha do fornecedor é um 503 genérico (o envio não fica registado). */
  async sendContact(email: ContactEmail, fetcher: typeof fetch = fetch): Promise<void> {
    if (!this.configured) throw new ServiceUnavailableException({ error: { code: 'email_unavailable' } });
    const sent = await this.post(
      {
        from: this.from,
        to: [email.to],
        subject: email.subject,
        text: `${email.text}\n\nNão quer receber mais contactos? ${email.unsubscribeUrl}`,
        html: renderContactEmailHtml(email),
        attachments: [{ filename: email.vcf.filename, content: Buffer.from(email.vcf.content, 'utf8').toString('base64') }],
        headers: {
          'List-Unsubscribe': `<${email.unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      },
      fetcher,
    );
    if (!sent) throw new ServiceUnavailableException({ error: { code: 'email_unavailable' } });
  }

  /** Alerta de operação para a equipa (ADR-0021): só texto simples. Devolve `false` se não saiu. */
  async sendAlert(to: string, subject: string, text: string, fetcher: typeof fetch = fetch): Promise<boolean> {
    if (!this.configured) return false;
    return this.post({ from: this.from, to: [to], subject, text }, fetcher);
  }

  private async post(payload: Record<string, unknown>, fetcher: typeof fetch): Promise<boolean> {
    if (this.localDir !== null) return this.write(this.localDir, payload);
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    }).catch((error: unknown) => {
      this.logger.error(`Resend indisponível: ${error instanceof Error ? error.message : 'erro'}`);
      return null;
    });
    if (!response?.ok) {
      if (response) this.logger.error(`Resend recusou o envio: estado ${response.status}`);
      return false;
    }
    return true;
  }

  /**
   * Escreve o email numa pasta, em vez de o enviar (ADR-0030). Dois ficheiros por email: o `.html`, que
   * abre no browser e mostra o que o destinatário veria, e o `.vcf` do anexo, quando existe.
   *
   * O corpo HTML vem já escapado de `renderContactEmailHtml`; os cabeçalhos que esta função acrescenta
   * passam pelo mesmo `escapeHtml`, porque o assunto e o nome do destinatário são texto do utilizador.
   */
  private async write(dir: string, payload: Record<string, unknown>): Promise<boolean> {
    const to = Array.isArray(payload.to) ? payload.to.join(', ') : String(payload.to ?? '');
    const subject = String(payload.subject ?? '(sem assunto)');
    const text = String(payload.text ?? '');
    const html = typeof payload.html === 'string' ? payload.html : `<pre>${escapeHtml(text)}</pre>`;
    const anexos = Array.isArray(payload.attachments) ? (payload.attachments as { filename?: string; content?: string }[]) : [];
    const nome = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
    const cabecalho = [
      '<div style="font:13px/1.6 monospace;background:#f1f5f9;padding:12px;margin-bottom:16px">',
      `<b>De:</b> ${escapeHtml(this.from)}<br>`,
      `<b>Para:</b> ${escapeHtml(to)}<br>`,
      `<b>Assunto:</b> ${escapeHtml(subject)}<br>`,
      ...anexos.map((anexo) => `<b>Anexo:</b> ${escapeHtml(anexo.filename ?? 'anexo')} (ficheiro ao lado deste)<br>`),
      '<b>Nota:</b> este email não foi enviado — EMAIL_TRANSPORT=ficheiro (ADR-0030).',
      '</div>',
    ].join('');
    try {
      await mkdir(dir, { recursive: true });
      // O cabeçalho entra **dentro** do `<body>`: antes do `<!doctype>` era HTML inválido.
      const pagina = html.includes('<body') ? html.replace(/(<body[^>]*>)/, `$1${cabecalho}`) : cabecalho + html;
      await writeFile(join(dir, `${nome}.html`), pagina, { mode: 0o640 });
      for (const anexo of anexos) {
        if (!anexo.content) continue;
        const seguro = (anexo.filename ?? 'anexo').replace(/[^A-Za-z0-9._-]/g, '_');
        await writeFile(join(dir, `${nome}-${seguro}`), Buffer.from(anexo.content, 'base64'), { mode: 0o640 });
      }
      this.logger.log(`Email escrito em ${join(dir, `${nome}.html`)} (não enviado: EMAIL_TRANSPORT=ficheiro)`);
      return true;
    } catch (error) {
      this.logger.error(`Falha a escrever o email: ${error instanceof Error ? error.message : 'erro'}`);
      return false;
    }
  }
}
