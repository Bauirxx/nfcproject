// Faturação e pagamentos (T-BE-32, ADR-0040).
import type { InvoiceStatus, PaymentMethod } from '@nfc-business/shared/constants';

export const invoiceStatusLabels: Record<InvoiceStatus, string> = {
  issued: 'Emitida',
  paid: 'Paga',
  cancelled: 'Cancelada',
};

export const paymentMethodLabels: Record<PaymentMethod, string> = {
  mpesa: 'M-Pesa',
  emola: 'e-Mola',
  transfer: 'Transferência bancária',
  cash: 'Numerário',
};

export const billingTexts = {
  title: 'Faturação',
  description:
    'Faturas emitidas e pagamentos registados. O pagamento é confirmado à mão pelo operador depois de o receber: a plataforma regista o que foi faturado e o que foi pago, e não cobra nada por si.',
  clientDescription: 'As faturas emitidas à sua organização e os pagamentos já registados.',
  filters: {
    status: 'Estado',
    statusAll: 'Todos os estados',
    company: 'Cliente',
    companyAll: 'Todos os clientes',
  },
  columns: {
    reference: 'Referência',
    company: 'Cliente',
    description: 'Descrição',
    amount: 'Valor',
    paid: 'Pago',
    due: 'Vencimento',
    issued: 'Emitida',
    status: 'Estado',
    actions: 'Ações',
  },
  empty: {
    title: 'Ainda não há faturas',
    description: 'As faturas emitidas aparecem aqui, com os pagamentos registados em cada uma.',
  },
  emptyClient: {
    title: 'Ainda não há faturas',
    description: 'Quando o operador da plataforma emitir uma fatura à sua organização, ela aparece aqui.',
  },
  actions: {
    create: 'Nova fatura',
    pay: 'Registar pagamento',
    cancel: 'Cancelar fatura',
    details: 'Ver pagamentos',
    hideDetails: 'Esconder pagamentos',
    pdf: 'Descarregar PDF',
    pdfFailed: 'Não foi possível gerar o PDF. Tente outra vez.',
  },
  create: {
    title: 'Nova fatura',
    description: 'A fatura fica em dívida até os pagamentos registados cobrirem o total.',
    company: 'Cliente',
    companyPlaceholder: 'Escolha o cliente',
    descriptionField: 'Descrição',
    descriptionPlaceholder: 'Mensalidade de dezembro de 2026',
    amount: 'Valor (MTn)',
    amountHint: 'Aceita centavos, por exemplo 1500,50.',
    dueDate: 'Vencimento (opcional)',
    note: 'Nota (opcional)',
    submit: 'Emitir fatura',
    saved: 'Fatura emitida.',
  },
  pay: {
    title: 'Registar pagamento',
    description:
      'Registe aqui um pagamento que já confirmou na sua conta. Pode registar pagamentos parciais: a fatura passa a paga quando a soma cobrir o total.',
    method: 'Método',
    amount: 'Valor (MTn)',
    reference: 'Referência da transação (opcional)',
    referenceHint: 'Por exemplo o código da confirmação do M-Pesa.',
    note: 'Nota (opcional)',
    remaining: (value: string) => `Em falta: ${value}`,
    submit: 'Registar pagamento',
    saved: 'Pagamento registado.',
  },
  payments: {
    title: 'Pagamentos registados',
    empty: 'Ainda não há pagamentos registados nesta fatura.',
    method: 'Método',
    amount: 'Valor',
    reference: 'Referência',
    date: 'Data',
  },
  cancel: {
    title: 'Cancelar esta fatura?',
    description:
      'A fatura fica marcada como cancelada e deixa de contar como dívida. Uma fatura com pagamentos registados não se cancela.',
    confirm: 'Cancelar fatura',
    done: 'Fatura cancelada.',
  },
  noPaymentGateway:
    'Não há cobrança automática: o M-Pesa e o e-Mola não têm interface pública que a plataforma possa usar sem contrato.',
} as const;
