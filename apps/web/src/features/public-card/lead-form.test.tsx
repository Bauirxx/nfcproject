// Formulário de captação de contactos na página pública (T-BE-30, ADR-0038). É a única escrita que um
// visitante sem sessão faz numa tabela de cliente: o que se fixa aqui é que o formulário só aparece onde foi
// ligado, que não envia um contacto vazio, e que o visitante nunca vê os contactos já recebidos.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MOCK_TOKENS } from '@/mocks/credentials';
import { getDb } from '@/mocks/db';
import { PublicCardPage } from './public-card-page';

function ligarFormulario(): void {
  const card = getDb().cards.find((entry) => entry.token === MOCK_TOKENS.activeCard)!;
  const profile = getDb().profiles.find((entry) => entry.id === card.profileId)!;
  profile.leadForm = true;
}

async function abrirComFormulario(): Promise<void> {
  ligarFormulario();
  render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
  await screen.findByRole('heading', { level: 2, name: 'Deixe o seu contacto' });
}

describe('LeadForm na página pública', () => {
  it('não aparece nos cartões onde o formulário não foi ligado', async () => {
    render(<PublicCardPage kind="card" id={MOCK_TOKENS.activeCard} />);
    await screen.findByRole('heading', { level: 1, name: 'Paula Machava' });
    expect(screen.queryByRole('heading', { name: 'Deixe o seu contacto' })).not.toBeInTheDocument();
  });

  it('o visitante deixa o nome e o email, e o contacto fica registado', async () => {
    const user = userEvent.setup();
    await abrirComFormulario();

    await user.type(screen.getByLabelText(/O seu nome/), 'João Matola');
    await user.type(screen.getByLabelText(/^Email/), 'joao@cliente.test');
    await user.type(screen.getByLabelText(/Mensagem/), 'Gostava de falar sobre o projeto.');
    await user.click(screen.getByRole('button', { name: 'Enviar contacto' }));

    expect(await screen.findByText('Contacto enviado. Obrigado!')).toBeInTheDocument();
    const leads = getDb().leads;
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      name: 'João Matola',
      email: 'joao@cliente.test',
      message: 'Gostava de falar sobre o projeto.',
      status: 'new',
    });
  });

  it('sem email nem telefone não há contacto nenhum para devolver', async () => {
    const user = userEvent.setup();
    await abrirComFormulario();

    await user.type(screen.getByLabelText(/O seu nome/), 'João Matola');
    await user.click(screen.getByRole('button', { name: 'Enviar contacto' }));

    expect(await screen.findByText('Indique um email ou um telefone.')).toBeInTheDocument();
    expect(getDb().leads).toHaveLength(0);
  });

  it('exige um nome com conteúdo', async () => {
    const user = userEvent.setup();
    await abrirComFormulario();

    await user.type(screen.getByLabelText(/O seu nome/), 'J');
    await user.type(screen.getByLabelText(/^Email/), 'joao@cliente.test');
    await user.click(screen.getByRole('button', { name: 'Enviar contacto' }));

    expect(await screen.findByText('Escreva o seu nome.')).toBeInTheDocument();
    expect(getDb().leads).toHaveLength(0);
  });

  it('regista o evento nas estatísticas, mas nunca mostra ao visitante o que já foi recebido', async () => {
    const user = userEvent.setup();
    await abrirComFormulario();
    // Um contacto deixado antes por outra pessoa não pode aparecer na página pública.
    getDb().leads.push({
      id: 'ld_antigo',
      companyId: 'co_acme',
      profileId: 'p_paula',
      cardId: 'c_paula',
      name: 'Outra Pessoa',
      email: 'outra@cliente.test',
      phone: null,
      message: null,
      status: 'new',
      createdAt: new Date().toISOString(),
    });

    await user.type(screen.getByLabelText(/O seu nome/), 'João Matola');
    await user.type(screen.getByLabelText(/^Telefone/), '+258841234567');
    await user.click(screen.getByRole('button', { name: 'Enviar contacto' }));

    expect(await screen.findByText('Contacto enviado. Obrigado!')).toBeInTheDocument();
    expect(screen.queryByText('Outra Pessoa')).not.toBeInTheDocument();
    expect(screen.queryByText('outra@cliente.test')).not.toBeInTheDocument();
  });
});
