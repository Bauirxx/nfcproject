// Testes de ponta a ponta (T-FE-27; RNF-FE-01, RNF-FE-06 e RNF-FE-09).
// Correm contra o BUILD servido pelo `vite preview`, que aplica a CSP de produção (ADR-0006 e ADR-0009):
// qualquer código incompatível com a CSP falha aqui, antes de chegar a produção. O modo `e2e` inclui a
// API simulada (MSW), por isso não é preciso backend nem base de dados.
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const isCi = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e',
  // Cada ficheiro parte de dados de demonstração próprios (a API simulada guarda-os no localStorage
  // do contexto, que o Playwright isola por teste), por isso os ficheiros podem correr em paralelo.
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: isCi ? [['list'], ['html', { open: 'never' }]] : [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  webServer: {
    command: 'pnpm build:e2e && pnpm preview',
    url: BASE_URL,
    reuseExistingServer: !isCi,
    timeout: 180_000,
  },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // RNF-FE-06: a interface tem de funcionar a partir de 360 px, em Android e iPhone.
    { name: 'mobile-360', use: { ...devices['Pixel 5'], viewport: { width: 360, height: 740 } } },
  ],
});
