// Cria as contas de demonstração no Supabase Auth local (GoTrue), pela rota de administração.
//
// As credenciais são **as mesmas** da API simulada: vêm de `apps/web/src/mocks/credentials.ts`, a única
// fonte que existe para elas. Assim há um só conjunto para decorar, e nenhum valor novo com aspeto de
// segredo entra no repositório (CLAUDE.md, regra 9). Tudo fictício, em domínios `.test`.
//
// O papel e a empresa vão no `app_metadata`, que só o servidor escreve (regra 2) — é de lá que o
// `mapSupabaseUser` os lê em cada sessão, e é o que a migração 0006 espelha em `app.users`.
//
// O MFA **não** se semeia: as chaves TOTP do ficheiro de demonstração são da API simulada. Aqui o GoTrue
// é o verdadeiro, gera a sua própria chave, e o administrador configura-a no primeiro login — que é
// justamente o fluxo que vale a pena ver a funcionar (regra 1).
import { readFileSync } from 'node:fs';
import { MOCK_USERS } from '../../apps/web/src/mocks/credentials.ts';

const ENV_FILE = '.docker/env';
const GOTRUE = process.env.GOTRUE_URL ?? 'http://127.0.0.1:54321/auth/v1';

/** Lê `.docker/env` sem dependências: linhas `CHAVE=valor`, comentários com `#`. */
function lerEnv(caminho) {
  const valores = {};
  for (const linha of readFileSync(caminho, 'utf8').split('\n')) {
    const limpa = linha.trim();
    if (limpa === '' || limpa.startsWith('#')) continue;
    const separador = limpa.indexOf('=');
    if (separador > 0) valores[limpa.slice(0, separador)] = limpa.slice(separador + 1);
  }
  return valores;
}

const env = lerEnv(ENV_FILE);
const chave = env.SERVICE_ROLE_KEY;
if (!chave) {
  console.error(`Falta SERVICE_ROLE_KEY em ${ENV_FILE}.`);
  process.exit(1);
}

// `co_acme` e `co_beta` são as empresas que o `scripts/docker-local.sh` insere antes de isto correr.
const CONTAS = [
  { ...MOCK_USERS.platformAdmin, nome: 'Marta Nhaca', role: 'platform_admin', empresa: null },
  { ...MOCK_USERS.companyAdmin, nome: 'Ana Macuácua', role: 'company_admin', empresa: 'co_acme' },
  { ...MOCK_USERS.editor, nome: 'Eduardo Sitoe', role: 'company_editor', empresa: 'co_acme' },
  { ...MOCK_USERS.owner, nome: 'Paula Machava', role: 'profile_owner', empresa: 'co_acme' },
  { ...MOCK_USERS.newAdmin, nome: 'Nelson Tembe', role: 'company_admin', empresa: 'co_beta' },
];

const cabecalhos = {
  apikey: chave,
  Authorization: `Bearer ${chave}`,
  'Content-Type': 'application/json',
};

/** Procura a conta pelo email, para o script poder correr outra vez sem duplicar nada. */
async function porEmail(email) {
  const resposta = await fetch(`${GOTRUE}/admin/users?per_page=200`, { headers: cabecalhos });
  if (!resposta.ok) throw new Error(`listagem falhou: ${resposta.status} ${await resposta.text()}`);
  const { users = [] } = await resposta.json();
  return users.find((utilizador) => (utilizador.email ?? '').toLowerCase() === email.toLowerCase()) ?? null;
}

let criadas = 0;
let atualizadas = 0;

for (const conta of CONTAS) {
  const corpo = {
    email: conta.email,
    password: conta.password,
    email_confirm: true,
    app_metadata: { role: conta.role, company_id: conta.empresa },
    user_metadata: { name: conta.nome },
  };

  const existente = await porEmail(conta.email);
  if (existente) {
    // Atualiza o papel, a empresa e a password: deixa o stack coerente mesmo depois de mexidas à mão.
    const resposta = await fetch(`${GOTRUE}/admin/users/${existente.id}`, {
      method: 'PUT',
      headers: cabecalhos,
      body: JSON.stringify(corpo),
    });
    if (!resposta.ok) throw new Error(`${conta.email}: ${resposta.status} ${await resposta.text()}`);
    atualizadas += 1;
    console.log(`  ${conta.email.padEnd(28)} ${conta.role.padEnd(16)} (já existia, atualizada)`);
    continue;
  }

  const resposta = await fetch(`${GOTRUE}/admin/users`, {
    method: 'POST',
    headers: cabecalhos,
    body: JSON.stringify(corpo),
  });
  if (!resposta.ok) throw new Error(`${conta.email}: ${resposta.status} ${await resposta.text()}`);
  criadas += 1;
  console.log(`  ${conta.email.padEnd(28)} ${conta.role.padEnd(16)} criada`);
}

console.log(`  ${criadas} criada(s), ${atualizadas} atualizada(s).`);
