import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { resetDb } from '@/mocks/db';
import { resetToasts } from '@/shared/components/ui/toast-store';
import { server } from '@/mocks/server';

// Os `findBy*` esperam por omissão 1 s, o que é pouco quando os três pacotes correm em paralelo (o
// `pnpm test` da raiz e o CI): sob contenção de CPU, testes corretos falhavam por *timeout*. Cinco
// segundos não escondem defeitos — um teste genuinamente quebrado continua a falhar, só mais tarde.
configure({ asyncUtilTimeout: 5_000 });

// A API simulada responde a todos os pedidos /api/* durante os testes; qualquer outro pedido é um erro.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));

afterEach(() => {
  cleanup();
  // Rotas acrescentadas por um teste (`server.use`) e dados de demonstração voltam ao estado inicial.
  server.resetHandlers();
  resetDb();
  // O store de avisos é de módulo: sem isto, um aviso de um teste aparecia no seguinte.
  resetToasts();
});

afterAll(() => server.close());
