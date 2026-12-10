// Contraste dos tokens de cor, calculado a partir do próprio `index.css` (RNF-FE-03).
//
// Porquê um teste e não só o axe: o axe mede o que está no ecrã, e em jsdom não mede cores nenhumas.
// Os e2e medem a sério, mas só os estados que aparecem nos cinco fluxos — o badge `warning` (cartão
// perdido), por exemplo, não aparece em nenhum. Aqui verificam-se todos os pares, nos dois temas,
// sem browser. A combinação `bg-<cor>/15 text-<cor>` dos badges é a mais apertada que existe na
// interface: o texto está sobre uma versão de si mesmo misturada com a superfície.
import { CONTRAST_AA_TEXT, contrastRatio, parseHexColor, type Rgb } from '@nfc-business/shared/contrast';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Lê-se o próprio ficheiro de estilos: a fonte da verdade é o CSS, não uma cópia das cores aqui.
// (Com `css: false` no Vitest, importar `./index.css?raw` devolve uma string vazia.)
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.css'), 'utf8');

/** Lê os tokens `--nome: #rrggbb;` de um bloco do `index.css`. */
function tokens(selector: string): Map<string, string> {
  const block = new RegExp(`${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  if (!block) throw new Error(`bloco «${selector}» não encontrado em index.css`);
  const found = new Map<string, string>();
  for (const match of block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    const [, name, value] = match;
    if (name && value) found.set(name, value.toLowerCase());
  }
  if (found.size === 0) throw new Error(`nenhum token em «${selector}»`);
  return found;
}

/** O valor de um token, com erro claro se o nome deixar de existir. */
function token(theme: Map<string, string>, name: string): string {
  const value = theme.get(name);
  if (!value) throw new Error(`token --${name} não existe (ou não é #rrggbb)`);
  return value;
}

const LIGHT = tokens(':root');
const DARK = tokens('\\.dark');

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** A cor que o browser mostra para `bg-<cor>/<alpha>` sobre uma superfície opaca. */
function blend(color: string, surface: string, alpha: number): string {
  const fg = parseHexColor(color);
  const bg = parseHexColor(surface);
  if (!fg || !bg) throw new Error(`cor inválida: ${color} sobre ${surface}`);
  return toHex([0, 1, 2].map((i) => Math.round(alpha * fg[i]! + (1 - alpha) * bg[i]!)) as unknown as Rgb);
}

function ratio(a: string, b: string): number {
  const value = contrastRatio(a, b);
  if (value === null) throw new Error(`cor inválida: ${a} ou ${b}`);
  return value;
}

describe.each([
  ['claro', LIGHT],
  ['escuro', DARK],
])('tema %s', (_name, theme) => {
  const surfaces = ['card', 'background', 'muted'] as const;

  // `Badge`: bg-<cor>/15 text-<cor>. `Alert`: bg-<cor>/10 com `text-foreground`, já coberto abaixo.
  it.each(['success', 'warning', 'destructive'])(
    'o badge %s tem pelo menos 4,5:1 sobre todas as superfícies',
    (key) => {
      for (const surface of surfaces) {
        const value = ratio(token(theme, key), blend(token(theme, key), token(theme, surface), 0.15));
        expect(value, `${key} sobre ${surface} tingido a 15%: ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          CONTRAST_AA_TEXT,
        );
      }
    },
  );

  // Ícones e textos curtos que usam a cor diretamente sobre a superfície (toasts, alertas, conta).
  it.each(['success', 'warning', 'destructive', 'foreground', 'muted-foreground'])(
    '%s tem pelo menos 4,5:1 sobre as superfícies opacas',
    (key) => {
      for (const surface of surfaces) {
        const value = ratio(token(theme, key), token(theme, surface));
        expect(value, `${key} sobre ${surface}: ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(CONTRAST_AA_TEXT);
      }
    },
  );

  it.each([
    ['primary', 'primary-foreground'],
    ['secondary', 'secondary-foreground'],
    ['accent', 'accent-foreground'],
    ['destructive', 'destructive-foreground'],
  ])('o texto de %s sobre o próprio fundo tem pelo menos 4,5:1', (bg, fg) => {
    const value = ratio(token(theme, fg), token(theme, bg));
    expect(value, `${fg} sobre ${bg}: ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(CONTRAST_AA_TEXT);
  });

  // Limites de campos e anel de foco: 3:1 (WCAG 1.4.11, componentes não textuais).
  it.each(['input', 'ring'])('%s tem pelo menos 3:1 sobre as superfícies', (key) => {
    for (const surface of surfaces) {
      const value = ratio(token(theme, key), token(theme, surface));
      expect(value, `${key} sobre ${surface}: ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
    }
  });
});
