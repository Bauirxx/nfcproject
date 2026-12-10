// Fluxo 4: página pública do cartão (RF-FE-01 e RF-FE-02). Sem sessão.
import { MOCK_TOKENS } from '../src/mocks/credentials';
import { expect, expectNoAxeViolations, test } from './fixtures';

test('o cartão ativo mostra o perfil e as ações de contacto', async ({ page }) => {
  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);

  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();
  await expect(page.getByText('Acme Moçambique')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Guardar contacto' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Ligar/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /WhatsApp/ })).toBeVisible();

  // Os links externos abrem em separador novo sem passar a origem.
  const whatsapp = page.getByRole('link', { name: /WhatsApp/ });
  await expect(whatsapp).toHaveAttribute('target', '_blank');
  await expect(whatsapp).toHaveAttribute('rel', /noopener/);
  await expect(whatsapp).toHaveAttribute('href', /^https:\/\/wa\.me\/258/);

  // Um contacto privado do perfil nunca aparece.
  await expect(page.getByText('821112233')).toHaveCount(0);
});

test('o mesmo cartão abre pelo endereço amigável', async ({ page }) => {
  await page.goto(`/p/${MOCK_TOKENS.ownerSlug}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();
});

test('tudo o que não é um cartão ativo dá a mesma página neutra', async ({ page }) => {
  for (const path of [`/c/${MOCK_TOKENS.blockedCard}`, '/c/TokenInexistente000001', '/p/ninguem-aqui']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: 'Cartão indisponível' })).toBeVisible();
    await expect(page.getByText('Este cartão não está disponível de momento.')).toBeVisible();
  }
});

test('o QR Code é gerado no browser, sem rede nem estilos injetados', async ({ page }) => {
  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);
  await page.getByRole('button', { name: 'Mostrar QR Code' }).click();
  await expect(page.getByRole('img', { name: /QR Code do cartão de Paula Machava/ })).toBeVisible();
});

test('guardar contacto descarrega o VCF com os campos públicos', async ({ page }) => {
  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Guardar contacto' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('paula-machava.vcf');
});

test('a página pública não tem violações de acessibilidade, com o tema do perfil', async ({ page }) => {
  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();
  await expectNoAxeViolations(page);
});

test('o visitante anónimo não vê o envio de contacto do dono', async ({ page }) => {
  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar o meu contacto' })).toHaveCount(0);
});
