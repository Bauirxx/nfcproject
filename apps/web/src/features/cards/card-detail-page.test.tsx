import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MOCK_TOKENS } from '@/mocks/credentials';
import { getDb } from '@/mocks/db';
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
          mode: 'profile',
          redirectUrl: null,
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
  it('mostra o passaporte vazio nos cartões sem plástico associado', async () => {
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });
    expect(await screen.findByText('Este cartão ainda não tem nenhum cartão físico associado.')).toBeInTheDocument();
    // Sem unidades atribuídas à organização, também não há nada para ligar — e diz-se.
    expect(await screen.findByText('Não tem unidades disponíveis para ligar.')).toBeInTheDocument();
  });

  it('liga e desliga uma unidade física atribuída à organização', async () => {
    const user = userEvent.setup();
    const db = getDb();
    db.cardLots.push({
      id: 'lot_teste',
      reference: 'L-2026-009',
      supplier: 'Chips Lda',
      chipModel: 'NTAG215',
      receivedAt: null,
      notes: null,
      createdAt: new Date().toISOString(),
    });
    db.cardUnits.push({
      id: 'u_teste',
      lotId: 'lot_teste',
      serial: 'S-0009',
      status: 'assigned',
      notes: null,
      createdAt: new Date().toISOString(),
    });
    db.cardAssignments.push({
      id: 'as_teste',
      unitId: 'u_teste',
      companyId: 'co_acme',
      cardId: null,
      serial: 'S-0009',
      lotReference: 'L-2026-009',
      assignedAt: new Date().toISOString(),
      releasedAt: null,
      note: null,
    });

    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });
    const escolha = await screen.findByRole('combobox', { name: 'Ligar um cartão físico' });
    await user.selectOptions(escolha, 'as_teste');
    await user.click(screen.getByRole('button', { name: 'Ligar um cartão físico' }));

    expect(await screen.findByText('Cartão físico ligado.')).toBeInTheDocument();
    // Duas vezes: no plástico que o cartão tem agora e na linha do histórico.
    expect(await screen.findAllByText('S-0009')).toHaveLength(2);
    expect(screen.getByText('L-2026-009')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Desligar' }));
    expect(await screen.findByText('Cartão físico desligado.')).toBeInTheDocument();
    // Desligar não devolve o plástico à plataforma: continua atribuído à organização.
    expect(db.cardAssignments[0]?.cardId).toBeNull();
    expect(db.cardAssignments[0]?.releasedAt).toBeNull();
  });
});

/**
 * Destino do cartão (T-BE-29, ADR-0037). O chip não é regravado: o que muda é o que a plataforma responde,
 * e só para um domínio que o operador aprovou.
 */
describe('CardDestinationSection', () => {
  function aprovarDominio(domain: string): void {
    getDb().redirectDomains.push({
      id: `rd_${domain}`,
      domain,
      note: null,
      createdAt: new Date().toISOString(),
    });
  }

  it('sem domínios aprovados não deixa definir destino nenhum', async () => {
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });
    expect(await screen.findByText(/Ainda não há nenhum domínio aprovado/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar destino' })).toBeDisabled();
  });

  it('põe o cartão a encaminhar para um domínio aprovado', async () => {
    const user = userEvent.setup();
    aprovarDominio('exemplo.co.mz');
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });

    await screen.findByText(/Domínios aceites: exemplo.co.mz/);
    await user.type(screen.getByLabelText('Endereço de destino'), 'https://exemplo.co.mz/loja');
    await user.click(screen.getByRole('button', { name: 'Guardar destino' }));

    expect(await screen.findByText('O cartão passou a encaminhar.')).toBeInTheDocument();
    const card = getDb().cards.find((entry) => entry.id === 'c_paula')!;
    expect(card.mode).toBe('redirect');
    expect(card.redirectUrl).toBe('https://exemplo.co.mz/loja');
    // O token do chip não é tocado: os cartões em circulação continuam a apontar para a plataforma.
    expect(card.token).toBe(MOCK_TOKENS.activeCard);
  });

  it('recusa um destino fora da lista aprovada', async () => {
    const user = userEvent.setup();
    aprovarDominio('exemplo.co.mz');
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });

    await screen.findByText(/Domínios aceites/);
    await user.type(screen.getByLabelText('Endereço de destino'), 'https://outro.test/loja');
    await user.click(screen.getByRole('button', { name: 'Guardar destino' }));

    expect(await screen.findByText(/não está na lista de domínios permitidos/)).toBeInTheDocument();
    expect(getDb().cards.find((entry) => entry.id === 'c_paula')!.mode).toBe('profile');
  });

  it('volta ao perfil, que é sempre o destino de reserva', async () => {
    const user = userEvent.setup();
    aprovarDominio('exemplo.co.mz');
    // Cartão já a encaminhar: o que este teste fixa é o caminho de volta.
    const card = getDb().cards.find((entry) => entry.id === 'c_paula')!;
    card.mode = 'redirect';
    card.redirectUrl = 'https://exemplo.co.mz/loja';
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });

    expect(await screen.findByText('https://exemplo.co.mz/loja')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Voltar ao perfil' }));

    expect(await screen.findByText('O cartão voltou a mostrar o perfil.')).toBeInTheDocument();
    expect(card.mode).toBe('profile');
    // O destino fica guardado de propósito: voltar atrás não obriga a reescrevê-lo (migração 0014).
    expect(card.redirectUrl).toBe('https://exemplo.co.mz/loja');
  });
});
