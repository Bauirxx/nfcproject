import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getDb, type DbLead } from '@/mocks/db';
import { renderApp } from '@/test/utils';

/** Um contacto deixado no perfil da Paula (ACME), que é quem tem cartão e dono nos dados de demonstração. */
function deixarContacto(overrides: Partial<DbLead> = {}): DbLead {
  const lead: DbLead = {
    id: 'ld_1',
    companyId: 'co_acme',
    profileId: 'p_paula',
    cardId: 'c_paula',
    name: 'João Matola',
    email: 'joao@cliente.test',
    phone: null,
    message: 'Gostava de falar sobre o projeto.',
    status: 'new',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
  getDb().leads.push(lead);
  return lead;
}

describe('LeadsPage', () => {
  it('quem gere a organização vê os contactos deixados nos perfis dela', async () => {
    deixarContacto();
    renderApp({ route: '/painel/contactos-recebidos', as: 'u_ana' });

    expect(await screen.findByText('João Matola')).toBeInTheDocument();
    expect(screen.getByText('joao@cliente.test')).toBeInTheDocument();
    expect(screen.getByText('Gostava de falar sobre o projeto.')).toBeInTheDocument();
    // «Novo» também é uma opção do filtro: o que interessa é o estado na linha.
    expect(within(screen.getByRole('table')).getByText('Novo')).toBeInTheDocument();
  });

  it('sem contactos recebidos explica como se ligam', async () => {
    renderApp({ route: '/painel/contactos-recebidos', as: 'u_ana' });
    expect(await screen.findByText('Ainda não há contactos recebidos')).toBeInTheDocument();
  });

  it('marca como lido e arquiva, sem apagar nada', async () => {
    const user = userEvent.setup();
    deixarContacto();
    renderApp({ route: '/painel/contactos-recebidos', as: 'u_ana' });
    await screen.findByText('João Matola');

    await user.click(screen.getByRole('button', { name: 'Marcar como lido' }));
    expect(await screen.findByText('Contacto arrumado.')).toBeInTheDocument();
    expect(getDb().leads[0]!.status).toBe('read');

    await user.click(screen.getByRole('button', { name: 'Arquivar' }));
    await within(screen.getByRole('table')).findByText('Arquivado');
    expect(getDb().leads[0]!.status).toBe('archived');
    expect(getDb().leads).toHaveLength(1);
  });

  it('apagar é definitivo e é a resposta a quem peça que os seus dados sejam removidos', async () => {
    const user = userEvent.setup();
    deixarContacto();
    renderApp({ route: '/painel/contactos-recebidos', as: 'u_ana' });
    await screen.findByText('João Matola');

    await user.click(screen.getByRole('button', { name: 'Apagar' }));
    const confirmacao = await screen.findByRole('dialog');
    expect(within(confirmacao).getByText(/arquivar não apaga nada/)).toBeInTheDocument();
    await user.click(within(confirmacao).getByRole('button', { name: 'Apagar' }));

    expect(await screen.findByText('Contacto apagado.')).toBeInTheDocument();
    expect(getDb().leads).toHaveLength(0);
  });

  it('o dono de um perfil só vê os contactos que lhe deixaram a ele', async () => {
    deixarContacto();
    // Contacto deixado no perfil de outra pessoa da mesma organização.
    deixarContacto({ id: 'ld_2', profileId: 'p_carlos', cardId: 'c_carlos', name: 'Cliente do Carlos' });
    renderApp({ route: '/painel/contactos-recebidos', as: 'u_paula' });

    expect(await screen.findByText('João Matola')).toBeInTheDocument();
    expect(screen.queryByText('Cliente do Carlos')).not.toBeInTheDocument();
  });

  it('o operador da plataforma não acede aos contactos de um cliente', async () => {
    deixarContacto();
    renderApp({ route: '/painel/contactos-recebidos', as: 'u_marta' });
    expect(await screen.findByRole('heading', { name: 'Sem permissão' })).toBeInTheDocument();
  });
});
