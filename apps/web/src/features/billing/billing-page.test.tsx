import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/mocks/db';
import { renderApp } from '@/test/utils';

/** A tabela das faturas — os valores também aparecem nos diálogos. */
function naTabela(): ReturnType<typeof within> {
  return within(screen.getByRole('table'));
}

async function emitir(
  user: ReturnType<typeof userEvent.setup>,
  { amount = '1500', description = 'Mensalidade de dezembro' } = {},
): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Nova fatura' }));
  const dialogo = await screen.findByRole('dialog');
  await user.selectOptions(within(dialogo).getByLabelText('Cliente'), 'co_acme');
  await user.type(within(dialogo).getByLabelText('Descrição'), description);
  await user.clear(within(dialogo).getByLabelText(/Valor/));
  await user.type(within(dialogo).getByLabelText(/Valor/), amount);
  await user.click(within(dialogo).getByRole('button', { name: 'Emitir fatura' }));
}

describe('BillingPage', () => {
  it('a semente não inventa dívidas: a lista começa vazia', async () => {
    renderApp({ route: '/painel/faturacao', as: 'u_marta' });
    expect(await screen.findByText('Ainda não há faturas')).toBeInTheDocument();
    expect(getDb().invoices).toHaveLength(0);
  });

  it('o operador emite uma fatura, guardada em centavos inteiros', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/faturacao', as: 'u_marta' });
    await screen.findByText('Ainda não há faturas');

    await emitir(user, { amount: '1500,50' });

    expect(await screen.findByText('Fatura emitida.')).toBeInTheDocument();
    const invoice = getDb().invoices[0]!;
    // 1500,50 MTn são 150 050 centavos: a divisão por 100 só existe para mostrar.
    expect(invoice.amountCents).toBe(150_050);
    expect(invoice.status).toBe('issued');
    expect(invoice.currency).toBe('MZN');
    expect(invoice.reference).toMatch(/^FT-\d{4}-[0-9A-F]{6}$/);
  });

  it('recusa um valor que não é um valor', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/faturacao', as: 'u_marta' });
    await screen.findByText('Ainda não há faturas');

    await user.click(screen.getByRole('button', { name: 'Nova fatura' }));
    const dialogo = await screen.findByRole('dialog');
    await user.selectOptions(within(dialogo).getByLabelText('Cliente'), 'co_acme');
    await user.type(within(dialogo).getByLabelText('Descrição'), 'Mensalidade de dezembro');
    await user.type(within(dialogo).getByLabelText(/Valor/), 'mil e quinhentos');
    await user.click(within(dialogo).getByRole('button', { name: 'Emitir fatura' }));

    expect(await within(dialogo).findByText(/Escreva um valor em meticais/)).toBeInTheDocument();
    expect(getDb().invoices).toHaveLength(0);
  });

  it('um pagamento parcial não dá a fatura por paga; a soma é que decide', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/faturacao', as: 'u_marta' });
    await screen.findByText('Ainda não há faturas');
    await emitir(user, { amount: '1500' });
    await screen.findByRole('table');

    await user.click(await screen.findByRole('button', { name: 'Registar pagamento' }));
    const dialogo = await screen.findByRole('dialog');
    await user.clear(within(dialogo).getByLabelText(/Valor/));
    await user.type(within(dialogo).getByLabelText(/Valor/), '500');
    await user.type(within(dialogo).getByLabelText(/Referência da transação/), 'PP261216.A1');
    await user.click(within(dialogo).getByRole('button', { name: 'Registar pagamento' }));

    await waitFor(() => expect(getDb().payments).toHaveLength(1));
    expect(getDb().payments[0]!.amountCents).toBe(50_000);
    // Metade paga ainda é dívida: o estado vem da soma, não de um botão.
    expect(getDb().invoices[0]!.status).toBe('issued');

    // O diálogo volta a abrir já com o que falta preenchido, e esse valor fecha a fatura.
    await user.click(await screen.findByRole('button', { name: 'Registar pagamento' }));
    const segundo = await screen.findByRole('dialog');
    // `toHaveTextContent` normaliza os espaços, incluindo o separador de milhares do `Intl`.
    expect(within(segundo).getByText(/Em falta:/)).toHaveTextContent('1000,00 MTn');
    await user.click(within(segundo).getByRole('button', { name: 'Registar pagamento' }));

    await waitFor(() => expect(getDb().invoices[0]!.status).toBe('paid'));
    expect(getDb().invoices[0]!.paidAt).not.toBeNull();
  });

  it('uma fatura com pagamentos registados já não se cancela', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/faturacao', as: 'u_marta' });
    await screen.findByText('Ainda não há faturas');
    await emitir(user);
    await screen.findByText('Fatura emitida.');
    expect(await screen.findByRole('button', { name: 'Cancelar fatura' })).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Registar pagamento' }));
    const dialogo = await screen.findByRole('dialog');
    await user.click(within(dialogo).getByRole('button', { name: 'Registar pagamento' }));
    await screen.findByText('Pagamento registado.');

    // Anular uma fatura já paga é um estorno, e isso é outro assunto (ADR-0040).
    expect(screen.queryByRole('button', { name: 'Cancelar fatura' })).not.toBeInTheDocument();
  });

  it('cancelar uma fatura sem pagamentos deixa-a de fora da dívida', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/faturacao', as: 'u_marta' });
    await screen.findByText('Ainda não há faturas');
    await emitir(user);
    await screen.findByText('Fatura emitida.');

    await user.click(await screen.findByRole('button', { name: 'Cancelar fatura' }));
    const confirmacao = await screen.findByRole('dialog');
    await user.click(within(confirmacao).getByRole('button', { name: 'Cancelar fatura' }));

    expect(await screen.findByText('Fatura cancelada.')).toBeInTheDocument();
    expect(getDb().invoices[0]!.status).toBe('cancelled');
  });

  it('o cliente vê as faturas que lhe foram emitidas, sem as poder mexer', async () => {
    getDb().invoices.push({
      id: 'inv_1',
      companyId: 'co_acme',
      reference: 'FT-2026-AB12CD',
      description: 'Mensalidade de dezembro',
      amountCents: 150_000,
      currency: 'MZN',
      status: 'issued',
      dueDate: null,
      issuedAt: new Date().toISOString(),
      paidAt: null,
      note: null,
    });
    renderApp({ route: '/painel/faturacao', as: 'u_ana' });

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(naTabela().getByText('FT-2026-AB12CD')).toBeInTheDocument();
    // Quem não vê o que lhe é faturado não pode contestar nada; emitir e receber é do operador.
    expect(screen.queryByRole('button', { name: 'Nova fatura' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Registar pagamento' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar fatura' })).not.toBeInTheDocument();
  });

  it('quem não gere a organização não chega à faturação', async () => {
    renderApp({ route: '/painel/faturacao', as: 'u_paula' });
    expect(await screen.findByRole('heading', { name: 'Sem permissão' })).toBeInTheDocument();
  });
});
