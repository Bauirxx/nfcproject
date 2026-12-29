// Quem emite o documento: a empresa que presta o serviço e cobra (a Datatech).
//
// ----------------------------------------------------------------------------------------------------
// POR PREENCHER. As linhas vazias simplesmente não aparecem no documento, por isso o PDF já funciona
// assim — mas um aviso de pagamento sem NUIT nem morada tem pouco valor para o cliente. Preencher aqui
// é a única coisa que falta, e não precisa de mais nada do que escrever o texto entre as aspas.
// ----------------------------------------------------------------------------------------------------
//
// Isto fica em código e não na base de dados de propósito: é um só emitente, muda uma vez por ano e, numa
// migração, seria uma linha solitária numa tabela de uma linha. Se um dia a plataforma for revendida por
// terceiros, passa a dados — e aí é uma decisão com ADR, não uma conveniência.
export type Emitter = {
  /** Nome legal, como aparece nos documentos oficiais. */
  readonly legalName: string;
  /** Nome comercial, se for diferente do legal. Vazio esconde a linha. */
  readonly tradeName: string;
  /** Número Único de Identificação Tributária. Vazio esconde a linha. */
  readonly taxId: string;
  readonly address: string;
  readonly city: string;
  readonly country: string;
  readonly phone: string;
  readonly email: string;
  /** Como o cliente paga. Cada linha vazia é omitida. */
  readonly payment: {
    readonly mpesa: string;
    readonly emola: string;
    readonly bank: string;
  };
};

export const EMITTER: Emitter = {
  legalName: 'DataTech Informática',
  tradeName: '',
  taxId: '', // NUIT — por preencher
  address: '', // morada — por preencher
  city: 'Maputo',
  country: 'Moçambique',
  phone: '', // telefone — por preencher
  email: '', // email — por preencher
  payment: {
    mpesa: '', // número M-Pesa — por preencher
    emola: '', // número e-Mola — por preencher
    bank: '', // conta bancária (banco, IBAN/NIB) — por preencher
  },
};

/**
 * O título do documento.
 *
 * É **«Aviso de pagamento»** e não «Factura» por uma razão deliberada: em Moçambique uma factura no sentido
 * fiscal tem requisitos legais (NUIT das duas partes, numeração certificada, menções obrigatórias) que um
 * PDF gerado por nós não cumpre só por levar esse título — e a tabela `app.companies` nem sequer guarda o
 * NUIT do cliente. Chamar factura a isto daria ao cliente um documento que ele não pode usar perante as
 * Finanças, e a quem o emite uma falsa sensação de conformidade.
 *
 * Para passar a emitir facturas a sério é preciso, no mínimo: o NUIT do cliente na base de dados, uma série
 * e numeração certificadas, e confirmação de um contabilista. Isso é uma tarefa com ADR, não uma troca de
 * texto aqui.
 */
export const DOCUMENT_TITLE = 'AVISO DE PAGAMENTO';
