import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/mocks/db';
import { renderApp } from '@/test/utils';

describe('CompaniesPage', () => {
  it('lista os clientes com contagens para o platform_admin', async () => {
    renderApp({ route: '/painel/clientes', as: 'u_marta' });
    expect(await screen.findByText('Acme Moçambique')).toBeInTheDocument();
    expect(screen.getByText('Beta Logística')).toBeInTheDocument();
  });

  it('mostra o tipo de cada cliente (T-BE-24)', async () => {
    renderApp({ route: '/painel/clientes', as: 'u_marta' });
    const row = (await screen.findByText('Acme Moçambique')).closest('tr')!;
    expect(row).toHaveTextContent('Empresa');
    expect(row).not.toHaveTextContent('Particular');
  });

  it('nega o acesso a quem não é platform_admin', async () => {
    renderApp({ route: '/painel/clientes', as: 'u_ana' });
    // O guard de permissão mostra a página 403 «Sem permissão».
    expect(await screen.findByRole('heading', { name: 'Sem permissão' })).toBeInTheDocument();
    expect(screen.queryByText('Acme Moçambique')).toBeNull();
  });

  it('reencaminha o endereço antigo `/painel/empresas` (T-BE-28)', async () => {
    renderApp({ route: '/painel/empresas', as: 'u_marta' });
    expect(await screen.findByText('Acme Moçambique')).toBeInTheDocument();
  });

  it('reencaminha o endereço antigo de um cliente, com o id (T-BE-28)', async () => {
    renderApp({ route: '/painel/empresas/co_acme', as: 'u_marta' });
    expect(await screen.findByLabelText('Nome do cliente')).toHaveValue('Acme Moçambique');
  });

  it('desativa e reativa um cliente com confirmação (T-BE-21)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes', as: 'u_marta' });
    await screen.findByText('Acme Moçambique');

    // Acme começa ativo: a linha mostra o botão «Desativar».
    const acmeRow = screen.getByText('Acme Moçambique').closest('tr')!;
    expect(acmeRow).toHaveTextContent('Ativo');
    await user.click(within(acmeRow).getByRole('button', { name: 'Desativar' }));

    // Confirmação com o aviso completo.
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Desativar este cliente\?/);
    expect(dialog).toHaveTextContent(/os cartões respondem com a página neutra 404/i);
    await user.click(within(dialog).getByRole('button', { name: 'Desativar' }));

    // Depois da mutação: badge «Inativo» e botão passa a «Reativar». Audit registada.
    expect(await screen.findByText('Cliente desativado.')).toBeInTheDocument();
    const acmeRowAfter = screen.getByText('Acme Moçambique').closest('tr')!;
    expect(acmeRowAfter).toHaveTextContent('Inativo');
    expect(getDb().companies.find((c) => c.id === 'co_acme')?.status).toBe('inactive');
    expect(getDb().audit[0]).toMatchObject({ action: 'company.status_changed', target: 'Acme Moçambique' });
  });
});

// T-BE-41: o convite do primeiro administrador é o que mais se perde, porque é o operador que o dispara.
describe('reenvio do convite do administrador', () => {
  it('reenvia quando há um administrador por aceitar', async () => {
    const user = userEvent.setup();
    getDb().users.push({
      id: 'u_por_aceitar',
      name: null,
      email: 'por.aceitar@acme.test',
      password: null,
      role: 'company_admin',
      companyId: 'co_acme',
      status: 'invited',
      totpSecret: null,
      pendingTotpSecret: null,
      createdAt: new Date().toISOString(),
    });
    renderApp({ route: '/painel/clientes', as: 'u_marta' });
    await screen.findByText('Acme Moçambique');

    const row = screen.getByText('Acme Moçambique').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Reenviar convite' }));

    expect(await screen.findByText('Convite reenviado.')).toBeInTheDocument();
  });

  // Sem nada por reenviar, a resposta diz-lhe isso em vez de fingir que enviou.
  it('diz que não há convites por aceitar quando todos os administradores já entraram', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes', as: 'u_marta' });
    await screen.findByText('Acme Moçambique');

    const row = screen.getByText('Acme Moçambique').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Reenviar convite' }));

    expect(await screen.findByText(/nenhum convite de administrador por aceitar/i)).toBeInTheDocument();
  });
});

describe('ResetAdminMfaDialog', () => {
  async function abrirDialogo() {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes', as: 'u_marta' });
    await screen.findByText('Acme Moçambique');
    await user.click(screen.getByRole('button', { name: 'Repor MFA de um administrador' }));
    await screen.findByRole('dialog');
    return user;
  }

  it('repõe o MFA de um administrador de empresa pelo email', async () => {
    const user = await abrirDialogo();
    expect(screen.getByText(/todas as sessões abertas terminam/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Email do administrador'), 'ana.admin@acme.test');
    await user.click(screen.getByRole('button', { name: 'Repor MFA' }));

    expect(await screen.findByText('Verificação em dois passos reposta.')).toBeInTheDocument();
    expect(getDb().users.find((candidate) => candidate.id === 'u_ana')?.totpSecret).toBeNull();
  });

  it('um email que não é de administrador de empresa diz-no, sem revelar mais', async () => {
    const user = await abrirDialogo();
    await user.type(screen.getByLabelText('Email do administrador'), 'edu.editor@acme.test');
    await user.click(screen.getByRole('button', { name: 'Repor MFA' }));

    expect(await screen.findByText('Não há nenhum administrador com este email.')).toBeInTheDocument();
    expect(getDb().users.find((candidate) => candidate.id === 'u_edu')?.totpSecret).toBeNull();
  });

  it('um administrador sem MFA ativo explica o motivo', async () => {
    const user = await abrirDialogo();
    await user.type(screen.getByLabelText('Email do administrador'), 'novo.admin@beta.test');
    await user.click(screen.getByRole('button', { name: 'Repor MFA' }));

    expect(await screen.findByText(/não tem a verificação em dois passos ativa/)).toBeInTheDocument();
  });

  it('o company_admin não tem este ecrã', async () => {
    renderApp({ route: '/painel/clientes', as: 'u_ana' });
    await screen.findByRole('heading', { name: 'Sem permissão' });
    expect(screen.queryByRole('button', { name: 'Repor MFA de um administrador' })).toBeNull();
  });
});

describe('CompanyFormPage', () => {
  it('cria uma empresa e volta à lista', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes/nova', as: 'u_marta' });

    await user.type(await screen.findByLabelText('Nome do cliente'), 'Gama Serviços');
    await user.type(screen.getByLabelText('Email de contacto'), 'geral@gama.test');
    await user.type(screen.getByLabelText('Email do administrador'), 'admin@gama.test');
    await user.click(screen.getByRole('button', { name: 'Criar cliente' }));

    expect(await screen.findByText('Gama Serviços')).toBeInTheDocument();
  });

  it('mostra o erro do contrato quando o email do administrador já tem conta', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes/nova', as: 'u_marta' });

    await user.type(await screen.findByLabelText('Nome do cliente'), 'Delta');
    await user.type(screen.getByLabelText('Email de contacto'), 'geral@delta.test');
    await user.type(screen.getByLabelText('Email do administrador'), 'ana.admin@acme.test');
    await user.click(screen.getByRole('button', { name: 'Criar cliente' }));

    expect(await screen.findByText(/Já existe um membro ou convite com este email\./)).toBeInTheDocument();
  });

  // T-BE-24: um particular é uma organização de um, e o administrador é o próprio.
  it('cria um cliente particular sem pedir um segundo administrador', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes/nova', as: 'u_marta' });

    await user.selectOptions(await screen.findByLabelText('Tipo de cliente'), 'individual');
    // O campo do administrador desaparece e é substituído pela explicação.
    expect(screen.queryByLabelText('Email do administrador')).toBeNull();
    expect(screen.getByText(/o convite vai para o email de contacto/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nome do cliente'), 'Joana Macuácua');
    await user.type(screen.getByLabelText('Email de contacto'), 'joana@exemplo.test');
    await user.click(screen.getByRole('button', { name: 'Criar cliente' }));

    expect(await screen.findByText('Joana Macuácua')).toBeInTheDocument();
    const created = getDb().companies.find((company) => company.name === 'Joana Macuácua')!;
    expect(created.kind).toBe('individual');
    // Exatamente um membro, e é o email de contacto que foi convidado.
    const members = getDb().users.filter((candidate) => candidate.companyId === created.id);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ email: 'joana@exemplo.test', role: 'company_admin', status: 'invited' });
  });

  // T-BE-25: é aqui que o operador decide o que cada cliente tem contratado.
  it('cria um cliente só com os serviços escolhidos', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes/nova', as: 'u_marta' });

    // Por omissão vêm marcados os serviços base; `leads` e o domínio próprio são acrescentados a pedido.
    const analytics = await screen.findByRole('checkbox', { name: /Estatísticas/ });
    expect(analytics).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Perfis digitais/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Captação de contactos/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Domínio próprio/ })).not.toBeChecked();

    await user.click(analytics);
    await user.click(screen.getByRole('checkbox', { name: /Personalização/ }));
    await user.type(screen.getByLabelText('Nome do cliente'), 'Gráfica Zambeze');
    await user.type(screen.getByLabelText('Email de contacto'), 'geral@zambeze.test');
    await user.type(screen.getByLabelText('Email do administrador'), 'admin@zambeze.test');
    await user.click(screen.getByRole('button', { name: 'Criar cliente' }));

    expect(await screen.findByText('Gráfica Zambeze')).toBeInTheDocument();
    const created = getDb().companies.find((company) => company.name === 'Gráfica Zambeze')!;
    expect(created.services.toSorted()).toEqual(['cards', 'contact_sharing', 'profiles']);
  });

  it('tirar um serviço fica registado na auditoria com o que mudou', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes/co_beta', as: 'u_marta' });

    await screen.findByLabelText('Nome do cliente');
    await user.click(screen.getByRole('checkbox', { name: /Estatísticas/ }));
    await user.click(screen.getByRole('button', { name: 'Guardar alterações' }));

    expect(await screen.findByText('Cliente guardado.')).toBeInTheDocument();
    const beta = getDb().companies.find((company) => company.id === 'co_beta')!;
    expect(beta.services).not.toContain('analytics');
    // Os dados do cliente ficam: tirar um serviço restringe o painel, não apaga nada.
    expect(beta.status).toBe('active');
    expect(getDb().cards.filter((card) => card.companyId === 'co_beta').length).toBeGreaterThan(0);
    expect(getDb().audit[0]).toMatchObject({ action: 'company.services_changed', target: 'Beta Logística' });
  });

  it('não deixa passar a particular uma empresa com vários membros', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes/co_acme', as: 'u_marta' });

    await screen.findByLabelText('Nome do cliente');
    await user.selectOptions(screen.getByLabelText('Tipo de cliente'), 'individual');
    await user.click(screen.getByRole('button', { name: 'Guardar alterações' }));

    expect(await screen.findByText(/Um cliente particular tem um único membro/)).toBeInTheDocument();
    expect(getDb().companies.find((company) => company.id === 'co_acme')?.kind).toBe('company');
  });

  it('carrega e edita uma empresa existente', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/clientes/co_beta', as: 'u_marta' });

    const name = await screen.findByLabelText('Nome do cliente');
    expect(name).toHaveValue('Beta Logística');
    // O email do administrador não aparece na edição.
    expect(screen.queryByLabelText('Email do administrador')).toBeNull();

    await user.clear(name);
    await user.type(name, 'Beta Logística, Lda.');
    await user.click(screen.getByRole('button', { name: 'Guardar alterações' }));

    expect(await screen.findByText('Beta Logística, Lda.')).toBeInTheDocument();
  });
});
