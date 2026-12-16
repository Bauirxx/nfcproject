import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MOCK_TOKENS } from '@/mocks/credentials';
import { getDb } from '@/mocks/db';
import { signIn } from '@/mocks/handlers/testing';
import { PublicCardPage } from './public-card-page';

describe('PublicCardPage', () => {
  it('mostra o cartão de um token ativo com as ações de contacto', async () => {
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Paula Machava' })).toBeInTheDocument();

    const vcf = screen.getByRole('link', { name: 'Guardar contacto' });
    expect(vcf).toHaveAttribute('href', expect.stringContaining('/contact.vcf'));
    expect(vcf).toHaveAttribute('download');

    expect(screen.getByRole('link', { name: /Ligar/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /WhatsApp/ })).toBeInTheDocument();
  });

  it('mostra a mesma página neutra para um cartão bloqueado', async () => {
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.blockedCard} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Cartão indisponível' })).toBeInTheDocument();
  });

  it('mostra a página neutra para um token desconhecido', async () => {
    render(<PublicCardPage kind="card" id="TokenInexistente000001" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Cartão indisponível' })).toBeInTheDocument();
  });

  it('abre o cartão de um perfil pelo endereço amigável', async () => {
    render(<PublicCardPage kind="profile" id={MOCK_TOKENS.ownerSlug} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Paula Machava' })).toBeInTheDocument();
  });

  it('mostra ao dono com sessão o botão de enviar o seu contacto', async () => {
    signIn('u_paula');
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
    await screen.findByRole('heading', { level: 1, name: 'Paula Machava' });
    expect(await screen.findByRole('button', { name: 'Enviar o meu contacto' })).toBeInTheDocument();
  });

  it('não mostra o botão de envio a visitantes anónimos', async () => {
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
    await screen.findByRole('heading', { level: 1, name: 'Paula Machava' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('button', { name: 'Enviar o meu contacto' })).toBeNull();
  });

  it('o dono abre o painel e vê o formulário de envio', async () => {
    const user = userEvent.setup();
    signIn('u_paula');
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
    await user.click(await screen.findByRole('button', { name: 'Enviar o meu contacto' }));
    // O painel de envio é carregado por import() dinâmico; o primeiro carregamento demora mais.
    expect(await screen.findByRole('button', { name: 'Enviar por email' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByLabelText('Email do destinatário')).toBeInTheDocument();
  });
});

/**
 * Modo de redirecionamento (T-BE-29, ADR-0037). A plataforma não responde com um 302: mostra para onde vai e
 * deixa o visitante ficar no cartão. Os temporizadores são de verdade, por isso o que se verifica aqui é o
 * ecrã e a escolha, nunca a ida — `window.location.replace` não se chama num teste.
 */
describe('PublicCardPage em modo de redirecionamento', () => {
  function porACartaoAEncaminhar(url: string): void {
    const card = getDb().cards.find((entry) => entry.token === MOCK_TOKENS.activeCard)!;
    card.mode = 'redirect';
    card.redirectUrl = url;
  }

  it('mostra quem é o cartão, o destino e a saída para ficar no cartão', async () => {
    porACartaoAEncaminhar('https://exemplo.co.mz/loja');
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Paula Machava escolheu levá-lo a outro endereço' }),
    ).toBeInTheDocument();
    // O domínio é mostrado antes de se lá ir: o visitante sabe para onde vai.
    expect(await screen.findByText('exemplo.co.mz')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir agora' })).toHaveAttribute('href', 'https://exemplo.co.mz/loja');
    expect(screen.getByRole('button', { name: 'Ver antes o cartão de Paula Machava' })).toBeInTheDocument();
  });

  it('quem escolhe ficar vê o cartão, que é o destino de reserva quando o endereço morre', async () => {
    const user = userEvent.setup();
    porACartaoAEncaminhar('https://exemplo.co.mz/loja');
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
    await screen.findByRole('heading', { level: 1, name: /escolheu levá-lo a outro endereço/ });

    await user.click(screen.getByRole('button', { name: 'Ver antes o cartão de Paula Machava' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Paula Machava' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Guardar contacto' })).toBeInTheDocument();
  });

  it('um destino que já não passa na validação faz a página voltar ao perfil', async () => {
    // A lista de domínios muda; um destino gravado que deixe de ser um https válido não chega ao navegador.
    porACartaoAEncaminhar('http://exemplo.co.mz/loja');
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Paula Machava' })).toBeInTheDocument();
  });
});
