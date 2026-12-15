import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/mocks/db';
import { renderApp } from '@/test/utils';

const MOTIVO = 'Investigar o perfil duplicado comunicado no pedido 412.';

async function conceder(user: ReturnType<typeof userEvent.setup>, companyId: string = 'co_acme'): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Conceder acesso' }));
  const dialogo = await screen.findByRole('dialog');
  await user.selectOptions(within(dialogo).getByLabelText('Cliente'), companyId);
  await user.type(within(dialogo).getByLabelText('Motivo'), MOTIVO);
  await user.click(within(dialogo).getByRole('button', { name: 'Conceder' }));
}

describe('AccessPage', () => {
  it('o operador concede um acesso com motivo e prazo', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/acessos', as: 'u_marta' });
    expect(await screen.findByText('Não há acessos delegados')).toBeInTheDocument();

    await conceder(user);

    expect(await screen.findByText('Acesso concedido.')).toBeInTheDocument();
    expect(await screen.findByText(MOTIVO)).toBeInTheDocument();
    expect(screen.getByText('Ativo')).toBeInTheDocument();
    expect(getDb().accessGrants).toHaveLength(1);
    // 24 horas é o valor por omissão do formulário, e tem de chegar ao servidor.
    const expira = Date.parse(getDb().accessGrants[0]!.expiresAt) - Date.now();
    expect(expira).toBeGreaterThan(23 * 3_600_000);
    expect(expira).toBeLessThanOrEqual(24 * 3_600_000);
  });

  it('não deixa conceder com um motivo que não diz nada', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/acessos', as: 'u_marta' });
    await screen.findByText('Não há acessos delegados');

    await user.click(screen.getByRole('button', { name: 'Conceder acesso' }));
    const dialogo = await screen.findByRole('dialog');
    await user.selectOptions(within(dialogo).getByLabelText('Cliente'), 'co_acme');
    await user.type(within(dialogo).getByLabelText('Motivo'), 'suporte');
    await user.click(within(dialogo).getByRole('button', { name: 'Conceder' }));

    expect(await within(dialogo).findByRole('alert')).toHaveTextContent('O texto é demasiado curto.');
    expect(getDb().accessGrants).toHaveLength(0);
  });

  it('revoga depois de confirmar', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/acessos', as: 'u_marta' });
    await screen.findByText('Não há acessos delegados');
    await conceder(user);
    await screen.findByText(MOTIVO);

    await user.click(screen.getByRole('button', { name: 'Revogar' }));
    const confirmacao = await screen.findByRole('dialog');
    await user.click(within(confirmacao).getByRole('button', { name: 'Revogar' }));

    expect(await screen.findByText('Acesso revogado.')).toBeInTheDocument();
    expect(await screen.findByText('Revogado')).toBeInTheDocument();
    // Revogar não apaga: a delegação fica no histórico.
    expect(getDb().accessGrants).toHaveLength(1);
    expect(getDb().accessGrants[0]?.revokedAt).not.toBeNull();
  });

  it('o cliente vê as delegações sobre si, sem as poder conceder nem revogar', async () => {
    // A delegação é posta nos dados, e não concedida pela interface: aqui o que se verifica é o que o
    // cliente vê, e dois `renderApp` na mesma prova deixavam duas aplicações montadas ao mesmo tempo.
    getDb().accessGrants.push({
      id: 'ag_teste',
      companyId: 'co_acme',
      granteeId: 'u_marta',
      granteeEmail: 'marta.plataforma@nfc.test',
      createdByEmail: 'marta.plataforma@nfc.test',
      createdById: 'u_marta',
      reason: MOTIVO,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    });

    renderApp({ route: '/painel/acessos', as: 'u_ana' });
    expect(await screen.findByText(MOTIVO)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conceder acesso' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revogar' })).toBeNull();
  });

  it('quem não presta contas pela organização não entra na página', async () => {
    renderApp({ route: '/painel/acessos', as: 'u_edu' });
    expect(await screen.findByRole('heading', { name: 'Sem permissão' })).toBeInTheDocument();
  });
});
