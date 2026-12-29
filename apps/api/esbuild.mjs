// Empacota o backend NestJS num único ficheiro executável (dist/server.cjs), com o pacote partilhado
// incluído. A injeção de dependências é explícita (`@Inject`), por isso não dependemos de `emitDecoratorMetadata`.
import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  tsconfig: 'tsconfig.json',
  logLevel: 'info',
  // Mantém os nomes das classes: são o `context` dos logs JSON (ADR-0021) e o Nest usa-os nas mensagens.
  keepNames: true,
  // Dependências opcionais que o NestJS carrega só se existirem (não as usamos): ficam de fora do pacote.
  external: [
    '@nestjs/microservices',
    '@nestjs/websockets',
    '@nestjs/websockets/socket-module',
    '@nestjs/platform-socket.io',
    'class-transformer',
    'class-transformer/storage',
    'class-validator',
    'cache-manager',
    '@fastify/static',
    // Ligação nativa opcional do `pg` (usamos a implementação em JavaScript).
    'pg-native',
    // Módulo nativo: carregado de node_modules em runtime (binário da plataforma instalado pelo pnpm).
    'sharp',
    // O `pdfkit` lê as métricas das fontes (.afm) de dentro do seu próprio pacote em runtime: empacotá-lo
    // deixaria o JavaScript sem esses ficheiros ao lado.
    'pdfkit',
  ],
};

await build({ ...shared, entryPoints: ['src/main.ts'], outfile: 'dist/server.cjs' });
// Worker isolada do processamento de imagens (regra 8): ficheiro à parte, lançado sem variáveis de ambiente.
await build({ ...shared, entryPoints: ['src/uploads/image-worker.ts'], outfile: 'dist/image-worker.cjs' });

// Ficheiros que não são código e que o pacote precisa em runtime. O `esbuild` junta o JavaScript todo num
// ficheiro, mas não leva imagens atrás: o logótipo do aviso de pagamento tem de ser copiado à mão.
// O caminho relativo é o mesmo nos dois lados — em `src/billing` é `assets/`, e em `dist` também —, por isso
// o `join(__dirname, 'assets', ...)` do `invoice-pdf.ts` funciona em desenvolvimento e no pacote.
await mkdir('dist/assets', { recursive: true });
await cp('src/billing/assets', 'dist/assets', { recursive: true });

console.log('Backend empacotado em dist/server.cjs e dist/image-worker.cjs, com dist/assets.');
