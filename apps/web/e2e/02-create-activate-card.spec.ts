// Fluxo 2: criar um cartão, associar um perfil e ativá-lo (RF-FE-10 e RF-FE-11).
import type { Page } from '@playwright/test';
import { expect, expectNoAxeViolations, signIn, test } from './fixtures';

/** O estado do cartão: o badge ao lado do título (o histórico repete os mesmos nomes). */
const status = (page: Page) => page.locator('h1 + span');

test('o editor cria um cartão, associa um perfil e ativa-o', async ({ page }) => {
  await signIn(page, 'editor');
  await page.goto('/painel/cartoes');

  await page.getByRole('button', { name: 'Criar cartão' }).click();
  await page.getByLabel(/Nome do cartão/).fill('Feira de Maputo · e2e');
  await page.getByRole('button', { name: 'Criar', exact: true }).click();

  // A criação abre o detalhe do cartão novo, ainda inativo e sem perfil.
  await expect(page.getByRole('heading', { level: 1, name: 'Feira de Maputo · e2e' })).toBeVisible();
  await expect(status(page)).toHaveText('Inativo');

  // O endereço do chip é o URL público com o token de 22 caracteres (128 bits em base64url).
  const chip = page.getByLabel('Endereço do chip');
  await expect(chip).toHaveValue(/\/c\/[A-Za-z0-9_-]{22}$/);

  // O select de perfil só aparece depois de pedir a alteração.
  await page.getByRole('button', { name: 'Alterar perfil' }).click();
  await page.getByLabel('Perfil associado').selectOption({ label: 'Paula Machava' });
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('Paula Machava')).toBeVisible();

  await page.getByRole('button', { name: 'Ativar', exact: true }).click();
  await expect(status(page)).toHaveText('Ativo');

  // O histórico mostra o percurso do cartão.
  await expect(page.getByText('Cartão criado')).toBeVisible();
  await expect(page.getByText('Ativado')).toBeVisible();
});

test('o cartão novo aparece na lista e a pesquisa encontra-o', async ({ page }) => {
  await signIn(page, 'editor');
  await page.goto('/painel/cartoes');
  await page.getByRole('button', { name: 'Criar cartão' }).click();
  await page.getByLabel(/Nome do cartão/).fill('Cartão procurável e2e');
  await page.getByRole('button', { name: 'Criar', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cartão procurável e2e' })).toBeVisible();

  await page.goto('/painel/cartoes');
  await page.getByLabel('Procurar cartões').fill('procurável');
  await expect(page.getByRole('cell', { name: 'Cartão procurável e2e' })).toBeVisible();
});

test('desativar pede confirmação e o bloqueio é definitivo', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await page.goto('/painel/cartoes/c_paula');
  await expect(status(page)).toHaveText('Ativo');

  await page.getByRole('button', { name: 'Desativar' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Desativar o cartão?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Desativar' }).click();
  await expect(status(page)).toHaveText('Inativo');

  await page.getByRole('button', { name: 'Bloquear' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bloquear' }).click();
  await expect(status(page)).toHaveText('Bloqueado');
  // Bloqueado é terminal: não há mais ações de estado.
  await expect(page.getByRole('button', { name: 'Ativar', exact: true })).toHaveCount(0);
});

test('o detalhe do cartão não tem violações de acessibilidade', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await page.goto('/painel/cartoes/c_paula');
  await expect(page.getByLabel('Endereço do chip')).toBeVisible();
  await expectNoAxeViolations(page);
});
