import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/mocks/db';
import { renderApp } from '@/test/utils';

/** Na API simulada, um domínio que comece por `verificado.` passa a verificação; os outros não. */
const VERIFICAVEL = 'verificado.exemplo.co.mz';

/** A linha do domínio na tabela — o nome também aparece no cartão das instruções do registo TXT. */
function naTabela(): ReturnType<typeof within> {
  return within(screen.getByRole('table'));
}

async function registar(user: ReturnType<typeof userEvent.setup>, hostname: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Registar domínio' }));
  const dialogo = await screen.findByRole('dialog');
  await user.type(within(dialogo).getByLabelText('Domínio'), hostname);
  await user.selectOptions(within(dialogo).getByLabelText('Perfil a mostrar'), 'p_paula');
  await user.click(within(dialogo).getByRole('button', { name: 'Registar' }));
}

describe('DomainsPage', () => {
  it('o cliente regista um domínio e recebe as instruções do registo TXT', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/dominios', as: 'u_ana' });
    expect(await screen.findByText('Ainda não há domínios próprios')).toBeInTheDocument();

    await registar(user, 'cartao.exemplo.co.mz');

    expect(await screen.findByText('Domínio registado. Falta publicar o registo TXT.')).toBeInTheDocument();
    expect(await naTabela().findByText('cartao.exemplo.co.mz')).toBeInTheDocument();
    // Nasce por verificar, e o segredo é mostrado porque é o cliente que o põe no DNS.
    const registo = getDb().customDomains[0]!;
    expect(registo.status).toBe('pending');
    expect(screen.getByText(/_nfc-business\.cartao\.exemplo\.co\.mz/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(registo.verification))).toBeInTheDocument();
  });

  it('não aceita um endereço com esquema nem caminho: um domínio é um nome', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/dominios', as: 'u_ana' });
    await screen.findByText('Ainda não há domínios próprios');

    await user.click(screen.getByRole('button', { name: 'Registar domínio' }));
    const dialogo = await screen.findByRole('dialog');
    await user.type(within(dialogo).getByLabelText('Domínio'), 'https://cartao.exemplo.co.mz/perfil');
    await user.selectOptions(within(dialogo).getByLabelText('Perfil a mostrar'), 'p_paula');
    await user.click(within(dialogo).getByRole('button', { name: 'Registar' }));

    expect(await within(dialogo).findByRole('alert')).toBeInTheDocument();
    expect(getDb().customDomains).toHaveLength(0);
  });

  it('o mesmo domínio não se regista duas vezes', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/dominios', as: 'u_ana' });
    await screen.findByText('Ainda não há domínios próprios');
    await registar(user, 'cartao.exemplo.co.mz');
    await naTabela().findByText('cartao.exemplo.co.mz');

    await registar(user, 'cartao.exemplo.co.mz');

    expect(await screen.findByText('Este endereço já está a ser usado.')).toBeInTheDocument();
    expect(getDb().customDomains).toHaveLength(1);
  });

  it('a verificação que encontra o registo marca o domínio como verificado', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/dominios', as: 'u_ana' });
    await screen.findByText('Ainda não há domínios próprios');
    await registar(user, VERIFICAVEL);
    await naTabela().findByText(VERIFICAVEL);

    await user.click(screen.getByRole('button', { name: 'Verificar' }));

    expect(await screen.findByText('Domínio verificado.')).toBeInTheDocument();
    expect(getDb().customDomains[0]!.status).toBe('verified');
  });

  it('a verificação que não encontra o registo diz que ainda não está lá, e não falha', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/dominios', as: 'u_ana' });
    await screen.findByText('Ainda não há domínios próprios');
    await registar(user, 'cartao.exemplo.co.mz');
    await naTabela().findByText('cartao.exemplo.co.mz');

    await user.click(screen.getByRole('button', { name: 'Verificar' }));

    expect(await screen.findByText(/ainda não foi encontrado/)).toBeInTheDocument();
    expect(getDb().customDomains[0]!.status).toBe('failed');
  });

  it('remover o domínio não mexe no endereço gravado no chip', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/painel/dominios', as: 'u_ana' });
    await screen.findByText('Ainda não há domínios próprios');
    await registar(user, 'cartao.exemplo.co.mz');
    await naTabela().findByText('cartao.exemplo.co.mz');
    const tokens = getDb().cards.map((card) => card.token);

    await user.click(screen.getByRole('button', { name: 'Remover' }));
    const confirmacao = await screen.findByRole('dialog');
    expect(within(confirmacao).getByText(/é esse que está gravado nos chips/)).toBeInTheDocument();
    await user.click(within(confirmacao).getByRole('button', { name: 'Remover' }));

    expect(await screen.findByText('Domínio removido.')).toBeInTheDocument();
    expect(getDb().customDomains).toHaveLength(0);
    expect(getDb().cards.map((card) => card.token)).toEqual(tokens);
  });

  it('o operador da plataforma vê os domínios dos clientes, mas não os regista por eles', async () => {
    getDb().customDomains.push({
      id: 'dom_1',
      companyId: 'co_acme',
      profileId: 'p_paula',
      hostname: 'cartao.exemplo.co.mz',
      verification: 'a'.repeat(32),
      status: 'pending',
      verifiedAt: null,
      checkedAt: null,
      createdAt: new Date().toISOString(),
    });
    renderApp({ route: '/painel/dominios', as: 'u_marta' });

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(naTabela().getByText('cartao.exemplo.co.mz')).toBeInTheDocument();
    // Quem tem de mexer no DNS é o cliente: o operador acrescenta o domínio ao alojamento.
    expect(screen.queryByRole('button', { name: 'Registar domínio' })).not.toBeInTheDocument();
  });
});
