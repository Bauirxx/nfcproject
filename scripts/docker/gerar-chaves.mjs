// Gera `.docker/env`: as passwords e as chaves JWT do stack local (ADR-0029).
//
// Porque é que não estão no repositório: CLAUDE.md, regra 9 — nenhum segredo no código. Os valores são
// aleatórios **por máquina** e o ficheiro está no .gitignore, por isso nada com aspeto de segredo entra
// no Git e o gitleaks não tem nada para encontrar. Dois computadores nunca partilham estas chaves.
//
// As chaves `anon` e `service_role` são JWTs HS256 assinados com o JWT_SECRET, como as do Supabase: o
// GoTrue valida-as com o mesmo segredo e aceita a de `service_role` nas rotas de administração
// (GOTRUE_JWT_ADMIN_ROLES=service_role).
//
//   node scripts/docker/gerar-chaves.mjs           # cria o ficheiro se não existir
//   node scripts/docker/gerar-chaves.mjs --forcar   # recria (invalida as sessões e o volume da base de dados)
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const FICHEIRO = '.docker/env';
const forcar = process.argv.includes('--forcar');

if (existsSync(FICHEIRO) && !forcar) {
  console.log(`${FICHEIRO} já existe: mantido. Para recriar: node scripts/docker/gerar-chaves.mjs --forcar`);
  process.exit(0);
}

/** Hexadecimal: entra sem codificação em `postgresql://utilizador:password@…`. */
const hex = (bytes) => randomBytes(bytes).toString('hex');
const base64url = (valor) => Buffer.from(JSON.stringify(valor)).toString('base64url');

const jwtSecret = randomBytes(48).toString('base64url');

/** JWT HS256 com o papel pedido, válido 10 anos (é uma chave de API, não uma sessão). */
function chaveDeApi(role) {
  const agora = Math.floor(Date.now() / 1000);
  const cabecalho = base64url({ alg: 'HS256', typ: 'JWT' });
  const corpo = base64url({ role, iss: 'nfc-business-local', iat: agora, exp: agora + 60 * 60 * 24 * 3650 });
  const assinatura = createHmac('sha256', jwtSecret).update(`${cabecalho}.${corpo}`).digest('base64url');
  return `${cabecalho}.${corpo}.${assinatura}`;
}

const linhas = [
  '# Gerado por scripts/docker/gerar-chaves.mjs. NÃO versionar: está no .gitignore (CLAUDE.md, regra 9).',
  '# Valores aleatórios, válidos só nesta máquina e só para o stack local. Apagar este ficheiro e',
  '# recriá-lo obriga a recriar o volume da base de dados (scripts/docker-local.sh --recriar).',
  '',
  '# PostgreSQL',
  `POSTGRES_PASSWORD=${hex(24)}`,
  `APP_BACKEND_PASSWORD=${hex(24)}`,
  `AUTH_ADMIN_PASSWORD=${hex(24)}`,
  '',
  '# Supabase Auth (GoTrue): o segredo assina os tokens e as duas chaves de API abaixo.',
  `JWT_SECRET=${jwtSecret}`,
  `ANON_KEY=${chaveDeApi('anon')}`,
  `SERVICE_ROLE_KEY=${chaveDeApi('service_role')}`,
  '',
  '# Backend',
  `IP_HASH_SECRET=${hex(24)}`,
  '',
  '# Origem que o CsrfGuard aceita (regra 7). 8080 é o contentor do frontend.',
  '# Para trabalhar com o Vite no host, trocar para http://127.0.0.1:5173 e correr:',
  '#   docker compose --env-file .docker/env up -d --force-recreate api',
  'PUBLIC_APP_URL=http://127.0.0.1:8080',
  '',
].join('\n');

mkdirSync(dirname(FICHEIRO), { recursive: true });
// 0600: só o dono lê.
writeFileSync(FICHEIRO, linhas, { mode: 0o600 });
console.log(`${FICHEIRO} ${forcar ? 'recriado' : 'criado'} com valores aleatórios (modo 600).`);
