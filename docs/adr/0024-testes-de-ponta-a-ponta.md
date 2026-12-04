# ADR-0024 — Testes de ponta a ponta com Playwright contra o build de produção

- Estado: aceite
- Data: 2026-12-02
- Requisitos: RNF-FE-01, RNF-FE-03, RNF-FE-06, RNF-FE-09 (tarefa T-FE-27)

## Contexto

A suite de componentes (Vitest + Testing Library + axe, ADR-0007 e T-FE-26) corre em jsdom, e há três
classes de defeito que o jsdom não consegue ver:

1. **Violações da CSP.** A CSP de produção (ADR-0006) proíbe `style` em linha, `eval` e qualquer
   origem externa. O jsdom não aplica CSP nenhuma, e o servidor de desenvolvimento do Vite injeta
   estilos em linha, por isso nem `pnpm dev` revela o problema. Um componente incompatível com a CSP
   passava todos os testes e só falhava em produção.
2. **Contraste de cor.** O axe em jsdom devolve sempre «incomplete» para `color-contrast`, porque não
   há layout nem cores calculadas.
3. **Comportamento a 360 px** (RNF-FE-06) e descarregamentos reais (VCF, PNG e SVG do QR Code).

## Decisão

Adotar o **Playwright** (`@playwright/test`), com Chromium apenas, a correr **contra o build**
servido pelo `vite preview` — não contra o servidor de desenvolvimento. O `vite preview` serve os
mesmos ficheiros e os mesmos cabeçalhos que o alojamento, incluindo a CSP, por isso qualquer
incompatibilidade falha no CI.

Os testes correm com `--mode e2e`, que inclui a API simulada em MSW (ADR-0009): não é preciso
backend, base de dados nem segredos, e os dados de demonstração são os mesmos que os testes de
componentes usam.

Decisões de detalhe:

- **Dois projetos**: `desktop` (Desktop Chrome) e `mobile-360` (Pixel 5 com viewport de 360 px).
  Todos os fluxos correm nos dois, o que verifica o RNF-FE-06 a cada alteração.
- **Guarda de CSP em todos os testes**: o fixture `page` escuta a consola e falha o teste se o
  browser tiver recusado qualquer coisa por causa da CSP, ou se houver um erro de JavaScript não
  tratado. Não é preciso um teste dedicado: a violação falha o teste onde aparecer.
- **axe num browser real** com `@axe-core/playwright`, com a regra `color-contrast` ativa. É este o
  sítio onde o contraste da interface é medido de facto.
- **Cinco ficheiros, um por fluxo** (RNF-FE-09): login com MFA, criar e ativar um cartão, editar o
  perfil, a página pública, e o envio de contacto. 27 testes, 54 execuções.

## Alternativas consideradas

- **Cypress.** Não tem um modo multi-dispositivo equivalente aos `projects`, a emulação móvel é só
  redimensionar a janela, e o modelo de execução dentro da própria página complica a captura de
  violações da CSP.
- **Correr contra `vite dev`.** Mais rápido a arrancar, mas o Vite injeta estilos em linha em
  desenvolvimento, o que obrigaria a relaxar a CSP nos testes — e perder-se-ia exatamente a classe de
  defeito que motivou este ADR.
- **Testar contra o backend real e o Supabase.** Precisaria de segredos no CI, de uma base de dados
  por execução e de limpeza entre testes. O isolamento entre empresas e a autorização já são
  verificados do lado do servidor pelos testes de integração (`DB_INTEGRATION=1`). Aqui interessa a
  interface.
- **Só mais testes em jsdom.** Não resolve nenhum dos três pontos do contexto.

## Consequências

- O CI ganha um job `e2e` (~2 minutos) que instala o Chromium do Playwright. O browser não vem do
  lockfile: a versão é a que a versão fixada de `@playwright/test` exige.
- O relatório HTML é guardado como artefacto quando o job falha, com rasto (`trace`) na repetição.
- Logo na primeira execução completa, apanhou um defeito real que a suite em jsdom não via: os badges
  `success` e `warning` tinham 3,9:1 de contraste sobre o próprio fundo tingido a 15%, abaixo dos
  4,5:1 do WCAG AA. Corrigido escurecendo `--success` e `--warning` no tema claro (5,4:1 e 5,2:1).
- O axe num browser só mede **o que está no ecrã nos fluxos testados**. O badge `warning` (cartão
  perdido), por exemplo, não aparece em nenhum dos cinco fluxos, e o tema escuro não é exercitado nos
  e2e. Por isso acrescentou-se `apps/web/src/styles/tokens.test.ts`, que lê os tokens do próprio
  `index.css` e calcula o contraste de **todos** os pares nos dois temas — incluindo a mistura a 15%
  dos badges, que é a combinação mais apertada da interface. Encontrou logo um terceiro defeito: no
  tema escuro, `--destructive` (`#f87171`) dava 4,47:1 sobre `muted` tingido; passou a `#fca5a5`.
  Este teste corre em Node (lê um ficheiro), por isso está no `tsconfig.node.json`.
- Os seletores dos testes passam a ser parte do contrato de acessibilidade: um controlo sem nome
  acessível distinto é difícil de localizar. Também aqui se corrigiu um caso real — o seletor nativo
  de cor tinha exatamente o mesmo nome acessível que o campo de texto ao lado (`ColorField`).
