// Verificação de acessibilidade nos testes de componentes (RNF-FE-03 e RNF-FE-09; T-FE-26).
// O ADR-0007 rejeitou `vitest-axe`/`jest-axe` (camadas finas sobre o axe) e decidiu usar o axe-core
// diretamente com um helper próprio. Este é o helper.
import axe, { type Result, type RunOptions } from 'axe-core';
import { expect } from 'vitest';

/** Só as regras WCAG 2.0/2.1/2.2 nos níveis A e AA, que é o que o RNF-FE-03 exige. */
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

const BASE_OPTIONS: RunOptions = {
  runOnly: { type: 'tag', values: WCAG_AA_TAGS },
  rules: {
    // `color-contrast` precisa de layout e de cores calculadas, que o jsdom não tem (devolve sempre
    // «incomplete»). O contraste é verificado por cálculo em `packages/shared/src/contrast.test.ts`,
    // pelo editor de temas (que bloqueia o guardar abaixo de AA) e, num browser real, pelo Playwright (`apps/web/e2e/`, ADR-0024).
    'color-contrast': { enabled: false },
  },
};

/** Uma violação em texto legível: regra, impacto, porquê e onde. */
function describeViolation(violation: Result): string {
  const targets = violation.nodes
    .slice(0, 3)
    .map((node) => `    - ${node.target.join(' ')}\n      ${node.failureSummary?.replace(/\n/g, '\n      ') ?? ''}`)
    .join('\n');
  const more = violation.nodes.length > 3 ? `\n    (e mais ${violation.nodes.length - 3} elemento(s))` : '';
  return `  [${violation.impact ?? 'sem impacto'}] ${violation.id}: ${violation.help}\n${targets}${more}`;
}

export interface AxeCheckOptions {
  /** Regras a desligar neste caso, sempre com uma razão no comentário de quem chama. */
  disableRules?: string[];
}

/**
 * Corre o axe no elemento dado e falha o teste com a lista de violações.
 * Uso: `await expectNoAxeViolations(container)` depois de o ecrã ter os dados carregados.
 */
export async function expectNoAxeViolations(
  element: Element = document.body,
  options: AxeCheckOptions = {},
): Promise<void> {
  const rules = { ...BASE_OPTIONS.rules };
  for (const rule of options.disableRules ?? []) rules[rule] = { enabled: false };

  const results = await axe.run(element, { ...BASE_OPTIONS, rules });
  const message =
    results.violations.length === 0
      ? ''
      : `${results.violations.length} violação(ões) de acessibilidade (WCAG 2.2 AA):\n${results.violations
          .map(describeViolation)
          .join('\n')}`;
  expect(message, message).toBe('');
}

/** Corre a verificação com o modo escuro ativo e repõe o tema no fim. */
export async function expectNoAxeViolationsInDarkMode(
  element: Element = document.body,
  options: AxeCheckOptions = {},
): Promise<void> {
  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  root.classList.add('dark');
  try {
    await expectNoAxeViolations(element, options);
  } finally {
    if (!wasDark) root.classList.remove('dark');
  }
}
