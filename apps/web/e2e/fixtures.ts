// Base dos testes de ponta a ponta: deteção de violações da CSP, verificação de acessibilidade num
// browser real (onde o contraste é medível, ao contrário do jsdom) e início de sessão.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { MOCK_USERS, type MockUserKey } from '../src/mocks/credentials';
import { generateTotp } from '../src/mocks/totp';

/** O Chromium escreve as violações da CSP na consola; qualquer uma falha o teste (ADR-0006). */
const CSP_PATTERN = /content security policy|refused to (load|execute|apply|connect|frame|run)/i;

/**
 * `page` com guarda: no fim do teste, falha se o browser tiver recusado algo por causa da CSP
 * ou se houver um erro de JavaScript não tratado.
 */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      const text = message.text();
      if (message.type() === 'error' && CSP_PATTERN.test(text)) problems.push(`CSP recusou: ${text}`);
    });
    page.on('pageerror', (error) => problems.push(`erro de JavaScript: ${error.message}`));

    await use(page);

    expect(problems.join('\n'), problems.join('\n')).toBe('');
  },
});

export { expect };

/** Só as regras WCAG 2.0/2.1/2.2 A e AA (RNF-FE-03). Aqui o contraste é medido a sério. */
export async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])
    .analyze();
  const summary = results.violations
    .map((violation) => {
      const nodes = violation.nodes
        .map((node) => `      ${node.target.join(' ')}\n      ${node.failureSummary?.replace(/\n/g, ' ') ?? ''}`)
        .join('\n');
      return `[${violation.impact ?? '—'}] ${violation.id}: ${violation.help} (${violation.nodes.length})\n${nodes}`;
    })
    .join('\n');
  expect(summary, summary).toBe('');
}

/**
 * Abre o menu lateral quando a viewport é estreita (a 360 px a barra lateral está escondida e a
 * navegação passa por um painel colapsável, por causa da CSP; ver ADR-0006).
 */
export async function openMenuIfCollapsed(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Abrir o menu' });
  if (await toggle.isVisible()) await toggle.click();
}

/** Inicia sessão pela interface, incluindo o segundo passo quando a conta tem MFA. */
export async function signIn(page: Page, who: MockUserKey): Promise<void> {
  const account = MOCK_USERS[who];
  await page.goto('/entrar');
  await page.getByLabel('Email').fill(account.email);
  // Exato: o botão «Mostrar a palavra-passe» também tem «Palavra-passe» no nome acessível.
  await page.getByLabel('Palavra-passe', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Entrar' }).click();

  if (account.totpSecret) {
    await expect(page.getByRole('heading', { level: 1, name: 'Verificação em dois passos' })).toBeVisible();
    await page.getByLabel('Código de verificação').fill(await generateTotp(account.totpSecret));
    await page.getByRole('button', { name: 'Verificar' }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
}
