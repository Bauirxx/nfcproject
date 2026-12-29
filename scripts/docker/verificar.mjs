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
//   - a **página pública** e o **VCF** gerados pelo servidor, sem campos privados (regra 4);
//   - os **uploads de imagens** e o **envio por email** com os substitutos locais do ADR-0030: a foto
//     percorre pedido, bytes, re-codificação e publicação, e o email fica em `.docker/emails`.
//
// **Não depende de dados semeados** (ADR-0031): a plataforma começa vazia, como em produção. A
// verificação cria a sua própria conta de plataforma, cria duas empresas **pela API**, põe uma palavra-passe
// nos administradores que o backend convidou, e só então começa a verificar. Tudo o que cria é apagado no
// fim (as contas aqui; as empresas pelo `docker-verificar.sh`, porque a API não tem DELETE de empresas —
// de propósito: o histórico não se reescreve).
//
// Não precisa de segredos: as chaves vêm de `.docker/env`, e as palavras-passe são geradas por execução.
import { readdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { generateTotp } from '../../apps/web/src/mocks/totp.ts';
import { espelhar } from './espelho.mjs';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8080';
const GOTRUE = process.env.GOTRUE_URL ?? 'http://127.0.0.1:54321/auth/v1';
// `randomBytes` e não `Math.random()`: o sufixo entra na palavra-passe das contas que esta verificação
// cria no GoTrue, e um gerador previsível numa credencial é um defeito mesmo num ambiente local.
const SUFIXO = randomBytes(4).toString('hex');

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

/**
 * PNG opaco de `lado`x`lado`, montado à mão (cabeçalho, IHDR, IDAT comprimido e IEND, cada um com o seu
 * CRC). É a forma de ter uma imagem que a libvips aceita sem trazer o `sharp` para dentro deste script.
 */
function pngSolido(lado = 4) {
  const trecho = (tipo, dados) => {
    const corpo = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
    const tamanho = Buffer.alloc(4);
    tamanho.writeUInt32BE(dados.length);
    const soma = Buffer.alloc(4);
    soma.writeUInt32BE(crc32(corpo));
    return Buffer.concat([tamanho, corpo, soma]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lado, 0);
  ihdr.writeUInt32BE(lado, 4);
  ihdr[8] = 8; // 8 bits por canal
  ihdr[9] = 2; // RGB sem paleta
  const linhas = [];
  for (let y = 0; y < lado; y += 1) {
    const linha = Buffer.alloc(1 + lado * 3); // o primeiro byte é o filtro da linha (0 = nenhum)
    for (let x = 0; x < lado; x += 1) {
      linha[1 + x * 3] = 0x33;
      linha[2 + x * 3] = 0x66;
      linha[3 + x * 3] = 0xcc;
    }
    linhas.push(linha);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    trecho('IHDR', ihdr),
    trecho('IDAT', deflateSync(Buffer.concat(linhas))),
    trecho('IEND', Buffer.alloc(0)),
  ]);
}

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

  /** PUT de bytes (os uploads não são JSON): mesmos cookies, mesmo token CSRF, mesma origem. */
  async enviarBytes(caminho, bytes, tipo) {
    const envio = { 'content-type': tipo, origin: BASE };
    if (this.cookies.size > 0) envio.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (this.csrf) envio['x-csrf-token'] = this.csrf;
    const resposta = await fetch(`${BASE}${caminho}`, { method: 'PUT', headers: envio, body: bytes });
    this.#guardar(resposta);
    return { status: resposta.status, texto: await resposta.text() };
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
  // Sem linha em `app.users` não há sessão (ADR-0027 fase B): o papel da sessão sai do espelho, não do
  // `app_metadata`. Quem é convidado pela aplicação já fica espelhado; estas contas não passam pelo convite.
  espelhar({ id, email, nome, papel: role, empresa: empresa });
  return id;
}

/** Procura uma conta pelo email (as que o backend criou ao convidar o administrador de uma empresa). */
async function contaPorEmail(email) {
  const resposta = await fetch(`${GOTRUE}/admin/users?filter=${encodeURIComponent(email)}`, { headers: adminGoTrue });
  if (!resposta.ok) throw new Error(`procurar ${email}: ${resposta.status}`);
  const { users = [] } = await resposta.json();
  return users.find((u) => u.email?.toLowerCase() === email.toLowerCase()) ?? null;
}

/**
 * Põe uma palavra-passe numa conta convidada pelo backend — é o que a aceitação do convite faz
 * (`POST /api/auth/invite/accept`), sem precisar de ir buscar o token ao log do GoTrue.
 */
async function definirPassword(email, password) {
  const conta = await contaPorEmail(email);
  if (!conta) throw new Error(`o convite não criou a conta ${email}`);
  const resposta = await fetch(`${GOTRUE}/admin/users/${conta.id}`, {
    method: 'PUT',
    headers: adminGoTrue,
    body: JSON.stringify({ password, email_confirm: true }),
  });
  if (!resposta.ok) throw new Error(`definir a password de ${email}: ${resposta.status}`);
  criadas.push(conta.id);
  return conta.id;
}

async function limpar() {
  for (const id of criadas) {
    await fetch(`${GOTRUE}/admin/users/${id}`, { method: 'DELETE', headers: adminGoTrue }).catch(() => {});
  }
}

/** Marca uma empresa como criada pela verificação, para o `docker-verificar.sh` a apagar no fim. */
const PREFIXO_EMPRESA = 'Verificacao';
const marca = { primaryColor: '#1e40af', accentColor: '#0ea5e9' };

// Palavras-passe desta execução, aleatórias: não há nada fixo com aspeto de credencial neste ficheiro.
const PASSWORD = `Verificacao#${SUFIXO}${randomBytes(3).toString('hex')}`;

// Emails desta execução. Nada fixo: dois sufixos iguais nunca se cruzam.
const EMAIL_PLATAFORMA = `verificacao.plataforma.${SUFIXO}@exemplo.test`;
const EMAIL_EDITOR = `verificacao.editor.${SUFIXO}@exemplo.test`;
const EMAIL_ADMIN_A = `verificacao.admin.a.${SUFIXO}@exemplo.test`;
const EMAIL_ADMIN_B = `verificacao.admin.b.${SUFIXO}@exemplo.test`;

try {
  // ------------------------------------------------------------------------------------------------
  secao('0. Preparar: a plataforma começa vazia, como em produção (ADR-0031)');

  // A primeira conta é um `platform_admin`, criado pela rota de administração do Auth — é o que o
  // `docker-local.sh` faz, porque não há registo público (regra 1). Daí em diante é tudo pela API.
  await criarConta(EMAIL_PLATAFORMA, PASSWORD, 'platform_admin', null, 'Plataforma de verificação');
  const plataforma = new Cliente('plataforma');
  const entradaPlataforma = await plataforma.entrar(EMAIL_PLATAFORMA, PASSWORD);
  igual(entradaPlataforma.dados?.status, 'authenticated', 'o platform_admin entra');
  igual(entradaPlataforma.dados?.user?.mfaRequired, true, 'e o MFA é obrigatório no papel dele (regra 1)');

  const semSegundoFator = await plataforma.pedir('/api/companies', {
    metodo: 'POST',
    corpo: { name: `${PREFIXO_EMPRESA} X ${SUFIXO}`, contactEmail: EMAIL_PLATAFORMA, adminEmail: EMAIL_ADMIN_A, brand: marca },
  });
  certo(semSegundoFator.status === 401 || semSegundoFator.status === 403, 'e sem o segundo fator não cria empresas');

  const inscricaoPlataforma = await plataforma.pedir('/api/auth/mfa/setup', { metodo: 'POST' });
  const segredoPlataforma = inscricaoPlataforma.dados?.secret;
  certo(typeof segredoPlataforma === 'string', 'a inscrição no MFA devolve a chave');
  const confirmaPlataforma = await plataforma.pedir('/api/auth/mfa/confirm', {
    metodo: 'POST',
    corpo: { code: await generateTotp(segredoPlataforma) },
  });
  certo(confirmaPlataforma.status < 300, 'e o código certo ativa-o');
  await plataforma.sessao();

  const criarEmpresa = (letra, emailAdmin) =>
    plataforma.pedir('/api/companies', {
      metodo: 'POST',
      corpo: {
        name: `${PREFIXO_EMPRESA} ${letra} ${SUFIXO}`,
        contactEmail: `geral.${letra.toLowerCase()}.${SUFIXO}@exemplo.test`,
        adminEmail: emailAdmin,
        brand: marca,
      },
    });

  const respostaA = await criarEmpresa('A', EMAIL_ADMIN_A);
  igual(respostaA.status, 201, 'com MFA, o platform_admin cria a primeira empresa');
  const empresaA = respostaA.dados?.id;
  certo(typeof empresaA === 'string' && empresaA.length > 0, 'e o id da empresa é gerado pelo servidor');

  const respostaB = await criarEmpresa('B', EMAIL_ADMIN_B);
  igual(respostaB.status, 201, 'e uma segunda, para se poder provar o isolamento');
  const empresaB = respostaB.dados?.id;

  if (!empresaA || !empresaB) throw new Error('as empresas não foram criadas: nada do que vem a seguir provaria algo');

  // Criar a empresa convida o administrador dela (regra 1, `members.invite`). A conta existe já no Auth,
  // com o papel e a empresa no `app_metadata`; aceitar o convite é escolher a palavra-passe.
  await definirPassword(EMAIL_ADMIN_B, PASSWORD);
  const contaAdminA = await contaPorEmail(EMAIL_ADMIN_A);
  certo(contaAdminA !== null, 'criar a empresa convidou o administrador dela (sem registo público)');
  igual(contaAdminA?.app_metadata?.role, 'company_admin', 'com o papel company_admin escrito pelo servidor');
  igual(contaAdminA?.app_metadata?.company_id, empresaA, 'e a empresa certa');
  if (contaAdminA) criadas.push(contaAdminA.id);

  // O editor da empresa A: é o papel que não gere membros, usado nas secções 2, 3, 6, 7 e 8.
  await criarConta(EMAIL_EDITOR, PASSWORD, 'company_editor', empresaA, 'Editor de verificação');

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
    corpo: { email: EMAIL_EDITOR, password: PASSWORD },
    csrf: false,
  });
  igual(semCsrf.status, 403, 'um POST sem X-CSRF-Token é recusado com 403');

  const outraOrigem = new Cliente('outra origem');
  await outraOrigem.sessao();
  const origemMa = await outraOrigem.pedir('/api/auth/login', {
    metodo: 'POST',
    corpo: { email: EMAIL_EDITOR, password: PASSWORD },
    origem: 'https://atacante.exemplo.test',
  });
  igual(origemMa.status, 403, 'um POST de outra origem é recusado com 403');
  igual(origemMa.dados?.error?.code, 'origin_invalid', 'e o motivo é origin_invalid');

  const credenciaisMas = new Cliente('credenciais más');
  const errada = await credenciaisMas.entrar(EMAIL_EDITOR, 'EstaNaoEAPasswordCerta#1');
  igual(errada.status, 401, 'uma palavra-passe errada dá 401');
  igual(errada.dados?.error?.code, 'invalid_credentials', 'com a mensagem genérica, sem dizer o que falhou');

  // ------------------------------------------------------------------------------------------------
  secao('2. Login a sério e os cookies da regra 1');

  const editor = new Cliente('editor');
  const entrada = await editor.entrar(EMAIL_EDITOR, PASSWORD);
  igual(entrada.dados?.status, 'authenticated', 'o company_editor entra');
  igual(entrada.dados?.user?.role, 'company_editor', 'com o papel que vem do app_metadata');
  igual(entrada.dados?.user?.companyId, empresaA, 'e a empresa da sessão, não do cliente');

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
    // Diagnóstico de infraestrutura: só o operador da plataforma (ADR-0032).
    ['/api/diagnostics/forwarding', 403],
  ]) {
    const { status } = await editor.pedir(rota);
    igual(status, esperado, `GET ${rota} -> ${esperado}`);
  }

  // E ao operador responde, com a cadeia que a aplicação vê. É esta a ferramenta que fixa o
  // TRUST_PROXY_HOPS por medição em cada ambiente, em vez de o deixar inferido (ADR-0032, T-BE-22).
  const cadeia = await plataforma.pedir('/api/diagnostics/forwarding');
  igual(cadeia.status, 200, 'GET /api/diagnostics/forwarding -> 200 para o platform_admin');
  certo(
    typeof cadeia.dados?.configuredHops === 'number' && typeof cadeia.dados?.recommendedHops === 'number',
    'e devolve os saltos configurados e os recomendados',
  );
  certo(Array.isArray(cadeia.dados?.forwardedFor), 'e o X-Forwarded-For como foi recebido');

  // O nginx do stack local põe um proxy à frente da aplicação, por isso a cadeia tem de ter uma entrada
  // e o IP resolvido tem de vir do cabeçalho — se viesse da ligação, o número de saltos estaria errado
  // também aqui e os limites por IP não valeriam nada no ambiente local.
  const forjado = await plataforma.pedir('/api/diagnostics/forwarding', {
    cabecalhos: { 'X-Forwarded-For': '1.2.3.4' },
  });
  igual(forjado.status, 200, 'com uma cadeia forjada, continua a responder');
  certo(
    forjado.dados?.forwardedFor?.includes('1.2.3.4'),
    'e mostra a entrada forjada no cabeçalho, sem a filtrar',
  );
  certo(
    forjado.dados?.resolvedIp !== '1.2.3.4',
    'mas não a toma como IP do cliente: o número de saltos não está acima do real',
  );

  // ------------------------------------------------------------------------------------------------
  secao('4. MFA TOTP de ponta a ponta, contra o Supabase Auth real (regra 1)');

  // É o administrador da empresa B, o que o backend convidou ao criar a empresa. Serve duas coisas de
  // uma vez: o fluxo do MFA e a criação dos recursos da outra empresa para a secção 5.
  const admin = new Cliente('admin');
  const entradaAdmin = await admin.entrar(EMAIL_ADMIN_B, PASSWORD);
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
  const primeiroPasso = await regresso.entrar(EMAIL_ADMIN_B, PASSWORD);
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

  // Os recursos da empresa B são criados pelo administrador dela, com a sessão completa da secção 4 —
  // e não por uma conta à parte, para não gastar uma das 5 tentativas de login por minuto (regra 1).
  const perfilB = await regresso.pedir('/api/profiles', {
    metodo: 'POST',
    corpo: { displayName: `Perfil B ${SUFIXO}` },
  });
  igual(perfilB.status, 201, 'o administrador da empresa B cria um perfil na sua empresa');
  const idPerfilB = perfilB.dados?.id;

  const cartaoB = await regresso.pedir('/api/cards', { metodo: 'POST', corpo: { label: `Cartão B ${SUFIXO}` } });
  igual(cartaoB.status, 201, 'e um cartão');
  const idCartaoB = cartaoB.dados?.id;

  // Sem isto, tudo o que vem a seguir mediria outra coisa: um 404 de um id que não existe não prova
  // isolamento nenhum. Foi um defeito real desta verificação, quando a conta ficava a meio do MFA.
  if (!idPerfilB || !idCartaoB) throw new Error('os recursos da empresa B não foram criados: os 404 abaixo não provariam nada');

  igual((await editor.pedir(`/api/profiles/${idPerfilB}`)).status, 404, 'a empresa A a ler o perfil da B recebe 404, não 403');
  igual((await editor.pedir(`/api/cards/${idCartaoB}`)).status, 404, 'a empresa A a ler o cartão da B recebe 404');
  igual(
    (await editor.pedir(`/api/cards/${idCartaoB}`, { metodo: 'PATCH', corpo: { label: 'Tomado' } })).status,
    404,
    'e a tentar alterá-lo também: nem confirma que existe',
  );
  igual((await editor.pedir(`/api/cards/${idCartaoB}/block`, { metodo: 'POST' })).status, 404, 'nem a bloqueá-lo');

  const listaA = await editor.pedir('/api/cards');
  const idsA = (listaA.dados?.items ?? []).map((c) => c.id);
  certo(!idsA.includes(idCartaoB), 'e a lista da empresa A não inclui o cartão da B');

  // ------------------------------------------------------------------------------------------------
  secao('6. Ciclo de vida do cartão e a página pública (regra 4)');

  // O perfil da empresa A, criado agora: um contacto público e um privado, para se ver o que sai e o
  // que não sai na página pública (regra 4). O endereço privado é único desta execução.
  const EMAIL_PRIVADO = `privado.${SUFIXO}@exemplo.test`;
  const perfilA = await editor.pedir('/api/profiles', { metodo: 'POST', corpo: { displayName: `Perfil A ${SUFIXO}` } });
  igual(perfilA.status, 201, 'o editor cria um perfil na sua empresa');
  const idPerfilA = perfilA.dados?.id;
  if (!idPerfilA) throw new Error('o perfil da empresa A não foi criado');

  const comContactos = await editor.pedir(`/api/profiles/${idPerfilA}`, {
    metodo: 'PATCH',
    corpo: {
      title: 'Gestora de Conta',
      contacts: [
        { id: 'ct_pub', type: 'email', value: `publico.${SUFIXO}@exemplo.test`, isPublic: true },
        { id: 'ct_priv', type: 'email', value: EMAIL_PRIVADO, isPublic: false },
      ],
    },
  });
  igual(comContactos.status, 200, 'com um contacto público e outro privado');

  const novo = await editor.pedir('/api/cards', { metodo: 'POST', corpo: { label: `Cartão ${SUFIXO}`, profileId: idPerfilA } });
  certo(novo.status < 300, 'o editor cria um cartão');
  const cartao = novo.dados;
  certo(/^[A-Za-z0-9_-]{22}$/.test(cartao?.token ?? ''), 'com um token de 128 bits em base64url, não sequencial');
  certo((cartao?.chipUrl ?? '').startsWith(BASE), 'e o endereço do chip montado pelo servidor (ADR-0026)');

  const publico = (caminho) => new Cliente('visitante').pedir(caminho);

  igual((await publico(`/api/public/cards/${cartao.token}`)).status, 404, 'um cartão novo ainda não está ativo: a página pública dá 404');
  certo((await editor.pedir(`/api/cards/${cartao.id}/activate`, { metodo: 'POST' })).status < 300, 'o editor ativa-o');

  const ativo = await publico(`/api/public/cards/${cartao.token}`);
  igual(ativo.status, 200, 'e a página pública passa a responder');
  certo(!ativo.texto.includes(EMAIL_PRIVADO), 'sem o contacto marcado como privado (vista public_profiles)');
  certo(!/company_id|owner_user_id|companyId/.test(ativo.texto), 'e sem campos internos');

  const vcf = await publico(`/api/public/cards/${cartao.token}/contact.vcf`);
  igual(vcf.status, 200, 'o VCF é gerado pelo servidor');
  certo(vcf.texto.includes('BEGIN:VCARD') && vcf.texto.includes('VERSION:4.0'), 'em vCard 4.0 (RFC 6350)');
  certo(!vcf.texto.includes(EMAIL_PRIVADO), 'e também sem o contacto privado');

  for (const estado of ['lost', 'block']) {
    certo((await editor.pedir(`/api/cards/${cartao.id}/${estado}`, { metodo: 'POST' })).status < 300, `o editor marca o cartão como ${estado}`);
    igual((await publico(`/api/public/cards/${cartao.token}`)).status, 404, `e um cartão ${estado} devolve a mesma página neutra com 404`);
  }

  // ------------------------------------------------------------------------------------------------
  secao('7. Eventos públicos: lista fechada (regra 6)');

  // O visitante é anónimo mas o endpoint continua atrás do CsrfGuard: precisa do token da sessão
  // anónima e da origem certa (regra 7). É o que o frontend faz.
  // O cartão da secção 6 terminou bloqueado, por isso os eventos usam um cartão ativo criado agora.
  const paraEventos = await editor.pedir('/api/cards', {
    metodo: 'POST',
    corpo: { label: `Cartão de eventos ${SUFIXO}`, profileId: idPerfilA },
  });
  await editor.pedir(`/api/cards/${paraEventos.dados?.id}/activate`, { metodo: 'POST' });
  const tokenAtivo = paraEventos.dados?.token;
  if (!tokenAtivo) throw new Error('não foi possível criar o cartão para os eventos');

  const visitante = new Cliente('visitante');
  await visitante.sessao();
  const foraDaLista = await visitante.pedir('/api/public/events', {
    metodo: 'POST',
    corpo: { type: 'roubar_dados', token: tokenAtivo },
  });
  certo(foraDaLista.status >= 400, 'um tipo de evento fora da lista é recusado');
  const valido = await visitante.pedir('/api/public/events', {
    metodo: 'POST',
    corpo: { type: 'view', token: tokenAtivo },
  });
  certo(valido.status < 300, 'e um evento da lista é aceito sem sessão (o visitante é anónimo)');
  const semCsrfPublico = await visitante.pedir('/api/public/events', {
    metodo: 'POST',
    corpo: { type: 'view', token: tokenAtivo },
    csrf: false,
  });
  igual(semCsrfPublico.status, 403, 'mas sem o token CSRF nem o visitante passa');

  // ------------------------------------------------------------------------------------------------
  secao('8. Uploads e email com os substitutos locais (regras 5 e 8; ADR-0030)');

  // Um PNG tem de ser **verdadeiro**: os magic bytes têm de bater com o `contentType` declarado (regra 8)
  // e o `sharp` tem de o conseguir descodificar. O «PNG de 1x1 em base64» que anda pela Internet não
  // serve: a libvips recusa-o com «libpng read error», e a verificação falhava no processamento sem que
  // nada estivesse mal no servidor. Daí construir-se aqui um, com os trechos e os CRC certos.
  const PNG = pngSolido(4);

  const pedido = await editor.pedir('/api/uploads/sign', {
    metodo: 'POST',
    corpo: { purpose: 'profile_photo', contentType: 'image/png', size: PNG.length },
  });
  igual(pedido.status, 201, 'o editor pede um upload de foto de perfil');
  certo((pedido.dados?.uploadUrl ?? '').startsWith('/api/uploads/'), 'e o endereço de envio é na mesma origem, por baixo de /api');

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const pedidoSvg = await editor.pedir('/api/uploads/sign', {
    metodo: 'POST',
    corpo: { purpose: 'profile_photo', contentType: 'image/png', size: svg.length },
  });
  const recusa = await editor.enviarBytes(pedidoSvg.dados.uploadUrl, svg, 'image/png');
  igual(recusa.status, 415, 'um SVG disfarçado de PNG é recusado pelos magic bytes, não pelo nome');

  const envio = await editor.enviarBytes(pedido.dados.uploadUrl, PNG, 'image/png');
  igual(envio.status, 204, 'os bytes do PNG são aceitos');
  igual((await editor.enviarBytes(pedido.dados.uploadUrl, PNG, 'image/png')).status, 404, 'e o mesmo pedido não aceita um segundo envio');

  const comFoto = await editor.pedir(`/api/profiles/${idPerfilA}`, { metodo: 'PATCH', corpo: { photoFileId: pedido.dados.fileId } });
  igual(comFoto.status, 200, 'o perfil consome o upload');
  const endereco = comFoto.dados?.photoUrl ?? '';
  const enderecoValido = /^\/api\/public\/images\/profile_photo\/[0-9a-f-]{36}\.webp$/.test(endereco);
  certo(enderecoValido, 'e fica com um caminho na mesma origem, com um nome gerado pelo sistema');
  // Sem isto, um `endereco` vazio fazia o pedido seguinte ir buscar o index.html do frontend, e a
  // verificação «a imagem serve-se» passava a dizer que 200 em text/html era uma imagem.
  if (!enderecoValido) throw new Error(`o perfil não ficou com uma foto publicada (photoUrl: ${JSON.stringify(endereco)})`);

  // Os **bytes**, não só o estado: a primeira versão desta rota devolvia um `Buffer` de um controlador,
  // o Nest serializava-o como JSON e a resposta era 200 com `{"type":"Buffer","data":[...]}` lá dentro.
  // Uma verificação que só olhasse para o 200 e para o content-type teria dito que estava tudo bem.
  const imagem = await fetch(`${BASE}${endereco}`);
  const bytesImagem = Buffer.from(await imagem.arrayBuffer());
  igual(imagem.status, 200, 'a imagem serve-se sem sessão (a página pública é anónima)');
  certo((imagem.headers.get('content-type') ?? '').startsWith('image/webp'), 'anunciada como WebP');
  certo(
    bytesImagem.subarray(0, 4).toString('ascii') === 'RIFF' && bytesImagem.subarray(8, 12).toString('ascii') === 'WEBP',
    'e os bytes são mesmo um WebP: foi re-codificada, não é o PNG que foi enviado',
  );
  certo((imagem.headers.get('cache-control') ?? '').includes('immutable'), 'com cache imutável (o nome muda a cada imagem)');
  certo((imagem.headers.get('x-content-type-options') ?? '').includes('nosniff'), 'e sem sniffing do tipo');

  igual((await publico('/api/public/images/profile_photo/qualquer.webp')).status, 404, 'um nome que não é um UUID dá 404');
  igual((await publico('/api/public/images/perfil/' + endereco.split('/').pop())).status, 404, 'um fim fora da lista fechada dá 404');
  certo(
    (await publico('/api/public/images/profile_photo/..%2f..%2f..%2fetc%2fpasswd')).status >= 400,
    'e uma tentativa de sair da pasta não serve nada',
  );

  // Email: com EMAIL_TRANSPORT=ficheiro o envio escreve em `.docker/emails` em vez de sair para a
  // Internet. Conta-se o que lá está antes e depois — é a prova de que o canal foi até ao fim.
  const antesDoEmail = readdirSync('.docker/emails').length;
  const enviado = await editor.pedir('/api/contact-shares', {
    metodo: 'POST',
    corpo: { profileId: idPerfilA, channel: 'email', recipient: { name: 'Cliente de Teste', email: `cliente.${SUFIXO}@exemplo.test` } },
  });
  certo(enviado.status < 300, 'o envio por email é aceito (sem nenhuma chave do Resend)');
  const novosFicheiros = readdirSync('.docker/emails').length - antesDoEmail;
  certo(novosFicheiros >= 2, 'e escreve o email e o anexo .vcf em .docker/emails');

  const historico = await editor.pedir('/api/contact-shares');
  const ultimo = (historico.dados?.items ?? [])[0];
  certo(/^.•••@.•••\./.test(ultimo?.recipientMasked ?? ''), 'o histórico mostra o destinatário mascarado (regra 5)');
  certo(!JSON.stringify(historico.dados).includes(`cliente.${SUFIXO}@exemplo.test`), 'e o endereço completo nunca volta ao cliente');

  // ------------------------------------------------------------------------------------------------
  secao('9. Empresas e clientes particulares (T-BE-24)');

  // Um particular é uma organização de um: a mesma tabela, as mesmas políticas. Sem `adminEmail`, o
  // convite vai para o email de contacto — é o próprio que administra a sua organização.
  const emailParticular = `verificacao.particular.${SUFIXO}@exemplo.test`;
  const particular = await plataforma.pedir('/api/companies', {
    metodo: 'POST',
    corpo: {
      kind: 'individual',
      name: `${PREFIXO_EMPRESA} P ${SUFIXO}`,
      contactEmail: emailParticular,
      brand: marca,
    },
  });
  igual(particular.status, 201, 'o platform_admin cria um cliente particular sem indicar administrador');
  igual(particular.dados?.kind, 'individual', 'e a resposta diz que é um particular');
  igual(particular.dados?.membersCount, 1, 'com exatamente um membro');
  const contaParticular = await contaPorEmail(emailParticular);
  certo(contaParticular !== null, 'o convite foi para o email de contacto (é o próprio que administra)');
  if (contaParticular) criadas.push(contaParticular.id);

  // A organização antiga continua a ser o que era: a migração não mexeu em nada do que já existia.
  igual((await plataforma.pedir(`/api/companies/${empresaA}`)).dados?.kind, 'company', 'as empresas já criadas ficam como empresas');

  // A empresa A tem administrador e editor: passá-la a particular criaria uma «organização de um» com
  // dois membros. Recusado no servidor, com o código do contrato — e nada é escrito.
  const recusaParticular = await plataforma.pedir(`/api/companies/${empresaA}`, {
    metodo: 'PATCH',
    corpo: { kind: 'individual' },
  });
  igual(recusaParticular.status, 409, 'uma empresa com vários membros não passa a particular');
  igual(recusaParticular.dados?.error?.code, 'individual_single_member', 'com o código do contrato');
  igual((await plataforma.pedir(`/api/companies/${empresaA}`)).dados?.kind, 'company', 'e continua a ser uma empresa');

  // O sentido inverso é legítimo: um particular que constitui empresa. Fica em auditoria com ação própria.
  const promovido = await plataforma.pedir(`/api/companies/${particular.dados?.id}`, {
    metodo: 'PATCH',
    corpo: { kind: 'company' },
  });
  igual(promovido.status, 200, 'um particular pode passar a empresa (sem recriar a organização)');
  igual(promovido.dados?.kind, 'company', 'e a mudança fica registada no recurso');
  const auditoriaKind = await plataforma.pedir('/api/audit?action=company.kind_changed&pageSize=5');
  const registoKind = (auditoriaKind.dados?.items ?? [])[0];
  igual(registoKind?.action, 'company.kind_changed', 'a mudança de tipo tem ação própria na auditoria (regra 11)');
  // Os dois valores (`from`/`to`) ficam em `metadata`, que o contrato da auditoria não devolve ao cliente:
  // isso verifica-se na base de dados, no bloco 10 do `docker-verificar.sh`.

  // ------------------------------------------------------------------------------------------------
  secao('10. Serviços contratados por organização (T-BE-25)');

  // Ponto de partida: a empresa A tem tudo contratado e o editor dela gere cartões.
  const sessaoEditorAntes = await editor.sessao();
  certo(
    (sessaoEditorAntes.user?.services ?? []).includes('cards'),
    'a sessão do cliente diz que serviços a organização contratou',
  );
  const cartoesAntes = await editor.pedir('/api/cards');
  igual(cartoesAntes.status, 200, 'e com o serviço contratado, gere cartões');
  const quantosCartoes = (cartoesAntes.dados?.items ?? []).length;

  // O operador tira o serviço de cartões à empresa A. A lista substitui a anterior por inteiro.
  const semCartoes = await plataforma.pedir(`/api/companies/${empresaA}`, {
    metodo: 'PATCH',
    corpo: { services: ['profiles', 'contact_sharing', 'analytics', 'themes'] },
  });
  igual(semCartoes.status, 200, 'o operador tira um serviço a um cliente');
  certo(!(semCartoes.dados?.services ?? []).includes('cards'), 'e o recurso deixa de o listar');

  // O efeito é imediato na sessão que já estava aberta: os serviços são lidos a cada pedido, da base de
  // dados, e não guardados no cookie. Sem isto, tirar um serviço só valeria depois de o cliente sair.
  const cartoesDepois = await editor.pedir('/api/cards');
  igual(cartoesDepois.status, 403, 'a sessão já aberta perde o acesso no pedido seguinte');
  igual(
    cartoesDepois.dados?.error?.code,
    'service_not_contracted',
    'e o código distingue o contrato em falta de uma recusa do papel',
  );
  const sessaoEditorDepois = await editor.sessao();
  certo(!(sessaoEditorDepois.user?.services ?? []).includes('cards'), 'a sessão também deixa de o listar');

  // O que não depende de serviço nenhum continua a funcionar: só desaparece o que é serviço.
  igual((await editor.pedir('/api/profiles')).status, 200, 'o que continua contratado não é afetado');
  igual((await editor.pedir('/api/auth/session')).status, 200, 'e a sessão em si nunca depende de contratos');

  // Um cliente não se contrata a si próprio: só o operador escreve contratos (RLS e papel).
  const autoContrato = await editor.pedir(`/api/companies/${empresaA}`, {
    metodo: 'PATCH',
    corpo: { services: ['profiles', 'cards', 'contact_sharing', 'analytics', 'themes'] },
  });
  igual(autoContrato.status, 403, 'o cliente não se contrata serviços a si próprio');
  certo(
    !(await editor.sessao()).user?.services?.includes('cards'),
    'e a tentativa não mudou nada',
  );

  // A mudança de contrato fica em auditoria, com ação própria (regra 11).
  const auditoriaServicos = await plataforma.pedir('/api/audit?action=company.services_changed&pageSize=5');
  igual(
    (auditoriaServicos.dados?.items ?? [])[0]?.action,
    'company.services_changed',
    'a mudança de serviços tem ação própria na auditoria',
  );

  // Reversível e não destrutiva: devolver o serviço devolve o acesso, e os cartões continuam todos lá.
  const reposto = await plataforma.pedir(`/api/companies/${empresaA}`, {
    metodo: 'PATCH',
    corpo: { services: ['profiles', 'cards', 'contact_sharing', 'analytics', 'themes'] },
  });
  igual(reposto.status, 200, 'o operador devolve o serviço');
  const cartoesRepostos = await editor.pedir('/api/cards');
  igual(cartoesRepostos.status, 200, 'e o acesso volta no pedido seguinte');
  igual(
    (cartoesRepostos.dados?.items ?? []).length,
    quantosCartoes,
    'com os mesmos cartões: tirar um serviço nunca apagou dados',
  );

  // Criar uma organização já com um contrato restrito, em vez de a corrigir a seguir.
  const soPerfis = await plataforma.pedir('/api/companies', {
    metodo: 'POST',
    corpo: {
      name: `${PREFIXO_EMPRESA} SoPerfis ${SUFIXO}`,
      contactEmail: `soperfis.${SUFIXO}@exemplo.test`,
      adminEmail: `admin.soperfis.${SUFIXO}@exemplo.test`,
      brand: marca,
      services: ['profiles'],
    },
  });
  igual(soPerfis.status, 201, 'uma organização pode nascer só com o que contratou');
  igual(JSON.stringify(soPerfis.dados?.services), '["profiles"]', 'e fica só com esse serviço');
  const contaSoPerfis = await contaPorEmail(`admin.soperfis.${SUFIXO}@exemplo.test`);
  if (contaSoPerfis) criadas.push(contaSoPerfis.id);

  // E sem indicar serviços continua a nascer completa: um cliente antigo da API não cria clientes mutilados.
  const completa = await plataforma.pedir('/api/companies', {
    metodo: 'POST',
    corpo: {
      name: `${PREFIXO_EMPRESA} Completa ${SUFIXO}`,
      contactEmail: `completa.${SUFIXO}@exemplo.test`,
      adminEmail: `admin.completa.${SUFIXO}@exemplo.test`,
      brand: marca,
    },
  });
  igual(completa.status, 201, 'sem indicar serviços, a organização nasce completa');
  igual((completa.dados?.services ?? []).length, 5, 'com os cinco serviços por omissão');
  const contaCompleta = await contaPorEmail(`admin.completa.${SUFIXO}@exemplo.test`);
  if (contaCompleta) criadas.push(contaCompleta.id);

  // ------------------------------------------------------------------------------------------------
  secao('11. Inventário de cartões físicos (T-BE-26)');

  // O lote e as unidades são da plataforma. O cliente não lhes toca, nem aos que lhe foram vendidos.
  const referenciaLote = `L-VER-${SUFIXO}`;
  const lote = await plataforma.pedir('/api/card-lots', {
    metodo: 'POST',
    corpo: {
      reference: referenciaLote,
      supplier: 'Fornecedor de verificação',
      chipModel: 'NTAG215',
      serials: [`VER-${SUFIXO}-1`, `VER-${SUFIXO}-2`, `VER-${SUFIXO}-1`],
    },
  });
  igual(lote.status, 201, 'o operador regista um lote com as séries do fornecedor');
  igual(lote.dados?.unitsTotal, 2, 'e as séries repetidas no mesmo pedido entram uma só vez');
  igual(lote.dados?.unitsInStock, 2, 'as unidades nascem em armazém, sem dono');
  const idLote = lote.dados?.id;
  const unidades = lote.dados?.units ?? [];
  if (!idLote || unidades.length < 2) throw new Error('o lote de verificação não foi criado com unidades');

  igual((await editor.pedir('/api/card-lots')).status, 403, 'um cliente não vê os lotes da plataforma');
  igual((await editor.pedir(`/api/card-lots/${idLote}`)).status, 403, 'nem o lote de onde vieram os cartões dele');

  const repetido = await plataforma.pedir('/api/card-lots', {
    metodo: 'POST',
    corpo: { reference: referenciaLote, supplier: 'Outro', chipModel: 'NTAG213' },
  });
  igual(repetido.status, 409, 'a referência do lote não se repete');

  // Primeiro ato: a venda. A unidade passa a ser da organização, ainda sem cartão nenhum.
  const atribuida = await plataforma.pedir(`/api/card-units/${unidades[0].id}/assign`, {
    metodo: 'POST',
    corpo: { companyId: empresaA, note: 'Venda de verificação' },
  });
  igual(atribuida.status, 200, 'o operador atribui uma unidade a um cliente');
  igual(atribuida.dados?.status, 'assigned', 'e a unidade fica atribuída');
  const duasVezes = await plataforma.pedir(`/api/card-units/${unidades[0].id}/assign`, {
    metodo: 'POST',
    corpo: { companyId: empresaB },
  });
  igual(duasVezes.status, 409, 'a mesma unidade não vai para duas organizações');

  // O que o cliente vê do inventário: as suas unidades, e nada da plataforma.
  const minhas = await editor.pedir('/api/card-assignments');
  igual(minhas.status, 200, 'o cliente vê as unidades que lhe foram atribuídas');
  igual((minhas.dados?.items ?? []).length, 1, 'só as dele');
  const atribuicao = (minhas.dados?.items ?? [])[0];
  igual(atribuicao?.serial, `VER-${SUFIXO}-1`, 'com o número de série que está escrito no plástico');
  certo(!JSON.stringify(minhas.dados).includes(idLote), 'e sem nenhum id do inventário da plataforma');

  // Segundo ato: é o cliente que decide que cartão dele carrega aquele plástico.
  const semPlastico = await editor.pedir(`/api/cards/${cartao.id}/passport`);
  igual(semPlastico.status, 200, 'um cartão sem plástico associado responde na mesma');
  igual(semPlastico.dados?.unit, null, 'e di-lo com `unit` a nulo, em vez de falhar');

  const ligado = await editor.pedir(`/api/cards/${cartao.id}/unit`, {
    metodo: 'POST',
    corpo: { assignmentId: atribuicao?.id },
  });
  igual(ligado.status, 200, 'o cliente liga a unidade a um cartão seu');
  const passaporte = await editor.pedir(`/api/cards/${cartao.id}/passport`);
  igual(passaporte.dados?.unit?.serial, `VER-${SUFIXO}-1`, 'e o passaporte passa a mostrar o plástico');
  igual(passaporte.dados?.unit?.lotReference, referenciaLote, 'com o lote de onde veio');

  // O operador não precisa de entrar nos dados do cliente para gerir o inventário.
  igual((await plataforma.pedir('/api/cards')).status, 403, 'o operador não lista os cartões lógicos de ninguém');

  // Devolução: fecha a atribuição, e não toca nos dados do cliente.
  const devolvida = await plataforma.pedir(`/api/card-units/${unidades[0].id}/release`, {
    metodo: 'POST',
    corpo: { status: 'returned' },
  });
  igual(devolvida.status, 200, 'o operador recebe a unidade de volta');
  igual(devolvida.dados?.status, 'returned', 'e ela volta ao armazém');
  igual((await editor.pedir(`/api/cards/${cartao.id}`)).status, 200, 'o cartão lógico do cliente continua lá');
  igual(
    (await editor.pedir(`/api/cards/${cartao.id}/passport`)).dados?.unit,
    null,
    'e o passaporte volta a dizer que não tem plástico',
  );

  const auditoriaInventario = await plataforma.pedir('/api/audit?action=inventory.unit_assigned&pageSize=5');
  igual(
    (auditoriaInventario.dados?.items ?? [])[0]?.action,
    'inventory.unit_assigned',
    'a atribuição fica na auditoria, com ação própria (regra 11)',
  );

  // ------------------------------------------------------------------------------------------------
  secao('12. Acesso delegado aos dados privados (T-BE-27)');

  // Conceder é do operador; o motivo é obrigatório e tem de dizer alguma coisa.
  const semMotivo = await plataforma.pedir('/api/access-grants', {
    metodo: 'POST',
    corpo: { companyId: empresaA, reason: 'suporte', hours: 24 },
  });
  igual(semMotivo.status, 422, 'uma delegação sem motivo escrito é recusada');
  const demorada = await plataforma.pedir('/api/access-grants', {
    metodo: 'POST',
    corpo: { companyId: empresaA, reason: 'Investigar o perfil duplicado comunicado pelo cliente.', hours: 169 },
  });
  igual(demorada.status, 422, 'e mais de 7 dias também');

  // A delegação é sobre a empresa B de propósito: o administrador dela já tem sessão desde a secção 4, e
  // o limite de 5 tentativas de login por minuto por IP (regra 1) não dá para abrir outra.
  const MOTIVO = 'Investigar o perfil duplicado comunicado pelo cliente.';
  const delegacao = await plataforma.pedir('/api/access-grants', {
    metodo: 'POST',
    corpo: { companyId: empresaB, reason: MOTIVO, hours: 2 },
  });
  igual(delegacao.status, 201, 'o operador concede acesso com motivo e prazo');
  igual(delegacao.dados?.active, true, 'a delegação nasce ativa');
  certo(typeof delegacao.dados?.expiresAt === 'string', 'e com data de fim');

  // A transparência é o ponto: a organização vê quem acedeu aos dados dela, e com que motivo.
  igual((await editor.pedir('/api/access-grants')).status, 403, 'o company_editor não presta contas pela organização');
  const listaDoCliente = await regresso.pedir('/api/access-grants');
  igual(listaDoCliente.status, 200, 'o administrador da organização vê as delegações sobre os dados dela');
  igual((listaDoCliente.dados?.items ?? []).length, 1, 'exatamente a que foi concedida');
  igual((listaDoCliente.dados?.items ?? [])[0]?.reason, MOTIVO, 'com o motivo que o operador escreveu');
  igual((listaDoCliente.dados?.items ?? [])[0]?.companyId, empresaB, 'e só as da sua própria organização');

  // Conceder e revogar continuam a ser do operador: o cliente não se concede acesso a si próprio.
  const autoDelegacao = await regresso.pedir('/api/access-grants', {
    metodo: 'POST',
    corpo: { companyId: empresaB, reason: 'Quero aceder aos meus próprios dados privados.', hours: 1 },
  });
  igual(autoDelegacao.status, 403, 'o cliente não concede delegações');
  igual(
    (await regresso.pedir(`/api/access-grants/${delegacao.dados?.id}/revoke`, { metodo: 'POST' })).status,
    403,
    'nem as revoga pela API (passa pelo operador, que fica com o registo)',
  );

  const revogada = await plataforma.pedir(`/api/access-grants/${delegacao.dados?.id}/revoke`, { metodo: 'POST' });
  igual(revogada.status, 200, 'o operador revoga a delegação');
  igual(revogada.dados?.active, false, 'e ela deixa de estar ativa');
  certo(revogada.dados?.revokedAt !== null, 'ficando com a data da revogação');
  igual(
    (await plataforma.pedir(`/api/access-grants/${delegacao.dados?.id}/revoke`, { metodo: 'POST' })).dados?.revokedAt,
    revogada.dados?.revokedAt,
    'revogar duas vezes não muda a primeira revogação',
  );

  const auditoriaAcesso = await plataforma.pedir('/api/audit?action=access.granted&pageSize=5');
  igual(
    (auditoriaAcesso.dados?.items ?? [])[0]?.action,
    'access.granted',
    'a concessão fica na auditoria, com ação própria (regra 11)',
  );
  igual(
    (await plataforma.pedir('/api/audit?action=access.revoked&pageSize=5')).dados?.items?.[0]?.action,
    'access.revoked',
    'e a revogação também',
  );

  // Os dados privados do cliente continuam a ser dele: nem o operador nem a delegação mudam os endpoints.
  igual((await plataforma.pedir('/api/profiles')).status, 403, 'o operador não lista perfis, com ou sem delegação');
  igual((await regresso.pedir('/api/profiles')).status, 200, 'e o cliente continua a ver os seus');

  // ------------------------------------------------------------------------------------------------
  secao('13. Modo de redirecionamento do cartão (T-BE-29)');

  // A lista de domínios de destino é da plataforma. Um cliente não aprova domínios a si próprio.
  igual((await editor.pedir('/api/redirect-domains', { metodo: 'POST', corpo: { domain: 'exemplo.test' } })).status, 403,
    'o cliente não aprova domínios de destino');
  const DOMINIO_DESTINO = `destino-${SUFIXO}.exemplo.test`;
  const aprovado = await plataforma.pedir('/api/redirect-domains', {
    metodo: 'POST',
    corpo: { domain: DOMINIO_DESTINO, note: 'Aprovado pela verificação funcional.' },
  });
  igual(aprovado.status, 201, 'o operador aprova um domínio de destino');
  igual((await editor.pedir('/api/redirect-domains')).status, 200, 'e quem gere cartões lê a lista');

  // Com o domínio aprovado, o cartão passa a encaminhar — e o token gravado no chip não é tocado.
  const antesDoDestino = (await editor.pedir(`/api/cards/${paraEventos.dados?.id}`)).dados;
  igual(antesDoDestino?.mode, 'profile', 'um cartão vive em modo perfil até alguém dizer o contrário');
  const destinoForaDaLista = await editor.pedir(`/api/cards/${paraEventos.dados?.id}/redirect`, {
    metodo: 'POST',
    corpo: { url: 'https://nao-aprovado.exemplo.test/loja' },
  });
  igual(destinoForaDaLista.status, 409, 'um destino fora da lista aprovada é recusado');
  igual(destinoForaDaLista.dados?.error?.code, 'redirect_domain_not_allowed', 'com um código que diz porquê');
  // O cartão não aponta para si mesmo. Em local a origem é `http://127.0.0.1:8080`, e um destino `http`
  // morre logo na forma (422) sem chegar à regra do ciclo — por isso aprova-se o host da plataforma como
  // destino e tenta-se um endereço https nele, que é a única maneira de pôr a regra à prova.
  const HOST_DA_PLATAFORMA = new URL(BASE).hostname;
  igual((await plataforma.pedir('/api/redirect-domains', {
    metodo: 'POST',
    corpo: { domain: HOST_DA_PLATAFORMA, note: 'Só para provar que o ciclo é recusado.' },
  })).status, 201, 'o operador aprova (de propósito) o host da própria plataforma como destino');
  const ciclo = await editor.pedir(`/api/cards/${paraEventos.dados?.id}/redirect`, {
    metodo: 'POST',
    corpo: { url: `https://${HOST_DA_PLATAFORMA}/loja` },
  });
  igual(ciclo.status, 409, 'e a própria plataforma também: um cartão não aponta para si mesmo');
  igual(ciclo.dados?.error?.code, 'redirect_loop', 'com o código do ciclo, não o da lista');
  const comDestino = await editor.pedir(`/api/cards/${paraEventos.dados?.id}/redirect`, {
    metodo: 'POST',
    corpo: { url: `https://${DOMINIO_DESTINO}/loja` },
  });
  igual(comDestino.status, 200, 'um destino num domínio aprovado é aceite');
  igual(comDestino.dados?.mode, 'redirect', 'e o cartão passa a modo de redirecionamento');
  igual(comDestino.dados?.token, antesDoDestino?.token, 'o token gravado no chip não muda (ADR-0026)');

  // A página pública passa o destino; a plataforma **não** responde com um 302, mostra para onde vai.
  const publicoRedirect = await publico(`/api/public/cards/${tokenAtivo}`);
  igual(publicoRedirect.status, 200, 'a página pública continua a responder 200, não um 302');
  igual(publicoRedirect.dados?.mode, 'redirect', 'com o modo no contrato público');
  igual(publicoRedirect.dados?.redirectUrl, `https://${DOMINIO_DESTINO}/loja`, 'e o destino, para o visitante o ver antes de ir');
  certo(!/company_id|companyId/.test(publicoRedirect.texto), 'e sem campos internos, como qualquer página pública');

  // Retirar o domínio da lista não desliga os destinos já definidos — impede apenas novos.
  const idDominioDestino = (await plataforma.pedir('/api/redirect-domains')).dados?.items?.find(
    (entrada) => entrada.domain === DOMINIO_DESTINO,
  )?.id;
  igual((await plataforma.pedir(`/api/redirect-domains/${idDominioDestino}`, { metodo: 'DELETE' })).status, 200,
    'o operador retira o domínio da lista');
  igual((await publico(`/api/public/cards/${tokenAtivo}`)).dados?.mode, 'redirect',
    'e o cartão que já apontava para lá continua a apontar');
  igual(
    (await editor.pedir(`/api/cards/${paraEventos.dados?.id}/redirect`, {
      metodo: 'POST',
      corpo: { url: `https://${DOMINIO_DESTINO}/outra` },
    })).status,
    409,
    'mas já não se define um destino novo nesse domínio',
  );

  // O perfil é o destino de reserva: voltar atrás é sempre possível.
  igual((await editor.pedir(`/api/cards/${paraEventos.dados?.id}/redirect/clear`, { metodo: 'POST' })).dados?.mode, 'profile',
    'o cartão volta a mostrar o perfil');
  igual((await publico(`/api/public/cards/${tokenAtivo}`)).dados?.redirectUrl, null,
    'e a página pública deixa de trazer destino');
  igual((await plataforma.pedir('/api/audit?action=card.redirect_set&pageSize=5')).dados?.items?.[0]?.action,
    'card.redirect_set', 'a mudança de destino fica na auditoria (regra 11)');

  // ------------------------------------------------------------------------------------------------
  secao('14. Captação de contactos na página pública (T-BE-30)');

  // Serviço acrescentado: ninguém o tem sem o pedir, nem mesmo uma organização criada agora.
  certo(!((await editor.sessao()).user?.services ?? []).includes('leads'),
    'o serviço de captação não vem contratado por omissão');
  igual((await editor.pedir('/api/leads')).status, 403, 'e sem ele não há contactos recebidos para ver');
  igual((await plataforma.pedir(`/api/companies/${empresaA}`, {
    metodo: 'PATCH',
    corpo: { services: ['profiles', 'cards', 'contact_sharing', 'analytics', 'themes', 'leads'] },
  })).status, 200, 'o operador contrata a captação de contactos');
  igual((await editor.pedir('/api/leads')).status, 200, 'e o cliente passa a ter onde os ver');
  igual((await editor.pedir('/api/leads')).dados?.items?.length, 0, 'ainda sem nenhum');

  // O formulário é por perfil: contratado o serviço, continua desligado até alguém o ligar.
  igual((await publico(`/api/public/cards/${tokenAtivo}`)).dados?.leadForm, false,
    'o formulário não aparece enquanto o perfil não o ligar');
  igual((await editor.pedir(`/api/profiles/${idPerfilA}`, { metodo: 'PATCH', corpo: { leadForm: true } })).status, 200,
    'o cliente liga o formulário no perfil');
  igual((await publico(`/api/public/cards/${tokenAtivo}`)).dados?.leadForm, true, 'e a página pública passa a mostrá-lo');

  // O visitante deixa o contacto. O alvo é o cartão: ele nunca escolhe o perfil nem a organização.
  const deixou = await visitante.pedir('/api/public/leads', {
    metodo: 'POST',
    corpo: { token: tokenAtivo, name: `Visitante ${SUFIXO}`, email: `visitante.${SUFIXO}@exemplo.test`, message: 'Gostava de falar.' },
  });
  igual(deixou.status, 204, 'o visitante deixa o contacto sem sessão nenhuma');
  const recebidos = await editor.pedir('/api/leads');
  igual(recebidos.dados?.items?.length, 1, 'e ele chega a quem tem o cartão');
  igual(recebidos.dados?.items?.[0]?.name, `Visitante ${SUFIXO}`, 'com o nome que escreveu');
  igual(recebidos.dados?.items?.[0]?.status, 'new', 'por ler');

  // Resposta igual em todos os casos: um formulário público que distingue casos é um enumerador de cartões.
  igual((await visitante.pedir('/api/public/leads', {
    metodo: 'POST',
    corpo: { token: 'TokenQueNaoExiste00000', name: 'Robô', email: 'robo@exemplo.test' },
  })).status, 204, 'um token inexistente recebe a mesma resposta');
  igual((await visitante.pedir('/api/public/leads', {
    metodo: 'POST',
    corpo: { token: tokenAtivo, name: 'Robô', email: 'robo@exemplo.test', website: 'http://spam.exemplo.test' },
  })).status, 204, 'e quem preenche o campo-armadilha também');
  igual((await editor.pedir('/api/leads')).dados?.items?.length, 1,
    'mas nenhum dos dois foi gravado: continua um só contacto');
  igual((await visitante.pedir('/api/public/leads', {
    metodo: 'POST',
    corpo: { token: tokenAtivo, name: 'Sem Contacto' },
  })).status, 422, 'sem email nem telefone o corpo nem passa no contrato');

  // Os contactos são dados do cliente: o operador da plataforma não lhes acede por ser operador (ADR-0036).
  igual((await plataforma.pedir('/api/leads')).status, 403, 'o operador da plataforma não lê os contactos de um cliente');
  // E o visitante nunca vê o que já foi recebido.
  certo(!(await publico(`/api/public/cards/${tokenAtivo}`)).texto.includes(`visitante.${SUFIXO}@exemplo.test`),
    'a página pública nunca mostra os contactos já recebidos');

  // Arrumar e apagar: arquivar não apaga, apagar é definitivo (é a resposta a quem peça a remoção).
  const idContacto = recebidos.dados?.items?.[0]?.id;
  igual((await editor.pedir(`/api/leads/${idContacto}`, { metodo: 'PATCH', corpo: { status: 'archived' } })).dados?.status,
    'archived', 'o contacto arquiva-se');
  igual((await editor.pedir('/api/leads')).dados?.items?.length, 1, 'e arquivar não apaga nada');
  igual((await editor.pedir(`/api/leads/${idContacto}`, { metodo: 'DELETE' })).status, 200, 'apagar é um ato à parte');
  igual((await editor.pedir('/api/leads')).dados?.items?.length, 0, 'e aí sim o contacto desaparece');
  igual((await plataforma.pedir('/api/audit?action=lead.deleted&pageSize=5')).dados?.items?.[0]?.action, 'lead.deleted',
    'com registo na auditoria (regra 11)');

  // ------------------------------------------------------------------------------------------------
  secao('15. Domínio próprio (T-BE-31)');

  igual((await regresso.pedir('/api/custom-domains')).status, 403, 'sem o serviço contratado não há domínios próprios');
  igual((await plataforma.pedir(`/api/companies/${empresaB}`, {
    metodo: 'PATCH',
    corpo: { services: ['profiles', 'cards', 'contact_sharing', 'analytics', 'themes', 'custom_domain'] },
  })).status, 200, 'o operador contrata o domínio próprio');
  igual((await regresso.pedir('/api/custom-domains')).status, 200, 'e o cliente passa a poder registar o seu');

  // O domínio é da organização e serve um perfil dela.
  const perfilDoDominio = await regresso.pedir('/api/profiles', { metodo: 'POST', corpo: { displayName: `Perfil B ${SUFIXO}` } });
  igual(perfilDoDominio.status, 201, 'o cliente cria um perfil para o domínio servir');
  const HOST_PROPRIO = `cartao-${SUFIXO}.exemplo.test`;
  // O domínio da própria plataforma não se aluga: senão a raiz do painel passava a servir um perfil. Esta
  // recusa já esteve desligada em local sem ninguém dar por isso, porque o host era lido com `parseHttpsUrl`
  // e a origem local é `http`.
  const proprioHost = await regresso.pedir('/api/custom-domains', {
    metodo: 'POST',
    corpo: { hostname: new URL(BASE).hostname, profileId: perfilDoDominio.dados?.id },
  });
  igual(proprioHost.status, 404, 'o domínio da própria plataforma é recusado');
  igual(proprioHost.dados?.error?.code, 'domain_not_allowed', 'e diz porquê, sem revelar mais nada');
  const registado = await regresso.pedir('/api/custom-domains', {
    metodo: 'POST',
    corpo: { hostname: HOST_PROPRIO, profileId: perfilDoDominio.dados?.id },
  });
  igual(registado.status, 201, 'o cliente regista o seu domínio');
  igual(registado.dados?.status, 'pending', 'que nasce por verificar');
  certo((registado.dados?.verification ?? '').length >= 16, 'com o segredo do registo TXT, que é ele que publica');
  igual((await regresso.pedir('/api/custom-domains', {
    metodo: 'POST',
    corpo: { hostname: HOST_PROPRIO, profileId: perfilDoDominio.dados?.id },
  })).status, 409, 'e o mesmo domínio não se regista duas vezes');

  // Sem o registo TXT no DNS, a verificação falha — e isso é informação, não um erro.
  const verificacao = await regresso.pedir(`/api/custom-domains/${registado.dados?.id}/verify`, { metodo: 'POST' });
  igual(verificacao.status, 200, 'a verificação responde mesmo quando não encontra o registo');
  igual(verificacao.dados?.status, 'failed', 'dizendo que ainda não está lá');
  certo(typeof verificacao.dados?.checkedAt === 'string', 'e guardando quando foi tentada');

  // A rota pública só resolve domínios verificados, e devolve o endereço do perfil e nada mais.
  const hostPublico = await publico(`/api/public/hosts/${HOST_PROPRIO}`);
  igual(hostPublico.status, 404, 'um domínio por verificar não resolve na rota pública');
  igual((await publico(`/api/public/hosts/${new URL(BASE).hostname}`)).status, 404,
    'e o domínio da plataforma também não: o painel não é o perfil de ninguém');

  igual((await regresso.pedir(`/api/custom-domains/${registado.dados?.id}`, { metodo: 'DELETE' })).status, 200,
    'o cliente remove o domínio');
  igual((await publico(`/api/public/cards/${tokenAtivo}`)).status, 200,
    'e os cartões continuam a responder no endereço gravado no chip');
  igual((await plataforma.pedir('/api/audit?action=domain.added&pageSize=5')).dados?.items?.[0]?.action, 'domain.added',
    'o registo do domínio fica na auditoria');

  // ------------------------------------------------------------------------------------------------
  secao('16. Faturação e pagamentos (T-BE-32)');

  // Emitir é do operador. Um cliente não se fatura, nem se dá por pago.
  igual((await regresso.pedir('/api/invoices', {
    metodo: 'POST',
    corpo: { companyId: empresaB, description: 'Mensalidade inventada', amountCents: 1 },
  })).status, 403, 'o cliente não emite faturas');
  igual((await plataforma.pedir('/api/invoices', {
    metodo: 'POST',
    corpo: { companyId: empresaB, description: 'Mensalidade de teste', amountCents: 0 },
  })).status, 422, 'um valor de zero não é uma fatura');
  const fatura = await plataforma.pedir('/api/invoices', {
    metodo: 'POST',
    corpo: { companyId: empresaB, description: `Mensalidade ${SUFIXO}`, amountCents: 150_000 },
  });
  igual(fatura.status, 201, 'o operador emite a fatura');
  igual(fatura.dados?.status, 'issued', 'que nasce emitida');
  igual(fatura.dados?.currency, 'MZN', 'na única moeda que a plataforma fatura');
  igual(fatura.dados?.paidCents, 0, 'e sem nada pago');
  certo(/^FT-\d{4}-[0-9A-F]{6}$/.test(fatura.dados?.reference ?? ''), 'com uma referência não sequencial');

  // Ler é também do cliente: quem não vê o que lhe é faturado não pode contestar nada.
  const faturasDoCliente = await regresso.pedir('/api/invoices');
  igual(faturasDoCliente.status, 200, 'o administrador da organização vê as faturas dela');
  igual((faturasDoCliente.dados?.items ?? []).length, 1, 'exatamente a que lhe foi emitida');
  igual((faturasDoCliente.dados?.items ?? [])[0]?.companyName, null, 'sem o nome da organização, que só interessa ao operador');
  igual((await editor.pedir('/api/invoices')).status, 403, 'e quem não gere a organização não chega lá');
  igual((await editor.pedir(`/api/invoices/${fatura.dados?.id}`)).status, 403,
    'nem pela fatura diretamente (verificação de posse, regra 2)');

  // O aviso de pagamento em PDF (T-BE-38): mesma autorização de ver a fatura, e o cliente descarrega a sua.
  const pdfDoCliente = await regresso.pedir(`/api/invoices/${fatura.dados?.id}/pdf`);
  igual(pdfDoCliente.status, 200, 'o cliente descarrega o aviso de pagamento da sua fatura');
  certo(pdfDoCliente.texto.startsWith('%PDF-'), 'e o que vem é mesmo um PDF');
  certo((pdfDoCliente.cabecalhos.get('content-type') ?? '').startsWith('application/pdf'),
    'servido como PDF, não como JSON nem como HTML');
  certo((pdfDoCliente.cabecalhos.get('content-disposition') ?? '').includes('attachment'),
    'e como transferência, para não abrir no sítio do painel');
  certo((pdfDoCliente.cabecalhos.get('cache-control') ?? '').includes('no-store'),
    'sem ficar em cache: é um documento com valores de um cliente');
  certo(pdfDoCliente.texto.includes('%%EOF'), 'completo, e não truncado a meio');
  igual((await editor.pedir(`/api/invoices/${fatura.dados?.id}/pdf`)).status, 403,
    'quem não vê a fatura também não descarrega o PDF dela');

  // O estado vem da soma dos pagamentos, não de um botão.
  const parcial = await plataforma.pedir(`/api/invoices/${fatura.dados?.id}/payments`, {
    metodo: 'POST',
    corpo: { method: 'mpesa', amountCents: 50_000, reference: `PP-${SUFIXO}` },
  });
  igual(parcial.status, 200, 'o operador regista um pagamento confirmado');
  igual(parcial.dados?.paidCents, 50_000, 'a soma dos pagamentos aparece no contrato');
  igual(parcial.dados?.status, 'issued', 'e meia fatura paga ainda é dívida');
  igual((await plataforma.pedir(`/api/invoices/${fatura.dados?.id}/cancel`, { metodo: 'POST' })).dados?.error?.code,
    'invoice_has_payments', 'uma fatura com pagamentos não se cancela: estorna-se, e isso é outro assunto');
  const paga = await plataforma.pedir(`/api/invoices/${fatura.dados?.id}/payments`, {
    metodo: 'POST',
    corpo: { method: 'transfer', amountCents: 100_000 },
  });
  igual(paga.dados?.status, 'paid', 'o resto do valor fecha a fatura');
  certo(typeof paga.dados?.paidAt === 'string', 'com a data em que ficou paga');
  igual((paga.dados?.payments ?? []).length, 2, 'e os dois pagamentos registados, com o método de cada um');

  // Uma fatura por pagar não corta serviço nenhum: quem lê um cartão não deve nada a ninguém (ADR-0040).
  const porPagar = await plataforma.pedir('/api/invoices', {
    metodo: 'POST',
    corpo: { companyId: empresaA, description: `Em atraso ${SUFIXO}`, amountCents: 300_000, dueDate: '2020-01-01' },
  });
  igual(porPagar.status, 201, 'o operador emite uma fatura já vencida');
  igual((await publico(`/api/public/cards/${tokenAtivo}`)).status, 200, 'e os cartões do cliente continuam a responder');
  igual((await editor.pedir('/api/cards')).status, 200, 'e o cliente continua a gerir os seus cartões');
  igual((await plataforma.pedir(`/api/invoices/${porPagar.dados?.id}/cancel`, { metodo: 'POST' })).dados?.status,
    'cancelled', 'uma fatura sem pagamentos cancela-se');
  igual((await plataforma.pedir('/api/audit?action=payment.recorded&pageSize=5')).dados?.items?.[0]?.action,
    'payment.recorded', 'cada pagamento fica na auditoria (regra 11)');

  // ------------------------------------------------------------------------------------------------
  secao('17. Reenvio de convites (T-BE-41)');

  // Um convite que se perdeu, que caiu no spam ou que aterrou no endereço errado (T-BE-39) deixava a conta
  // num beco: convidar outra vez o mesmo endereço dava 409 `already_member` e não havia mais saída.
  const EMAIL_REENVIO = `verificacao.reenvio.${SUFIXO}@exemplo.test`;
  const convidado = await admin.pedir('/api/members', {
    metodo: 'POST',
    corpo: { email: EMAIL_REENVIO, role: 'company_editor' },
  });
  igual(convidado.status, 201, 'o administrador convida um membro novo');
  igual(convidado.dados?.status, 'invited', 'que fica por aceitar');
  const contaConvidada = await contaPorEmail(EMAIL_REENVIO);
  if (contaConvidada) criadas.push(contaConvidada.id);
  const envioAnterior = contaConvidada?.confirmation_sent_at ?? null;

  const reenvio = await admin.pedir(`/api/members/${convidado.dados?.id}/invite`, { metodo: 'POST' });
  igual(reenvio.status, 200, 'e pode reenviar-lhe o convite');
  igual(reenvio.dados?.status, 'invited', 'o estado não muda: reenviar é repetir o email');
  igual(reenvio.dados?.role, 'company_editor', 'e o papel também não');
  const contaDepois = await contaPorEmail(EMAIL_REENVIO);
  certo(
    envioAnterior !== null && contaDepois?.confirmation_sent_at !== envioAnterior,
    'o Supabase registou um envio novo (não foi um 200 a fingir)',
  );

  // Quem já tem conta ativa não é reconvidado: o convite é um link de uso único para definir a
  // palavra-passe, e reemiti-lo a uma conta em uso seria uma reposição sem as defesas da recuperação.
  const contaEditor = await contaPorEmail(EMAIL_EDITOR);
  const membrosA = await admin.pedir('/api/members');
  const linhaEditor = (membrosA.dados?.items ?? []).find((m) => m.email === EMAIL_EDITOR);
  const reenvioAtivo = await admin.pedir(`/api/members/${linhaEditor?.id}/invite`, { metodo: 'POST' });
  igual(reenvioAtivo.status, 409, 'a um membro já ativo o reenvio é recusado');
  igual(reenvioAtivo.dados?.error?.code, 'member_already_active', 'com a razão, para a interface a poder dizer');
  certo(contaEditor !== null, 'e a conta dele continua intacta');

  // Isolamento e permissões, como em qualquer outra operação sobre objetos (regra 2).
  const membrosB = await regresso.pedir('/api/members');
  const linhaAdminB = (membrosB.dados?.items ?? []).find((m) => m.email === EMAIL_ADMIN_B);
  igual((await admin.pedir(`/api/members/${linhaAdminB?.id}/invite`, { metodo: 'POST' })).status, 404,
    'um membro de outra empresa dá 404, não 403: nem a existência se confirma');
  igual((await editor.pedir(`/api/members/${convidado.dados?.id}/invite`, { metodo: 'POST' })).status, 403,
    'e quem não gere membros não reenvia convites');

  // O caminho do operador da plataforma: é ele que cria o cliente e convida o primeiro administrador dele,
  // e é esse convite que mais se perde — ninguém da empresa tem ainda sessão para o reenviar.
  igual((await editor.pedir(`/api/companies/${empresaA}/admin-invite`, { metodo: 'POST' })).status, 403,
    'o cliente não reenvia o convite do administrador de ninguém');
  const reenvioAdmin = await plataforma.pedir(`/api/companies/${empresaA}/admin-invite`, { metodo: 'POST' });
  igual(reenvioAdmin.status, 200, 'o operador reenvia o convite do administrador do cliente');
  igual(reenvioAdmin.dados?.sent, 1, 'e sabe quantos saíram');
  certo(
    reenvioAdmin.dados?.email === undefined && reenvioAdmin.dados?.items === undefined,
    'sem lhe devolver quem são: o operador não gere as listas de membros dos clientes (ADR-0036)',
  );
  igual((await plataforma.pedir(`/api/companies/${empresaB}/admin-invite`, { metodo: 'POST' })).dados?.error?.code,
    'member_already_active',
    'e a um administrador que já confirmou a conta, o Supabase recusa — é ele que decide, não o espelho');

  // A auditoria da API não devolve o `metadata`; que o reenvio fica lá marcado é verificado pela base de
  // dados, no `docker-verificar.sh`. Aqui confirma-se que a ação é registada.
  const auditoriaReenvio = await plataforma.pedir('/api/audit?action=member.invited&pageSize=5');
  igual(auditoriaReenvio.dados?.items?.[0]?.action, 'member.invited',
    'cada reenvio fica na auditoria (regra 11)');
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
