// Acessibilidade dos ecrãs principais (RNF-FE-03, WCAG 2.2 AA; T-FE-26).
// Cada caso monta o ecrã, espera pelos dados e corre o axe. O que o jsdom não consegue medir
// (contraste de cor) está documentado em `test/axe.ts`.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MOCK_TOKENS } from '@/mocks/credentials';
import { PublicCardPage } from '@/features/public-card/public-card-page';
import { expectNoAxeViolations, expectNoAxeViolationsInDarkMode } from './axe';
import { renderApp } from './utils';

describe('acessibilidade dos ecrãs de autenticação', () => {
  it('login', async () => {
    renderApp({ route: '/entrar' });
    await screen.findByLabelText('Email');
    await expectNoAxeViolations();
  });

  it('recuperar palavra-passe', async () => {
    renderApp({ route: '/recuperar-password' });
    await screen.findByRole('button', { name: 'Enviar o link' });
    await expectNoAxeViolations();
  });

  it('aceitar convite', async () => {
    renderApp({ route: `/convite?token=${MOCK_TOKENS.invite}` });
    await screen.findByLabelText('Nome');
    await expectNoAxeViolations();
  });
});

describe('acessibilidade do painel', () => {
  it('dashboard, nos modos claro e escuro', async () => {
    renderApp({ route: '/painel', as: 'u_ana' });
    await screen.findByText('Olá, Ana Macuácua.');
    await expectNoAxeViolations();
    await expectNoAxeViolationsInDarkMode();
  });

  it('cartões: lista com pesquisa, filtro e tabela', async () => {
    renderApp({ route: '/painel/cartoes', as: 'u_ana' });
    await screen.findByText('Carlos Mondlane · feira');
    await expectNoAxeViolations();
  });

  it('cartões: detalhe com QR, estados e histórico', async () => {
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });
    await screen.findByLabelText('Endereço do chip');
    await expectNoAxeViolations();
  });

  it('perfis: editor com formulário, interruptores e listas reordenáveis', async () => {
    renderApp({ route: '/painel/perfis/p_paula', as: 'u_ana' });
    await screen.findByRole('heading', { level: 1, name: 'Paula Machava' });
    await expectNoAxeViolations();
  });

  it('membros: tabela com papéis e ações', async () => {
    renderApp({ route: '/painel/membros', as: 'u_ana' });
    await screen.findByText('edu.editor@acme.test');
    await expectNoAxeViolations();
  });

  it('enviar contacto: formulário e histórico', async () => {
    renderApp({ route: '/painel/enviar-contacto', as: 'u_paula' });
    await screen.findByText(/Paula Machava partilhou consigo/);
    await expectNoAxeViolations();
  });

  it('estatísticas: gráficos em SVG com pontos focáveis', async () => {
    renderApp({ route: '/painel/estatisticas', as: 'u_ana' });
    await screen.findByRole('cell', { name: 'Paula Machava · principal' });
    await expectNoAxeViolations();
  });

  it('auditoria: filtros e tabela paginada', async () => {
    renderApp({ route: '/painel/auditoria', as: 'u_ana' });
    await screen.findByText('Stock 022');
    await expectNoAxeViolations();
  });

  it('conta: dados, palavra-passe, MFA e sessões', async () => {
    renderApp({ route: '/painel/conta', as: 'u_paula' });
    await screen.findByLabelText('Nome');
    await expectNoAxeViolations();
  });

  it('empresas, para o platform_admin', async () => {
    renderApp({ route: '/painel/empresas', as: 'u_marta' });
    await screen.findByText('Acme Moçambique');
    await expectNoAxeViolations();
  });
});

describe('acessibilidade dos diálogos e das páginas de erro', () => {
  it('diálogo modal aberto (foco preso, sem Radix), nos dois modos', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/cartoes', as: 'u_ana' });
    await screen.findByText('Carlos Mondlane · feira');

    await user.click(screen.getByRole('button', { name: 'Criar cartão' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Nome do cartão/)).toBeInTheDocument();

    await expectNoAxeViolations();
    await expectNoAxeViolationsInDarkMode();
  });

  it('confirmação de uma ação irreversível', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/cartoes/c_paula', as: 'u_ana' });
    await user.click(await screen.findByRole('button', { name: 'Desativar' }));
    await screen.findByRole('dialog');
    await expectNoAxeViolations();
  });

  it('403 dentro do painel', async () => {
    renderApp({ route: '/painel/membros', as: 'u_paula' });
    await screen.findByRole('heading', { level: 1, name: 'Sem permissão' });
    await expectNoAxeViolations();
  });
});

describe('acessibilidade dos estados que só aparecem com interação', () => {
  it('formulário com erros de validação visíveis (aria-invalid e aria-describedby)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/enviar-contacto', as: 'u_paula' });
    await screen.findByText(/Paula Machava partilhou consigo/);

    await user.click(screen.getByRole('button', { name: 'Enviar por email' }));
    const field = await screen.findByLabelText('Email do destinatário');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    await screen.findByText('Preencha este campo.');

    await expectNoAxeViolations();
  });

  it('erro de credenciais no login (mensagem anunciada)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/entrar' });
    await user.type(await screen.findByLabelText('Email'), 'paula.owner@acme.test');
    await user.type(screen.getByLabelText('Palavra-passe'), 'errada-de-proposito');
    await user.click(screen.getByRole('button', { name: 'Entrar' }));
    await screen.findByText('Email ou palavra-passe incorretos.');

    await expectNoAxeViolations();
  });

  it('estado vazio de uma lista filtrada', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/cartoes', as: 'u_ana' });
    await screen.findByText('Carlos Mondlane · feira');

    await user.type(screen.getByLabelText('Procurar cartões'), 'nao-existe-nenhum-cartao-assim');
    await screen.findByText('Nenhum cartão corresponde à pesquisa.');

    await expectNoAxeViolations();
  });

  it('menu do telemóvel aberto (painel colapsável, sem diálogo modal por causa da CSP)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel', as: 'u_ana' });
    await screen.findByText('Olá, Ana Macuácua.');

    const toggle = screen.getByRole('button', { name: 'Abrir o menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Fechar o menu' })).toHaveAttribute('aria-expanded', 'true');

    await expectNoAxeViolations();
  });
});

describe('acessibilidade da página pública', () => {
  it('cartão ativo, com as ações de contacto e o QR', async () => {
    const user = userEvent.setup();
    const { container } = render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
    await screen.findByRole('heading', { level: 1, name: 'Paula Machava' });
    await expectNoAxeViolations(container);

    await user.click(screen.getByRole('button', { name: 'Mostrar QR Code' }));
    await screen.findByRole('img', { name: /QR Code do cartão/ });
    await expectNoAxeViolations(container);
  });

  it('página neutra de cartão indisponível', async () => {
    const { container } = render(<PublicCardPage kind="card" id={MOCK_TOKENS.blockedCard} />);
    await screen.findByRole('heading', { level: 1, name: 'Cartão indisponível' });
    await expectNoAxeViolations(container);
  });
});
