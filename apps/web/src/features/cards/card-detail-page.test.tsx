import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MOCK_TOKENS } from '@/mocks/credentials';
import { server } from '@/mocks/server';
import { renderApp } from '@/test/utils';

describe('CardDetailPage', () => {
  it('mostra o endereço do chip com o token do cartão', async () => {
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });
    const chip = await screen.findByLabelText<HTMLInputElement>('Endereço do chip');
    expect(chip.value).toContain(MOCK_TOKENS.activeCard);
  });

  it('mostra o endereço que o servidor enviou, não um montado com a origem da janela', async () => {
    // A gravação do chip é irreversível: se o endereço viesse de `window.location.origin`, o painel
    // aberto num preview do Vercel ou em `localhost` mostrava um endereço que inutiliza o cartão
    // físico (ADR-0026). O servidor manda o `chipUrl` montado com a origem pública configurada.
    const canonico = 'https://cartoes.exemplo.test';
    server.use(
      http.get('/api/cards/:id', () =>
        HttpResponse.json({
          id: 'c_paula',
          label: 'Paula · principal',
          token: MOCK_TOKENS.activeCard,
          chipUrl: `${canonico}/c/${MOCK_TOKENS.activeCard}`,
          status: 'active',
          profileId: null,
          profileName: null,
          history: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      ),
    );
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });

    const chip = await screen.findByLabelText<HTMLInputElement>('Endereço do chip');
    expect(chip.value).toBe(`${canonico}/c/${MOCK_TOKENS.activeCard}`);
    expect(chip.value).not.toContain(location.origin);
  });

  it('desativa um cartão ativo após confirmação', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });

    await user.click(await screen.findByRole('button', { name: 'Desativar' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Desativar o cartão?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Desativar' }));

    expect(await screen.findByText('Inativo')).toBeInTheDocument();
  });

  it('mostra o histórico do cartão', async () => {
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });
    expect(await screen.findByText('Cartão criado')).toBeInTheDocument();
  });
});
