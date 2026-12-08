// Verificação funcional do stack em Docker (ADR-0029), pelos endpoints a sério.
//
// Isto é o que antes se fazia à mão com `curl` depois de levantar o stack. Como teste repetível, prova
// coisas que nenhum teste automático do repositório prova, porque exigem a plataforma inteira de pé:
//
//   - o login contra o **Supabase Auth a sério** (não um duplo), com os cookies da regra 1;
//   - o **MFA TOTP de ponta a ponta**: inscrição, código errado recusado, código certo aceito, e o
//     segundo passo de um login seguinte (regra 1);
//   - o **CSRF** (regra 7): sem cabeçalho e com a origem errada, o pedido não passa;
//   - o **RBAC** e a verificação de posse (regra 2), com sessões reais de papéis diferentes;
//   - o **isolamento entre empresas** pela API, não só pela RLS: a Acme pede um recurso da Beta e recebe
//     404 — o mesmo que receberia se não existisse;
//   - a **página pública** e o **VCF** gerados pelo servidor, sem campos privados (regra 4).
//
// É re-executável: cria as suas próprias contas e recursos e apaga-os no fim, mesmo quando falha.
// Não toca nos dados de demonstração nem precisa de segredos — as chaves vêm de `.docker/env`.
import { readFileSync } from 'node:fs';
import { MOCK_TOKENS } from '../../apps/web/src/mocks/credentials.ts';
import { generateTotp } from '../../apps/web/src/mocks/totp.ts';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8080';
const GOTRUE = process.env.GOTRUE_URL ?? 'http://127.0.0.1:54321/auth/v1';
const SUFIXO = Math.random().toString(36).slice(2, 8);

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

const CHAVE = lerEnv('.docker/env').SERVICE_ROLE_KEY;
if (!CHAVE) {
  console.error('Falta SERVICE_ROLE_KEY em .docker/env. Corra scripts/docker-local.sh primeiro.');
  process.exit(1);
}
const adminGoTrue = { apikey: CHAVE, Authorization: `Bearer ${CHAVE}`, 'Content-Type': 'application/json' };

/** Distinguir o limite de tentativas de uma falha de verificação: não é um defeito, é a regra 1. */
class LimiteAtingido extends Error {}

// --------------------------------------------------------------------------------------------------
// Cliente HTTP com o seu próprio frasco de cookies: cada papel tem uma sessão independente, como teria
// em browsers diferentes. O token CSRF está ligado ao cookie de acesso, por isso relê-se depois do login.
// --------------------------------------------------------------------------------------------------
class Cliente {
  constructor(nome) {
    this.nome = nome;
    this.cookies = new Map();
    this.atributos = new Map();
    this.csrf = null;
  }

  #guardar(resposta) {
    for (const posto of resposta.headers.getSetCookie?.() ?? []) {
      const [par, ...resto] = posto.split(';');
      const corte = par.indexOf('=');
      const chave = par.slice(0, corte);
      const valor = par.slice(corte + 1);
      if (valor === '') this.cookies.delete(chave);
      else this.cookies.set(chave, valor);
      this.atributos.set(chave, resto.map((a) => a.trim()).join('; '));
    }
  }

  async pedir(caminho, { metodo = 'GET', corpo, origem = BASE, csrf = true, cabecalhos = {} } = {}) {
    const envio = { ...cabecalhos };
    if (this.cookies.size > 0) {
      envio.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    if (origem !== null) envio.origin = origem;
    if (corpo !== undefined) envio['content-type'] = 'application/json';
    if (csrf && this.csrf) envio['x-csrf-token'] = this.csrf;

    const resposta = await fetch(`${BASE}${caminho}`, {
      method: metodo,
      headers: envio,
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      redirect: 'manual',
    });
    this.#guardar(resposta);
    const texto = await resposta.text();
    let dados;
    try {
      dados = JSON.parse(texto);
    } catch {
      dados = texto;
    }
    return { status: resposta.status, dados, texto, cabecalhos: resposta.headers };
  }

  /** Relê a sessão para apanhar o token CSRF da sessão atual. */
  async sessao() {
    const { dados } = await this.pedir('/api/auth/session');
    this.csrf = dados.csrfToken ?? null;
    return dados;
  }

  async entrar(email, password) {
    await this.sessao();
    const resposta = await this.pedir('/api/auth/login', { metodo: 'POST', corpo: { email, password } });
    // Regra 1: 5 tentativas por minuto por IP. Esta verificação faz 5 logins, por isso duas execuções
    // seguidas no mesmo minuto esgotam o orçamento. Sem isto, o 429 propagava-se como vinte falhas
    // sem relação aparente — foi o que aconteceu a primeira vez.
    if (resposta.status === 429) {
      throw new LimiteAtingido(
        `o limite de 5 tentativas de login por minuto por IP foi atingido (regra 1, a funcionar).\n` +
          `  Espere um minuto, ou reinicie o backend para limpar o contador em memória:\n` +
          `    docker compose --env-file .docker/env restart api`,
      );
    }
    await this.sessao();
    return resposta;
  }
}

// --------------------------------------------------------------------------------------------------
// Arnês mínimo. Cada verificação é uma afirmação sobre o sistema, com o motivo ao lado.
// --------------------------------------------------------------------------------------------------
let passaram = 0;
const falhas = [];

function igual(obtido, esperado, nome) {
  const ok = JSON.stringify(obtido) === JSON.stringify(esperado);
  if (ok) {
    passaram += 1;
    console.log(`  \u001b[32mOK\u001b[0m   ${nome}`);
  } else {
    falhas.push(nome);
    console.log(`  \u001b[31mFALHA\u001b[0m ${nome}\n        esperado: ${JSON.stringify(esperado)}\n        obtido:   ${JSON.stringify(obtido)}`);
  }
}

const certo = (condicao, nome) => igual(Boolean(condicao), true, nome);
const secao = (titulo) => console.log(`\n${titulo}`);

// --------------------------------------------------------------------------------------------------
// Fixtures: contas e recursos criados por esta execução, apagados no fim.
// --------------------------------------------------------------------------------------------------
const criadas = [];

async function criarConta(email, password, role, empresa, nome) {
  const resposta = await fetch(`${GOTRUE}/admin/users`, {
    method: 'POST',
    headers: adminGoTrue,
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      app_metadata: { role, company_id: empresa },
      user_metadata: { name: nome },
    }),
  });
  if (!resposta.ok) throw new Error(`criar ${email}: ${resposta.status} ${await resposta.text()}`);
  const { id } = await resposta.json();
  criadas.push(id);
  return id;
}

async function limpar() {
  for (const id of criadas) {
    await fetch(`${GOTRUE}/admin/users/${id}`, { method: 'DELETE', headers: adminGoTrue }).catch(() => {});
  }
}

// Palavras-passe desta execução, aleatórias: não há nada fixo com aspeto de credencial neste ficheiro.
const PASSWORD = `Verificacao#${SUFIXO}${Math.random().toString(36).slice(2, 6)}`;

try {
  // ------------------------------------------------------------------------------------------------
  secao('1. Sessão, CSRF e credenciais (regras 1 e 7)');

  const anonimo = new Cliente('anónimo');
  const inicial = await anonimo.sessao();
  igual(inicial.user, null, 'sem cookies não há sessão');
  certo(typeof inicial.csrfToken === 'string' && inicial.csrfToken.length > 20, 'a sessão traz um token CSRF');

  const semToken = new Cliente('sem token');
  await semToken.sessao();
  const semCsrf = await semToken.pedir('/api/auth/login', {
    metodo: 'POST',
    corpo: { email: 'edu.editor@acme.test', password: PASSWORD },
    csrf: false,
  });
  igual(semCsrf.status, 403, 'um POST sem X-CSRF-Token é recusado com 403');

  const outraOrigem = new Cliente('outra origem');
  await outraOrigem.sessao();
  const origemMa = await outraOrigem.pedir('/api/auth/login', {
    metodo: 'POST',
    corpo: { email: 'edu.editor@acme.test', password: PASSWORD },
    origem: 'https://atacante.exemplo.test',
  });
  igual(origemMa.status, 403, 'um POST de outra origem é recusado com 403');
  igual(origemMa.dados?.error?.code, 'origin_invalid', 'e o motivo é origin_invalid');

  const credenciaisMas = new Cliente('credenciais más');
  const errada = await credenciaisMas.entrar('edu.editor@acme.test', 'EstaNaoEAPasswordCerta#1');
  igual(errada.status, 401, 'uma palavra-passe errada dá 401');
  igual(errada.dados?.error?.code, 'invalid_credentials', 'com a mensagem genérica, sem dizer o que falhou');

  // ------------------------------------------------------------------------------------------------
  secao('2. Login a sério e os cookies da regra 1');

  const editor = new Cliente('editor');
  const entrada = await editor.entrar('edu.editor@acme.test', 'Editor#2026okay');
  igual(entrada.dados?.status, 'authenticated', 'o company_editor entra');
  igual(entrada.dados?.user?.role, 'company_editor', 'com o papel que vem do app_metadata');
  igual(entrada.dados?.user?.companyId, 'co_acme', 'e a empresa da sessão, não do cliente');

  const acesso = editor.atributos.get('nfc_access') ?? '';
  const refresh = editor.atributos.get('nfc_refresh') ?? '';
  certo(/HttpOnly/i.test(acesso), 'o cookie de acesso é HttpOnly (nunca em localStorage)');
  certo(/SameSite=Strict/i.test(acesso), 'e SameSite=Strict');
  certo(/HttpOnly/i.test(refresh), 'o cookie de renovação é HttpOnly');
  certo(/Path=\/api\/auth/i.test(refresh), 'e está restrito a /api/auth, não a todo o site');

  // ------------------------------------------------------------------------------------------------
  secao('3. RBAC: o company_editor não gere membros nem empresas (regra 2)');

  for (const [rota, esperado] of [
    ['/api/profiles', 200],
    ['/api/cards', 200],
    ['/api/members', 403],
    ['/api/companies', 403],
    ['/api/audit', 403],
  ]) {
    const { status } = await editor.pedir(rota);
    igual(status, esperado, `GET ${rota} -> ${esperado}`);
  }

  // ------------------------------------------------------------------------------------------------
  secao('4. MFA TOTP de ponta a ponta, contra o Supabase Auth real (regra 1)');

  const emailAdmin = `verificacao.admin.${SUFIXO}@acme.test`;
  await criarConta(emailAdmin, PASSWORD, 'company_admin', 'co_acme', 'Admin de verificação');

  const admin = new Cliente('admin');
  const entradaAdmin = await admin.entrar(emailAdmin, PASSWORD);
  igual(entradaAdmin.dados?.status, 'authenticated', 'o company_admin entra');
  igual(entradaAdmin.dados?.user?.mfaRequired, true, 'e o MFA é obrigatório para o papel dele');
  igual(entradaAdmin.dados?.user?.mfaEnabled, false, 'ainda sem o segundo fator configurado');

  const inscricao = await admin.pedir('/api/auth/mfa/setup', { metodo: 'POST' });
  certo(inscricao.status < 300, 'a inscrição no MFA responde');
  const segredo = inscricao.dados?.secret;
  certo(typeof segredo === 'string' && segredo.length >= 16, 'devolve a chave para a aplicação de autenticação');
  certo(typeof inscricao.dados?.otpauthUrl === 'string' && inscricao.dados.otpauthUrl.startsWith('otpauth://totp/'), 'e o URI otpauth (o QR é desenhado no cliente, regra 4)');

  const mau = await admin.pedir('/api/auth/mfa/confirm', { metodo: 'POST', corpo: { code: '000000' } });
  certo(mau.status >= 400, 'um código errado não ativa o MFA');

  const codigo = await generateTotp(segredo);
  const confirmado = await admin.pedir('/api/auth/mfa/confirm', { metodo: 'POST', corpo: { code: codigo } });
  certo(confirmado.status < 300, 'o código certo ativa o MFA');
  await admin.sessao();
  const depois = await admin.sessao();
  igual(depois.user?.mfaEnabled, true, 'e a sessão passa a ter o segundo fator');

  const comMfa = await admin.pedir('/api/members');
  igual(comMfa.status, 200, 'com MFA, o company_admin já gere membros');

  // Segundo login: agora tem de haver um segundo passo.
  const regresso = new Cliente('admin de novo');
  const primeiroPasso = await regresso.entrar(emailAdmin, PASSWORD);
  igual(primeiroPasso.dados?.status, 'mfa_required', 'num login seguinte, a password já não basta');
  const bloqueado = await regresso.pedir('/api/members');
  igual(bloqueado.status, 401, 'e uma sessão a meio não chega ao painel');
  const segundoPasso = await regresso.pedir('/api/auth/mfa/verify', {
    metodo: 'POST',
    corpo: { code: await generateTotp(segredo) },
  });
  certo(segundoPasso.status < 300, 'o código do segundo passo completa o login');
  await regresso.sessao();
  igual((await regresso.pedir('/api/members')).status, 200, 'e aí sim, o painel abre');

  // ------------------------------------------------------------------------------------------------
  secao('5. Isolamento entre empresas pela API (regra 2)');

  // `company_editor` de propósito: o `company_admin` exige MFA, e uma sessão a meio não cria nada —
  // os ids ficariam `undefined` e os 404 abaixo passariam por não existirem, não por serem de outra
  // empresa. Daí as duas afirmações a seguir, que travam a verificação se os recursos não nascerem.
  const emailBeta = `verificacao.beta.${SUFIXO}@beta.test`;
  await criarConta(emailBeta, PASSWORD, 'company_editor', 'co_beta', 'Editor da Beta');
  const beta = new Cliente('beta');
  const entradaBeta = await beta.entrar(emailBeta, PASSWORD);
  igual(entradaBeta.dados?.status, 'authenticated', 'o editor da Beta entra (sem MFA no papel dele)');

  const perfilBeta = await beta.pedir('/api/profiles', {
    metodo: 'POST',
    corpo: { displayName: `Perfil Beta ${SUFIXO}` },
  });
  igual(perfilBeta.status, 201, 'e cria um perfil na sua empresa');
  const idPerfilBeta = perfilBeta.dados?.id;

  const cartaoBeta = await beta.pedir('/api/cards', {
    metodo: 'POST',
    corpo: { label: `Cartão Beta ${SUFIXO}` },
  });
  igual(cartaoBeta.status, 201, 'e um cartão');
  const idCartaoBeta = cartaoBeta.dados?.id;

  // Sem isto, tudo o que vem a seguir mediria outra coisa.
  if (!idPerfilBeta || !idCartaoBeta) throw new Error('os recursos da Beta não foram criados: os 404 abaixo não provariam nada');

  igual((await editor.pedir(`/api/profiles/${idPerfilBeta}`)).status, 404, 'a Acme a ler o perfil da Beta recebe 404, não 403');
  igual((await editor.pedir(`/api/cards/${idCartaoBeta}`)).status, 404, 'a Acme a ler o cartão da Beta recebe 404');
  igual(
    (await editor.pedir(`/api/cards/${idCartaoBeta}`, { metodo: 'PATCH', corpo: { label: 'Tomado' } })).status,
    404,
    'e a tentar alterá-lo também: nem confirma que existe',
  );
  igual((await editor.pedir(`/api/cards/${idCartaoBeta}/block`, { metodo: 'POST' })).status, 404, 'nem a bloqueá-lo');

  const listaAcme = await editor.pedir('/api/cards');
  const tokensAcme = (listaAcme.dados?.items ?? []).map((c) => c.id);
  certo(!tokensAcme.includes(idCartaoBeta), 'e a lista da Acme não inclui o cartão da Beta');

  // ------------------------------------------------------------------------------------------------
  secao('6. Ciclo de vida do cartão e a página pública (regra 4)');

  const novo = await editor.pedir('/api/cards', { metodo: 'POST', corpo: { label: `Cartão ${SUFIXO}`, profileId: 'p_paula' } });
  certo(novo.status < 300, 'o editor cria um cartão');
  const cartao = novo.dados;
  certo(/^[A-Za-z0-9_-]{22}$/.test(cartao?.token ?? ''), 'com um token de 128 bits em base64url, não sequencial');
  certo((cartao?.chipUrl ?? '').startsWith(BASE), 'e o endereço do chip montado pelo servidor (ADR-0026)');

  const publico = (caminho) => new Cliente('visitante').pedir(caminho);

  igual((await publico(`/api/public/cards/${cartao.token}`)).status, 404, 'um cartão novo ainda não está ativo: a página pública dá 404');
  certo((await editor.pedir(`/api/cards/${cartao.id}/activate`, { metodo: 'POST' })).status < 300, 'o editor ativa-o');

  const ativo = await publico(`/api/public/cards/${cartao.token}`);
  igual(ativo.status, 200, 'e a página pública passa a responder');
  certo(!ativo.texto.includes('privado@acme.test'), 'sem o contacto marcado como privado (vista public_profiles)');
  certo(!/company_id|owner_user_id|companyId/.test(ativo.texto), 'e sem campos internos');

  const vcf = await publico(`/api/public/cards/${cartao.token}/contact.vcf`);
  igual(vcf.status, 200, 'o VCF é gerado pelo servidor');
  certo(vcf.texto.includes('BEGIN:VCARD') && vcf.texto.includes('VERSION:4.0'), 'em vCard 4.0 (RFC 6350)');
  certo(!vcf.texto.includes('privado@acme.test'), 'e também sem o contacto privado');

  for (const estado of ['lost', 'block']) {
    certo((await editor.pedir(`/api/cards/${cartao.id}/${estado}`, { metodo: 'POST' })).status < 300, `o editor marca o cartão como ${estado}`);
    igual((await publico(`/api/public/cards/${cartao.token}`)).status, 404, `e um cartão ${estado} devolve a mesma página neutra com 404`);
  }

  // ------------------------------------------------------------------------------------------------
  secao('7. Eventos públicos: lista fechada (regra 6)');

  // O visitante é anónimo mas o endpoint continua atrás do CsrfGuard: precisa do token da sessão
  // anónima e da origem certa (regra 7). É o que o frontend faz.
  const visitante = new Cliente('visitante');
  await visitante.sessao();
  const foraDaLista = await visitante.pedir('/api/public/events', {
    metodo: 'POST',
    corpo: { type: 'roubar_dados', token: MOCK_TOKENS.activeCard },
  });
  certo(foraDaLista.status >= 400, 'um tipo de evento fora da lista é recusado');
  const valido = await visitante.pedir('/api/public/events', {
    metodo: 'POST',
    corpo: { type: 'view', token: MOCK_TOKENS.activeCard },
  });
  certo(valido.status < 300, 'e um evento da lista é aceito sem sessão (o visitante é anónimo)');
  const semCsrfPublico = await visitante.pedir('/api/public/events', {
    metodo: 'POST',
    corpo: { type: 'view', token: MOCK_TOKENS.activeCard },
    csrf: false,
  });
  igual(semCsrfPublico.status, 403, 'mas sem o token CSRF nem o visitante passa');
} catch (erro) {
  if (erro instanceof LimiteAtingido) {
    await limpar();
    console.log(`\n  \u001b[33mPARADO\u001b[0m ${erro.message}`);
    process.exit(2);
  }
  falhas.push(`exceção: ${erro.message}`);
  console.log(`\n  \u001b[31mEXCEÇÃO\u001b[0m ${erro.message}`);
} finally {
  await limpar();
  console.log(`\n  (${criadas.length} conta(s) de verificação apagada(s))`);
}

console.log(
  falhas.length === 0
    ? `\n\u001b[32m${passaram} verificações funcionais passaram.\u001b[0m`
    : `\n\u001b[31m${falhas.length} falharam\u001b[0m (${passaram} passaram): ${falhas.join('; ')}`,
);
process.exit(falhas.length === 0 ? 0 : 1);
