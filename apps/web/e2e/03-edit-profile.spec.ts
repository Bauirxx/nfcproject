// Fluxo 3: editar o perfil e ver a alteração na página pública (RF-FE-12 e RF-FE-13).
import { MOCK_TOKENS } from '../src/mocks/credentials';
import { expect, expectNoAxeViolations, signIn, test } from './fixtures';

test('o administrador edita o perfil e a alteração chega à página pública', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await page.goto('/painel/perfis/p_paula');
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();

  const title = page.getByRole('textbox', { name: /^Cargo/ });
  await title.fill('Diretora Comercial e2e');
  await page.getByRole('button', { name: 'Guardar alterações' }).click();
  await expect(page.getByText('Perfil guardado.')).toBeVisible();

  // A página pública lê o mesmo perfil: o cargo novo aparece lá.
  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();
  await expect(page.getByText('Diretora Comercial e2e')).toBeVisible();
});

test('esconder um campo retira-o da página pública', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await page.goto('/painel/perfis/p_paula');
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();

  await page.getByRole('switch', { name: /Mostrar a apresentação/ }).click();
  await page.getByRole('button', { name: 'Guardar alterações' }).click();
  await expect(page.getByText('Perfil guardado.')).toBeVisible();

  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();
  await expect(page.getByText(/Ajudo empresas a encontrar/)).toHaveCount(0);
});

test('os contactos reordenam-se pelos botões, sem arrastar (WCAG 2.5.7)', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await page.goto('/painel/perfis/p_paula');
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();

  const values = page.getByRole('textbox', { name: /^Contacto/ });
  const first = await values.first().inputValue();
  await page.getByRole('button', { name: 'Mover o contacto para baixo' }).first().click();
  await expect(values.nth(1)).toHaveValue(first);
});

test('um tema sem contraste suficiente não se pode guardar', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await page.goto('/painel/perfis/p_paula');
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();

  await page.getByRole('textbox', { name: 'Cor do texto', exact: true }).fill('#dddddd');
  await expect(page.getByText('Aumente o contraste para poder guardar o tema.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar tema' })).toBeDisabled();
});

test('o editor de perfil não tem violações de acessibilidade', async ({ page }) => {
  await signIn(page, 'companyAdmin');
  await page.goto('/painel/perfis/p_paula');
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();
  await expectNoAxeViolations(page);
});
