import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/mocks/db';
import { renderApp } from '@/test/utils';

async function aprovar(user: ReturnType<typeof userEvent.setup>, domain: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Aprovar domínio' }));
  const dialogo = await screen.findByRole('dialog');
  await user.type(within(dialogo).getByLabelText('Domínio'), domain);
  await user.click(within(dialogo).getByRole('button', { name: 'Aprovar' }));
}

describe('RedirectDomainsPage', () => {
  it('a lista nasce vazia: aprovar um domínio é um ato do operador', async () => {
    renderApp({ route: '/painel/redirecionamentos', as: 'u_marta' });
    expect(await screen.findByText('Ainda não há domínios aprovados')).toBeInTheDocument();
    // Enquanto a lista estiver vazia, nenhum cartão consegue encaminhar para lado nenhum.
    expect(getDb().redirectDomains).toHaveLength(0);
  });

  it('o operador aprova um domínio e ele aparece na lista', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/redirecionamentos', as: 'u_marta' });
    await screen.findByText('Ainda não há domínios aprovados');

    await aprovar(user, 'exemplo.co.mz');

    expect(await screen.findByText('Domínio aprovado.')).toBeInTheDocument();
    expect(await screen.findByText('exemplo.co.mz')).toBeInTheDocument();
    expect(getDb().redirectDomains.map((domain) => domain.domain)).toEqual(['exemplo.co.mz']);
  });

  it('não aceita um endereço inteiro: a lista é de domínios, não de endereços', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/redirecionamentos', as: 'u_marta' });
    await screen.findByText('Ainda não há domínios aprovados');

    await user.click(screen.getByRole('button', { name: 'Aprovar domínio' }));
    const dialogo = await screen.findByRole('dialog');
    await user.type(within(dialogo).getByLabelText('Domínio'), 'https://exemplo.co.mz/loja');
    await user.click(within(dialogo).getByRole('button', { name: 'Aprovar' }));

    expect(await within(dialogo).findByRole('alert')).toBeInTheDocument();
    expect(getDb().redirectDomains).toHaveLength(0);
  });

  it('avisa que retirar um domínio não desliga os destinos já definidos', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/redirecionamentos', as: 'u_marta' });
    await screen.findByText('Ainda não há domínios aprovados');
    await aprovar(user, 'exemplo.co.mz');
    await screen.findByText('exemplo.co.mz');

    await user.click(screen.getByRole('button', { name: 'Retirar' }));
    const confirmacao = await screen.findByRole('dialog');
    expect(within(confirmacao).getByText(/continuam a funcionar/)).toBeInTheDocument();
    await user.click(within(confirmacao).getByRole('button', { name: 'Retirar' }));

    expect(await screen.findByText('Domínio retirado.')).toBeInTheDocument();
    expect(getDb().redirectDomains).toHaveLength(0);
  });

  it('quem gere uma organização não chega a esta página: a lista é da plataforma', async () => {
    renderApp({ route: '/painel/redirecionamentos', as: 'u_ana' });
    expect(await screen.findByRole('heading', { name: 'Sem permissão' })).toBeInTheDocument();
  });
});
