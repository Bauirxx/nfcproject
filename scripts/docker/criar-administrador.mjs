// Primeira conta da plataforma, no stack local (ADR-0031).
//
// Não há registo público (CLAUDE.md, regra 1): os utilizadores entram por convite. Alguém tem de ser o
// primeiro, e é esta conta — um `platform_admin` real, criado pela rota de administração do Supabase Auth,
// com o papel no `app_metadata`, que só o servidor escreve (regra 2). Daqui para a frente tudo se faz na
// aplicação: criar empresas, convidar administradores, e esses convidam os seus editores.
//
// Não semeia nada: nenhuma empresa, nenhum perfil, nenhum cartão. A base de dados fica como ficaria no
// primeiro dia de produção.
//
// Uso:
//   node scripts/docker/criar-administrador.mjs <email> <password>
//
// A password nunca é escrita em ficheiro nenhum: vem como argumento, é usada para criar a conta e
// desaparece com o processo. Quem a perder usa a recuperação da aplicação, ou corre isto outra vez com
// `--repor-password`.
import { readFileSync } from 'node:fs';
import { espelhar } from './espelho.mjs';

const GOTRUE = process.env.GOTRUE_URL ?? 'http://127.0.0.1:54321/auth/v1';
const [email, password, ...resto] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const reporPassword = process.argv.includes('--repor-password');

if (!email || !password || resto.length > 0) {
  console.error('Uso: node scripts/docker/criar-administrador.mjs <email> <password> [--repor-password]');
  process.exit(1);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error(`«${email}» não é um email válido.`);
  process.exit(1);
}
// Regra 1: mínimo de 12 caracteres. O GoTrue também recusa abaixo disso (GOTRUE_PASSWORD_MIN_LENGTH).
if (password.length < 12) {
  console.error('A palavra-passe tem de ter pelo menos 12 caracteres (regra 1).');
  process.exit(1);
}

function lerEnv(caminho) {
  const valores = {};
  for (const linha of readFileSync(caminho, 'utf8').split('\n')) {
    const limpa = linha.trim();
    if (limpa === '' || limpa.startsWith('#')) continue;
    const corte = limpa.indexOf('=');
    if (corte > 0) valores[limpa.slice(0, corte)] = limpa.slice(corte + 1);
  }
  return valores;
}

const chave = lerEnv('.docker/env').SERVICE_ROLE_KEY;
if (!chave) {
  console.error('Falta SERVICE_ROLE_KEY em .docker/env.');
  process.exit(1);
}
const cabecalhos = { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' };

async function existente() {
  const resposta = await fetch(`${GOTRUE}/admin/users?filter=${encodeURIComponent(email)}`, { headers: cabecalhos });
  if (!resposta.ok) throw new Error(`o Supabase Auth respondeu ${resposta.status} à procura da conta`);
  const { users = [] } = await resposta.json();
  return users.find((u) => u.email?.toLowerCase() === email.toLowerCase()) ?? null;
}

// `platform_admin` e sem empresa: é o papel que gere a plataforma e as empresas (CLAUDE.md, «Produto»).
const papel = { role: 'platform_admin', company_id: null };

const conta = await existente();
if (!conta) {
  const resposta = await fetch(`${GOTRUE}/admin/users`, {
    method: 'POST',
    headers: cabecalhos,
    body: JSON.stringify({ email, password, email_confirm: true, app_metadata: papel }),
  });
  if (!resposta.ok) {
    console.error(`Não foi possível criar a conta: ${resposta.status} ${(await resposta.text()).slice(0, 200)}`);
    process.exit(1);
  }
  const { id } = await resposta.json();
  espelhar({ id, email, nome: null, papel: papel.role, empresa: papel.company_id });
  console.log(`conta criada: ${email} (platform_admin)`);
} else {
  // Idempotente: garante o papel, e só toca na password se for pedido.
  const corpo = reporPassword ? { app_metadata: papel, password } : { app_metadata: papel };
  const resposta = await fetch(`${GOTRUE}/admin/users/${conta.id}`, {
    method: 'PUT',
    headers: cabecalhos,
    body: JSON.stringify(corpo),
  });
  if (!resposta.ok) {
    console.error(`Não foi possível atualizar a conta: ${resposta.status}`);
    process.exit(1);
  }
  // Também aqui, e não só na criação: é isto que destranca uma conta que ficou sem espelho (ADR-0027 fase B).
  espelhar({ id: conta.id, email, nome: conta.user_metadata?.name ?? null, papel: papel.role, empresa: papel.company_id });
  console.log(reporPassword ? `conta já existia: palavra-passe reposta (${email})` : `conta já existia: papel confirmado (${email})`);
}

console.log('O MFA é obrigatório para administradores (regra 1): configura-se no primeiro login.');
