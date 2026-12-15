import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/mocks/db';
import { renderApp } from '@/test/utils';
import { parseSerials } from './inventory-page';

/** Regista um lote pela própria interface, que é o único caminho que o operador tem. */
async function registarLote(user: ReturnType<typeof userEvent.setup>, serials: string = 'S-1\nS-2'): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Registar lote' }));
  await user.type(await screen.findByLabelText('Referência do lote'), 'L-2026-001');
  await user.type(screen.getByLabelText('Fornecedor'), 'Chips Lda');
  await user.type(screen.getByLabelText('Modelo do chip'), 'NTAG215');
  await user.type(screen.getByLabelText(/Números de série/), serials);
  const dialog = screen.getByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Registar lote' }));
}

describe('parseSerials', () => {
  it('lê uma série por linha, sem vazias nem repetidas', () => {
    expect(parseSerials('S-1\n S-2 \n\nS-1\n')).toEqual(['S-1', 'S-2']);
    expect(parseSerials('   \n\n')).toEqual([]);
  });
});

describe('InventoryPage', () => {
  it('nega o acesso a quem não gere o inventário', async () => {
    renderApp({ route: '/painel/inventario', as: 'u_ana' });
    expect(await screen.findByRole('heading', { name: 'Sem permissão' })).toBeInTheDocument();
  });

  it('mostra o estado vazio ao operador, porque o inventário começa vazio', async () => {
    renderApp({ route: '/painel/inventario', as: 'u_marta' });
    expect(await screen.findByText('Ainda não há lotes registados')).toBeInTheDocument();
  });

  it('regista um lote com as séries coladas e mostra as contagens', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/inventario', as: 'u_marta' });
    await screen.findByText('Ainda não há lotes registados');

    await registarLote(user, 'S-1\nS-2\nS-1');

    expect(await screen.findByText('Lote registado.')).toBeInTheDocument();
    expect(await screen.findByText('L-2026-001')).toBeInTheDocument();
    // As repetidas entram uma só vez: duas unidades, ambas em armazém.
    expect(screen.getByText(/2 em armazém · 0 atribuídas · 2 no total/)).toBeInTheDocument();
  });

  it('atribui uma unidade a um cliente e depois recebe-a de volta', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/inventario', as: 'u_marta' });
    await screen.findByText('Ainda não há lotes registados');
    await registarLote(user, 'S-1');
    await screen.findByText('L-2026-001');

    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(await screen.findByText('S-1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Atribuir' }));
    const dialogo = await screen.findByRole('dialog');
    await user.selectOptions(within(dialogo).getByLabelText('Cliente'), 'co_acme');
    await user.click(within(dialogo).getByRole('button', { name: 'Atribuir' }));

    expect(await screen.findByText('Unidade atribuída ao cliente.')).toBeInTheDocument();
    expect(await screen.findByText('Acme Moçambique')).toBeInTheDocument();
    expect(getDb().cardAssignments).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Receber de volta' }));
    const devolucao = await screen.findByRole('dialog');
    await user.selectOptions(within(devolucao).getByLabelText('Destino'), 'damaged');
    await user.click(within(devolucao).getByRole('button', { name: 'Receber de volta' }));

    expect(await screen.findByText('Unidade recebida de volta.')).toBeInTheDocument();
    expect(await screen.findByText('Danificada')).toBeInTheDocument();
    // A atribuição não desaparece: fecha-se.
    expect(getDb().cardAssignments[0]?.releasedAt).not.toBeNull();
  });

  it('mostra o erro do servidor quando a referência do lote já existe', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/inventario', as: 'u_marta' });
    await screen.findByText('Ainda não há lotes registados');
    await registarLote(user, 'S-1');
    await screen.findByText('L-2026-001');

    await registarLote(user, 'S-9');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(getDb().cardLots).toHaveLength(1);
  });
});
