// Ponto de entrada. Decide pelo caminho (ADR-0003): a página pública é renderizada estaticamente
// (leve, sem router nem painel) e qualquer outro caminho carrega o painel por `import()` dinâmico.
// Só `import()` dinâmico sai do orçamento da página pública.
import './styles/index.css';
import { mountPublicCard } from './features/public-card/mount';

// `/c/<token>` (cartão) e `/p/<slug>` (perfil).
const PUBLIC_PATH = /^\/(c|p)\/([^/]+)\/?$/;

async function bootstrap(): Promise<void> {
  // Em desenvolvimento e e2e, a API é simulada com MSW antes de a aplicação arrancar (ADR-0009).
  if (__API_MOCKING__) {
    const { startMockApi } = await import('@/mocks/browser');
    await startMockApi();
  }

  const container = document.getElementById('root');
  if (!container) throw new Error('Elemento #root em falta no index.html');

  const match = PUBLIC_PATH.exec(window.location.pathname);
  if (match) {
    const kind = match[1] === 'c' ? 'card' : 'profile';
    const raw = match[2] ?? '';
    let id: string;
    try {
      id = decodeURIComponent(raw);
    } catch {
      id = raw;
    }
    mountPublicCard(container, { kind, id });
    return;
  }

  // Raiz do site: pode ser o domínio da plataforma (que leva ao painel) ou o **domínio próprio** de um
  // cliente, que serve a página pública do perfil dele (T-BE-31, ADR-0039). O painel começa a carregar em
  // paralelo com a pergunta ao servidor, para o caminho normal não ficar mais lento por causa disto.
  if (window.location.pathname === '/') {
    const painel = import('@/app/entry');
    const slug = await resolveHost();
    if (slug !== null) {
      mountPublicCard(container, { kind: 'profile', id: slug });
      return;
    }
    const { renderPanel } = await painel;
    renderPanel(container);
    return;
  }

  const { renderPanel } = await import('@/app/entry');
  renderPanel(container);
}

/**
 * O domínio atual é um domínio próprio verificado? Devolve o endereço do perfil, ou `null`.
 *
 * Sem cache nossa de propósito: guardar a resposta em `sessionStorage` seria pôr estado da aplicação no
 * armazenamento do browser (CLAUDE.md, regra 1). A resposta já vem com `Cache-Control: public, max-age=60`,
 * por isso é o cache do próprio browser que evita a repetição — e expira sozinho quando o domínio muda de
 * dono ou deixa de estar verificado, coisa que um valor guardado na sessão não fazia.
 */
async function resolveHost(): Promise<string | null> {
  try {
    const response = await fetch(`/api/public/hosts/${encodeURIComponent(window.location.host)}`, {
      headers: { Accept: 'application/json' },
    });
    const slug = response.ok ? ((await response.json()) as { slug?: unknown }).slug : null;
    return typeof slug === 'string' && slug !== '' ? slug : null;
  } catch {
    // Sem rede ou resposta inesperada: segue para o painel, que sabe lidar com a falta de sessão.
    return null;
  }
}

void bootstrap();
