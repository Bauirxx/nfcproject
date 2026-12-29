import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '@nfc-business/shared';
import { buildInvoicePdf, formatAmount, formatDate } from './invoice-pdf';
import type { Emitter } from './emitter';

/**
 * O texto de um PDF vive em fluxos comprimidos com Flate. Para as afirmações valerem alguma coisa é preciso
 * descomprimi-los: sem isto, um teste só conseguiria dizer «saiu um ficheiro», que é o que já se sabe.
 */
function textoDoPdf(pdf: Buffer): string {
  let saida = '';
  let i = 0;
  while (true) {
    const inicio = pdf.indexOf('stream', i);
    if (inicio === -1) break;
    // O que vem depois de `stream` é \r\n ou \n.
    let dados = inicio + 'stream'.length;
    if (pdf[dados] === 0x0d) dados += 1;
    if (pdf[dados] === 0x0a) dados += 1;
    const fim = pdf.indexOf('endstream', dados);
    if (fim === -1) break;
    try {
      const conteudo = inflateSync(pdf.subarray(dados, fim)).toString('latin1');
      // O logótipo também vem comprimido com Flate, e descomprimido é ruído binário cheio de parênteses.
      // Só interessam os fluxos de conteúdo, que são quase todos caracteres imprimíveis.
      const imprimiveis = (conteudo.match(/[\x20-\x7e\n\r\t]/g) ?? []).length;
      if (conteudo.length > 0 && imprimiveis / conteudo.length > 0.9) saida += conteudo;
    } catch {
      // Nem todo o fluxo é Flate. Ignorar é o correto.
    }
    i = fim + 'endstream'.length;
  }
  return saida;
}

/**
 * O pdfkit não escreve o texto entre parênteses: escreve-o em hexadecimal dentro de arrays `TJ`, partido em
 * pedaços com os ajustes de espacejamento pelo meio — `[<4461746154> 60 <6563> ...] TJ`. Junta-se o
 * hexadecimal todo e lê-se em latin1, que para o alfabeto português coincide com a codificação das fontes
 * padrão do PDF (`á` é 0xE1 nas duas).
 */
function legivel(pdf: Buffer): string {
  const bruto = textoDoPdf(pdf);
  return [...bruto.matchAll(/<([0-9A-Fa-f]+)>/g)]
    .map((m) => Buffer.from(m[1]!, 'hex').toString('latin1'))
    .join('');
}

const EMITENTE_DE_TESTE: Emitter = {
  legalName: 'DataTech Informática',
  tradeName: '',
  taxId: '400123456',
  address: 'Av. Teste, 100',
  city: 'Maputo',
  country: 'Moçambique',
  phone: '+258 84 000 0000',
  email: 'facturacao@exemplo.test',
  payment: { mpesa: '+258 84 111 1111', emola: '', bank: '' },
};

const FATURA: Invoice = {
  id: 'inv_abc1234567',
  reference: 'FT-2026-0042',
  companyId: 'co_cliente01',
  companyName: 'Cliente Lda',
  description: 'Cartões NFC — 50 unidades',
  amountCents: 1_234_56,
  currency: 'MZN',
  status: 'issued',
  dueDate: '2027-01-15',
  issuedAt: '2026-12-29T09:21:55.462Z',
  paidAt: null,
  note: null,
  paidCents: 0,
  payments: [],
};

const DESTINATARIO = { name: 'Cliente Lda', email: 'cliente@exemplo.test' };

describe('formatAmount', () => {
  it('converte centavos em inteiros, sem vírgula flutuante', () => {
    expect(formatAmount(0, 'MZN')).toBe('0,00 MZN');
    expect(formatAmount(5, 'MZN')).toBe('0,05 MZN');
    expect(formatAmount(1_00, 'MZN')).toBe('1,00 MZN');
    expect(formatAmount(1_234_56, 'MZN')).toBe('1 234,56 MZN');
    expect(formatAmount(1_000_000_00, 'MZN')).toBe('1 000 000,00 MZN');
    expect(formatAmount(100_000_000_00, 'MZN')).toBe('100 000 000,00 MZN');
  });

  it('o valor mais perigoso: o que a vírgula flutuante estragaria', () => {
    // 0.1 + 0.2 em vírgula flutuante dá 0.30000000000000004. Em centavos, 10 + 20 = 30. Sempre.
    expect(formatAmount(10 + 20, 'MZN')).toBe('0,30 MZN');
  });

  it('negativos mantêm o sinal à frente', () => {
    expect(formatAmount(-50, 'MZN')).toBe('-0,50 MZN');
  });
});

describe('formatDate', () => {
  it('formata em dia/mês/ano', () => {
    expect(formatDate('2026-12-29T09:21:55.462Z')).toBe('29/12/2026');
    expect(formatDate('2027-01-05')).toBe('05/01/2027');
  });

  it('o que não é data não rebenta o documento', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('não é uma data')).toBe('—');
  });
});

describe('buildInvoicePdf', () => {
  it('produz um PDF válido', async () => {
    const pdf = await buildInvoicePdf(FATURA, DESTINATARIO, EMITENTE_DE_TESTE);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-6).toString().trim()).toBe('%%EOF');
    expect(pdf.length).toBeGreaterThan(2000);
  });

  it('o documento leva a referência, o valor, o cliente e o emitente', async () => {
    const texto = legivel(await buildInvoicePdf(FATURA, DESTINATARIO, EMITENTE_DE_TESTE));
    expect(texto).toContain('FT-2026-0042');
    expect(texto).toContain('1 234,56 MZN');
    expect(texto).toContain('Cliente Lda');
    expect(texto).toContain('cliente@exemplo.test');
    expect(texto).toContain('400123456');
    expect(texto).toContain('AVISO DE PAGAMENTO');
  });

  it('diz que não é uma factura fiscal, e isso não é opcional', async () => {
    const texto = legivel(await buildInvoicePdf(FATURA, DESTINATARIO, EMITENTE_DE_TESTE));
    expect(texto).toContain('não substitui uma factura fiscal');
  });

  it('o estado aparece conforme a fatura', async () => {
    const porPagar = legivel(await buildInvoicePdf(FATURA, DESTINATARIO, EMITENTE_DE_TESTE));
    expect(porPagar).toContain('POR PAGAR');

    const paga = legivel(
      await buildInvoicePdf(
        { ...FATURA, status: 'paid', paidCents: FATURA.amountCents, paidAt: '2026-12-30T10:00:00.000Z' },
        DESTINATARIO,
        EMITENTE_DE_TESTE,
      ),
    );
    expect(paga).toContain('PAGO');
    expect(paga).toContain('30/12/2026');

    const cancelada = legivel(await buildInvoicePdf({ ...FATURA, status: 'cancelled' }, DESTINATARIO, EMITENTE_DE_TESTE));
    expect(cancelada).toContain('CANCELADO');
  });

  it('mostra como pagar só enquanto há o que pagar', async () => {
    const porPagar = legivel(await buildInvoicePdf(FATURA, DESTINATARIO, EMITENTE_DE_TESTE));
    expect(porPagar).toContain('COMO PAGAR');
    expect(porPagar).toContain('+258 84 111 1111');

    const paga = legivel(
      await buildInvoicePdf({ ...FATURA, status: 'paid', paidCents: FATURA.amountCents }, DESTINATARIO, EMITENTE_DE_TESTE),
    );
    expect(paga).not.toContain('COMO PAGAR');
  });

  it('lista os pagamentos registados e o que falta', async () => {
    const texto = legivel(
      await buildInvoicePdf(
        {
          ...FATURA,
          paidCents: 1_000_00,
          payments: [
            {
              id: 'pay_1234567890',
              invoiceId: FATURA.id,
              method: 'mpesa',
              reference: 'ABC123',
              amountCents: 1_000_00,
              paidAt: '2026-12-30T08:00:00.000Z',
              note: null,
            } as Invoice['payments'][number],
          ],
        },
        DESTINATARIO,
        EMITENTE_DE_TESTE,
      ),
    );
    expect(texto).toContain('PAGAMENTOS REGISTADOS');
    expect(texto).toContain('M-Pesa');
    expect(texto).toContain('ABC123');
    // Em falta: 1234,56 - 1000,00 = 234,56
    expect(texto).toContain('234,56 MZN');
  });

  it('as linhas do emitente que estão por preencher não deixam buracos', async () => {
    const vazio: Emitter = {
      ...EMITENTE_DE_TESTE,
      taxId: '',
      address: '',
      phone: '',
      email: '',
      payment: { mpesa: '', emola: '', bank: '' },
    };
    const texto = legivel(await buildInvoicePdf(FATURA, DESTINATARIO, vazio));
    expect(texto).toContain('DataTech Informática');
    expect(texto).not.toContain('NUIT:');
    expect(texto).not.toContain('COMO PAGAR');
    // E continua a ser um documento utilizável.
    expect(texto).toContain('FT-2026-0042');
  });

  it('uma descrição com marcação é desenhada como texto, não interpretada', async () => {
    const texto = legivel(
      await buildInvoicePdf(
        { ...FATURA, description: '<script>alert(1)</script> & <b>negrito</b>' },
        DESTINATARIO,
        EMITENTE_DE_TESTE,
      ),
    );
    expect(texto).toContain('<script>alert(1)</script>');
    expect(texto).toContain('<b>negrito</b>');
  });
});
