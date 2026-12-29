// Gera o PDF de um aviso de pagamento (T-BE-38; ADR-0042).
//
// Gerado **no servidor**, nunca no browser: os dados são privados e o documento tem de sair exatamente do
// que a base de dados devolveu depois da RLS, não do que o cliente tiver em memória.
//
// `pdfkit` desenha o documento por coordenadas, e não a partir de HTML. É mais trabalhoso de escrever, mas
// tem uma propriedade que aqui importa: **não há motor de marcação a interpretar texto**. A descrição da
// fatura e o nome do cliente são desenhados como texto e nada mais; não existe o caminho pelo qual um campo
// com `<script>` ou com uma entidade estranha se torne outra coisa. Um gerador baseado em HTML, com um
// Chrome sem ecrã, traria esse risco, 300 MB de dependência e não caberia na instância do Render.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import type { Invoice } from '@nfc-business/shared';
import { DOCUMENT_TITLE, EMITTER, type Emitter } from './emitter';

/** Dados do destinatário, lidos da base de dados no momento de gerar. */
export type InvoiceRecipient = { readonly name: string; readonly email: string };

const A4_MARGIN = 50;
const COR_TEXTO = '#1a1a1a';
const COR_SUAVE = '#6b7280';
const COR_LINHA = '#d1d5db';
const COR_MARCA = '#2b8fc9'; // o azul do símbolo da Datatech

/**
 * O logótipo é lido do disco, não embutido em base64 no código: um PNG de 69 KB em base64 tornaria este
 * ficheiro ilegível e os seus diffs inúteis. O caminho é relativo a este módulo, e funciona nos dois sítios
 * — em desenvolvimento `__dirname` é `src/billing`, e no pacote construído é `dist`, para onde o
 * `esbuild.mjs` copia a pasta `assets`.
 */
function logotipo(): Buffer | null {
  try {
    return readFileSync(join(__dirname, 'assets', 'datatech-logo.png'));
  } catch {
    // Um logótipo em falta não pode impedir o cliente de ter o seu documento.
    return null;
  }
}

/** `12345` (centavos) → `123,45 MZN`. Inteiro até ao fim: dinheiro nunca passa por vírgula flutuante. */
export function formatAmount(cents: number, currency: string): string {
  const negativo = cents < 0;
  const abs = Math.abs(cents);
  const inteiros = Math.trunc(abs / 100).toString();
  const decimais = (abs % 100).toString().padStart(2, '0');
  const comMilhares = inteiros.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${negativo ? '-' : ''}${comMilhares},${decimais} ${currency}`;
}

/** `2026-12-29T09:21:55.462Z` → `29/12/2026`. Sem dependências de locale: o formato é fixo e conhecido. */
export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => n.toString().padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

const ESTADOS: Record<Invoice['status'], string> = {
  issued: 'POR PAGAR',
  paid: 'PAGO',
  cancelled: 'CANCELADO',
};

const METODOS: Record<string, string> = {
  mpesa: 'M-Pesa',
  emola: 'e-Mola',
  transfer: 'Transferência',
  cash: 'Numerário',
};

/** As linhas do emitente que estão preenchidas. Uma linha vazia não aparece, em vez de deixar um buraco. */
function linhasDoEmitente(e: Emitter): string[] {
  const morada = [e.address, [e.city, e.country].filter(Boolean).join(', ')].filter(Boolean);
  return [
    e.tradeName,
    e.taxId ? `NUIT: ${e.taxId}` : '',
    ...morada,
    e.phone,
    e.email,
  ].filter((l) => l.trim() !== '');
}

function linhasDePagamento(e: Emitter): string[] {
  return [
    e.payment.mpesa ? `M-Pesa: ${e.payment.mpesa}` : '',
    e.payment.emola ? `e-Mola: ${e.payment.emola}` : '',
    e.payment.bank ? `Banco: ${e.payment.bank}` : '',
  ].filter((l) => l !== '');
}

/**
 * Desenha o documento e devolve-o inteiro em memória.
 *
 * Em memória de propósito: um aviso de pagamento tem uma página e alguns kilobytes, e devolver um `Buffer`
 * deixa o controlador pôr o `Content-Length` certo e tratar um erro **antes** de começar a responder. Com
 * um fluxo, uma falha a meio deixaria o cliente com um PDF truncado e um 200 já enviado.
 */
export function buildInvoicePdf(
  invoice: Invoice,
  recipient: InvoiceRecipient,
  emitter: Emitter = EMITTER,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: A4_MARGIN,
      info: {
        Title: `${DOCUMENT_TITLE} ${invoice.reference}`,
        Author: emitter.legalName,
        Subject: invoice.description,
        Creator: 'NFC Business',
      },
    });

    const pedacos: Buffer[] = [];
    doc.on('data', (p: Buffer) => pedacos.push(p));
    doc.on('end', () => resolve(Buffer.concat(pedacos)));
    doc.on('error', reject);

    const esquerda = A4_MARGIN;
    const direita = doc.page.width - A4_MARGIN;
    const largura = direita - esquerda;

    // ---- Cabeçalho: logótipo à esquerda, emitente à direita -------------------------------------
    const logo = logotipo();
    if (logo) doc.image(logo, esquerda, A4_MARGIN, { fit: [130, 90] });

    doc.fillColor(COR_TEXTO).font('Helvetica-Bold').fontSize(12);
    doc.text(emitter.legalName, esquerda + 150, A4_MARGIN + 4, { width: largura - 150, align: 'right' });
    doc.font('Helvetica').fontSize(8.5).fillColor(COR_SUAVE);
    for (const linha of linhasDoEmitente(emitter)) {
      doc.text(linha, esquerda + 150, doc.y, { width: largura - 150, align: 'right' });
    }

    // ---- Título e referência --------------------------------------------------------------------
    const topo = Math.max(doc.y, A4_MARGIN + 95) + 18;
    doc.moveTo(esquerda, topo).lineTo(direita, topo).lineWidth(2).strokeColor(COR_MARCA).stroke();

    doc.fillColor(COR_TEXTO).font('Helvetica-Bold').fontSize(17);
    doc.text(DOCUMENT_TITLE, esquerda, topo + 16);
    doc.font('Helvetica').fontSize(10).fillColor(COR_SUAVE);
    doc.text(`N.º ${invoice.reference}`, esquerda, doc.y + 2);
    // Guardado aqui: desenhar o estado a seguir mexe no cursor, e os blocos de baixo têm de partir do fim
    // da referência e não do fim de um texto alinhado à direita.
    const yAposReferencia = doc.y;

    // Estado, alinhado à direita do título.
    const estado = ESTADOS[invoice.status];
    const corEstado = invoice.status === 'paid' ? '#15803d' : invoice.status === 'cancelled' ? '#b91c1c' : '#b45309';
    doc.font('Helvetica-Bold').fontSize(12).fillColor(corEstado);
    doc.text(estado, esquerda, topo + 18, { width: largura, align: 'right' });

    // ---- Destinatário e datas --------------------------------------------------------------------
    const yBlocos = yAposReferencia + 26;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(COR_SUAVE).text('PARA', esquerda, yBlocos);
    doc.font('Helvetica').fontSize(10.5).fillColor(COR_TEXTO);
    doc.text(recipient.name, esquerda, doc.y + 2, { width: largura / 2 - 10 });
    if (recipient.email) doc.fontSize(9).fillColor(COR_SUAVE).text(recipient.email, { width: largura / 2 - 10 });

    const meio = esquerda + largura / 2 + 10;
    const datas: Array<[string, string]> = [
      ['Data de emissão', formatDate(invoice.issuedAt)],
      ['Vencimento', formatDate(invoice.dueDate)],
    ];
    if (invoice.paidAt) datas.push(['Pago em', formatDate(invoice.paidAt)]);
    let yData = yBlocos;
    for (const [rotulo, valor] of datas) {
      doc.font('Helvetica').fontSize(9).fillColor(COR_SUAVE).text(rotulo, meio, yData, { width: 120 });
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COR_TEXTO)
        .text(valor, meio + 120, yData, { width: largura / 2 - 130, align: 'right' });
      yData += 15;
    }

    // ---- Descrição e valor -----------------------------------------------------------------------
    const yTabela = Math.max(doc.y, yData) + 22;
    doc.rect(esquerda, yTabela, largura, 22).fill('#f3f4f6');
    doc.font('Helvetica-Bold').fontSize(9).fillColor(COR_SUAVE);
    doc.text('DESCRIÇÃO', esquerda + 10, yTabela + 7, { width: largura - 140 });
    doc.text('VALOR', esquerda + largura - 120, yTabela + 7, { width: 110, align: 'right' });

    doc.font('Helvetica').fontSize(10.5).fillColor(COR_TEXTO);
    const yLinha = yTabela + 32;
    doc.text(invoice.description, esquerda + 10, yLinha, { width: largura - 150 });
    const fimDescricao = doc.y;
    doc.text(formatAmount(invoice.amountCents, invoice.currency), esquerda + largura - 120, yLinha, {
      width: 110,
      align: 'right',
    });
    const yFim = Math.max(fimDescricao, yLinha + 14) + 8;
    doc.moveTo(esquerda, yFim).lineTo(direita, yFim).lineWidth(0.5).strokeColor(COR_LINHA).stroke();

    // ---- Totais ----------------------------------------------------------------------------------
    const emFalta = invoice.amountCents - invoice.paidCents;
    const totais: Array<[string, string, boolean]> = [
      ['Total', formatAmount(invoice.amountCents, invoice.currency), false],
      ['Pago', formatAmount(invoice.paidCents, invoice.currency), false],
      ['Em falta', formatAmount(Math.max(emFalta, 0), invoice.currency), true],
    ];
    let yTotal = yFim + 12;
    for (const [rotulo, valor, destaque] of totais) {
      doc.font(destaque ? 'Helvetica-Bold' : 'Helvetica').fontSize(destaque ? 11.5 : 10);
      doc.fillColor(destaque ? COR_TEXTO : COR_SUAVE);
      doc.text(rotulo, esquerda + largura - 280, yTotal, { width: 160, align: 'right' });
      doc.text(valor, esquerda + largura - 110, yTotal, { width: 110, align: 'right' });
      yTotal += destaque ? 20 : 16;
    }

    // ---- Pagamentos registados --------------------------------------------------------------------
    if (invoice.payments.length > 0) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(COR_SUAVE).text('PAGAMENTOS REGISTADOS', esquerda, yTotal + 14);
      let yPag = doc.y + 6;
      for (const p of invoice.payments) {
        const metodo = METODOS[p.method] ?? p.method;
        const ref = p.reference ? ` · ref. ${p.reference}` : '';
        doc.font('Helvetica').fontSize(9.5).fillColor(COR_TEXTO);
        doc.text(`${formatDate(p.paidAt)} · ${metodo}${ref}`, esquerda, yPag, { width: largura - 120 });
        doc.text(formatAmount(p.amountCents, invoice.currency), esquerda + largura - 110, yPag, {
          width: 110,
          align: 'right',
        });
        yPag = doc.y + 4;
      }
      yTotal = yPag;
    }

    // ---- Como pagar, e a nota ---------------------------------------------------------------------
    const pagamento = linhasDePagamento(emitter);
    if (pagamento.length > 0 && invoice.status !== 'paid' && invoice.status !== 'cancelled') {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(COR_SUAVE).text('COMO PAGAR', esquerda, yTotal + 16);
      doc.font('Helvetica').fontSize(9.5).fillColor(COR_TEXTO);
      for (const linha of pagamento) doc.text(linha, esquerda, doc.y + 2, { width: largura });
    }

    if (invoice.note) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(COR_SUAVE).text('NOTA', esquerda, doc.y + 16);
      doc.font('Helvetica').fontSize(9.5).fillColor(COR_TEXTO).text(invoice.note, esquerda, doc.y + 2, { width: largura });
    }

    // ---- Rodapé -----------------------------------------------------------------------------------
    const yRodape = doc.page.height - A4_MARGIN - 26;
    doc.moveTo(esquerda, yRodape).lineTo(direita, yRodape).lineWidth(0.5).strokeColor(COR_LINHA).stroke();
    doc.font('Helvetica').fontSize(7.5).fillColor(COR_SUAVE);
    doc.text(
      'Este documento é um aviso de pagamento e não substitui uma factura fiscal.',
      esquerda,
      yRodape + 8,
      { width: largura, align: 'center' },
    );

    doc.end();
  });
}
