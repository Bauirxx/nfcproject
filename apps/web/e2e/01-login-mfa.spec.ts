// Fluxo 1: início de sessão com verificação em dois passos (RF-FE-03).
import { MOCK_USERS } from '../src/mocks/credentials';
import { generateTotp } from '../src/mocks/totp';
import { expect, expectNoAxeViolations, openMenuIfCollapsed, signIn, test } from './fixtures';

test('o administrador entra com o código da aplicação de autenticação', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await expect(page.getByText('Olá, Ana Macuácua.')).toBeVisible();
});

test('credenciais erradas dão uma mensagem genérica e não entram', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByLabel('Email', { exact: true }).fill(MOCK_USERS.owner.email);
  await page.getByLabel('Palavra-passe', { exact: true }).fill('errada-de-proposito');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page.getByText('Email ou palavra-passe incorretos.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();
});

test('um código de verificação errado não inicia sessão', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByLabel('Email', { exact: true }).fill(MOCK_USERS.companyAdmin.email);
  await page.getByLabel('Palavra-passe', { exact: true }).fill(MOCK_USERS.companyAdmin.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByLabel('Código de verificação').fill('000000');
  await page.getByRole('button', { name: 'Verificar' }).click();

  await expect(page.getByText(/código não está correto/i)).toBeVisible();
});

test('terminar sessão volta ao login e o painel deixa de abrir', async ({ page }) => {
  await signIn(page, 'editor');
  await openMenuIfCollapsed(page);
  await page.getByRole('button', { name: 'Terminar sessão' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();

  await page.goto('/painel/cartoes');
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();
});

test('o ecrã de login não tem violações de acessibilidade (inclui contraste real)', async ({ page }) => {
  await page.goto('/entrar');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expectNoAxeViolations(page);
});

test('o segundo passo aceita o código seguinte depois de o anterior expirar', async ({ page }) => {
  const secret = MOCK_USERS.companyAdmin.totpSecret;
  test.skip(!secret, 'conta de teste sem TOTP');
  await page.goto('/entrar');
  await page.getByLabel('Email', { exact: true }).fill(MOCK_USERS.companyAdmin.email);
  await page.getByLabel('Palavra-passe', { exact: true }).fill(MOCK_USERS.companyAdmin.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  // Código do intervalo seguinte: a API simulada aceita o atual e os dois vizinhos (RFC 6238).
  await page.getByLabel('Código de verificação').fill(await generateTotp(secret!, Date.now() + 30_000));
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
});
