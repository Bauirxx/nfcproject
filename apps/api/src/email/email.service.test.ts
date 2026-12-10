// Transporte do email (regra 5 e ADR-0030). O modelo fixo e o escape do HTML estão provados em
// `contact-sending.test.ts`; aqui prova-se a escolha do transporte e o que o transporte `ficheiro` escreve.
import { readdir, readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../config/env';
import { EmailService, type ContactEmail } from './email.service';

const email: ContactEmail = {
  to: 'cliente@exemplo.test',
  subject: 'Contacto de Paula Machava',
  text: 'Olá\nhttps://nfc.test/c/AbCdEfGhIjKlMnOpQrStUv',
  cardUrl: 'https://nfc.test/c/AbCdEfGhIjKlMnOpQrStUv',
  unsubscribeUrl: 'https://nfc.test/api/unsubscribe/x',
  vcf: { filename: 'paula-machava.vcf', content: 'BEGIN:VCARD\r\nEND:VCARD\r\n' },
};

describe('EmailService: escolha do transporte', () => {
  it('sem chave e sem pasta não está configurado e o envio dá 503', async () => {
    const service = new EmailService(loadEnv({}));
    expect(service.configured).toBe(false);
    await expect(service.sendContact(email)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(await service.sendAlert('ops@exemplo.test', 'a', 'b')).toBe(false);
  });

  it('com a chave do Resend envia pela API e não escreve nada', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 200 }));
    const service = new EmailService(loadEnv({ RESEND_API_KEY: 're_'.padEnd(20, 'x') }));
    await service.sendContact(email, fetcher as unknown as typeof fetch);
    expect(fetcher).toHaveBeenCalledWith('https://api.resend.com/emails', expect.objectContaining({ method: 'POST' }));
  });
});

describe('EmailService: transporte ficheiro (ADR-0030)', () => {
  let dir: string;
  let service: EmailService;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'emails-'));
    service = new EmailService(loadEnv({ EMAIL_TRANSPORT: 'ficheiro', EMAIL_LOCAL_DIR: dir }));
  });

  it('está configurado sem nenhuma chave e não chama a rede', async () => {
    const fetcher = vi.fn();
    expect(service.configured).toBe(true);
    await service.sendContact(email, fetcher as unknown as typeof fetch);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('escreve o email e o anexo, com o destinatário e o assunto no cabeçalho', async () => {
    await service.sendContact(email);
    const ficheiros = await readdir(dir);
    const html = ficheiros.find((nome) => nome.endsWith('.html'));
    const vcf = ficheiros.find((nome) => nome.endsWith('.vcf'));
    expect(html).toBeDefined();
    expect(vcf).toBeDefined();

    const corpo = await readFile(join(dir, html!), 'utf8');
    expect(corpo).toContain('cliente@exemplo.test');
    expect(corpo).toContain('Contacto de Paula Machava');
    expect(corpo).toContain('EMAIL_TRANSPORT=ficheiro');
    expect(corpo).toContain(email.cardUrl);
    expect(await readFile(join(dir, vcf!), 'utf8')).toBe(email.vcf.content);
  });

  it('escapa o assunto e o destinatário: nada do utilizador entra como HTML', async () => {
    await service.sendContact({ ...email, to: 'a@b.test', subject: '<img src=x onerror=alert(1)>' });
    const [html] = (await readdir(dir)).filter((nome) => nome.endsWith('.html'));
    const corpo = await readFile(join(dir, html!), 'utf8');
    expect(corpo).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(corpo).not.toContain('<img src=x');
  });

  it('um alerta de operação também fica em ficheiro, em texto simples', async () => {
    expect(await service.sendAlert('ops@exemplo.test', 'Pico de envios', 'sends_15min=50')).toBe(true);
    const [html] = (await readdir(dir)).filter((nome) => nome.endsWith('.html'));
    expect(await readFile(join(dir, html!), 'utf8')).toContain('sends_15min=50');
  });

  it('se a pasta não puder ser escrita, o envio dá 503 e não finge ter saído', async () => {
    const semPermissao = new EmailService(loadEnv({ EMAIL_TRANSPORT: 'ficheiro', EMAIL_LOCAL_DIR: '/dev/null/impossivel' }));
    await expect(semPermissao.sendContact(email)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
