// Fluxo 5: envio de contacto pelo dono do perfil (RF-FE-14, RF-FE-15 e RF-FE-16).
import { MOCK_TOKENS } from '../src/mocks/credentials';
import { expect, expectNoAxeViolations, signIn, test } from './fixtures';

test('o dono envia o contacto por email e vê o destinatário mascarado no histórico', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/painel/enviar-contacto');

  await expect(page.getByText(/Paula Machava partilhou consigo/)).toBeVisible();
  await page.getByLabel('Email do destinatário').fill('cliente.e2e@exemplo.test');
  await page.getByRole('button', { name: 'Enviar por email' }).click();

  await expect(page.getByText('Email enviado ao destinatário.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'c•••@e•••.test' })).toBeVisible();
  // O endereço completo nunca aparece na interface.
  await expect(page.getByText('cliente.e2e@exemplo.test')).toHaveCount(0);
});

test('o canal WhatsApp abre o wa.me com a mensagem e regista o envio', async ({ page, context }) => {
  // O wa.me é externo: responde-se localmente para o URL aberto ficar inspecionável.
  await context.route('https://wa.me/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<title>wa.me</title>' }),
  );
  await signIn(page, 'owner');
  await page.goto('/painel/enviar-contacto');
  await expect(page.getByText(/Paula Machava partilhou consigo/)).toBeVisible();

  await page.getByLabel('Canal').selectOption('whatsapp');
  await page.getByLabel('Número do destinatário').fill('841234567');
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Abrir no WhatsApp' }).click();

  const opened = await popup;
  expect(opened.url()).toContain('https://wa.me/258841234567');
  expect(decodeURIComponent(opened.url())).toContain('partilhou consigo o seu cartão');
  await opened.close();
  await expect(page.getByText('Envio registado. Abrimos o WhatsApp com a mensagem.')).toBeVisible();
});

test('a nota pessoal recusa links', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/painel/enviar-contacto');
  await expect(page.getByText(/Paula Machava partilhou consigo/)).toBeVisible();

  await page.getByLabel('Email do destinatário').fill('cliente@exemplo.test');
  await page.getByLabel(/Nota pessoal/).fill('veja https://outro-site.test');
  await page.getByRole('button', { name: 'Enviar por email' }).click();

  await expect(page.getByText('A nota só pode ter texto simples, sem links nem HTML.')).toBeVisible();
});

test('o dono envia o contacto a partir da sua própria página pública', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/c/${MOCK_TOKENS.activeCard}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Paula Machava' })).toBeVisible();

  await page.getByRole('button', { name: 'Enviar o meu contacto' }).click();
  await page.getByLabel('Email do destinatário').fill('cliente.publico@exemplo.test');
  await page.getByRole('button', { name: 'Enviar por email' }).click();

  await expect(page.getByText('Email enviado ao destinatário.')).toBeVisible();
});

test('o formulário de envio não tem violações de acessibilidade', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/painel/enviar-contacto');
  await expect(page.getByText(/Paula Machava partilhou consigo/)).toBeVisible();
  await expectNoAxeViolations(page);
});
