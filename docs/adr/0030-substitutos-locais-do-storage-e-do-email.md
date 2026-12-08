# ADR-0030: Substitutos locais do Storage e do email

- **Estado:** aceite
- **Data:** 2026-12-08
- **Requisito:** T-BE-18
- **Substitui:** nada. **Complementa:** [ADR-0029](0029-ambiente-local-em-docker.md) (ambiente local em Docker), [ADR-0017](0017-service-role-isolada.md) (service_role isolada), [ADR-0018](0018-uploads-de-imagens.md) (uploads de imagens)

## Contexto

O ADR-0029 pôs a plataforma a correr inteira em Docker, com o Supabase Auth a sério. Ficaram duas partes
de fora, e eram as duas únicas que ainda apontavam para serviços externos:

1. **Uploads de imagens.** O `UploadsService` grava no Supabase Storage. Sem Storage local, `POST
   /api/uploads/sign` respondia 503 `uploads_unavailable` — logo não havia fotos de perfil nem logótipos.
   Num produto que é um cartão de visita digital, isto não é um detalhe.
2. **Envio de contacto por email.** O `EmailService` faz POST para `api.resend.com`. Sem `RESEND_API_KEY`,
   o canal email respondia 503. Dos três canais da versão 1, os outros dois (WhatsApp e SMS) são links
   abertos no dispositivo de quem envia e já funcionavam.

O dono do projeto quer usar o sistema na sua máquina até ao fim do desenvolvimento, com o deploy só no
final. Portanto o alvo não é «quase tudo funciona»: é a plataforma inteira, sem nenhuma chave externa.

### Porque não apontar o stack local para o Supabase e o Resend a sério

É possível: basta pôr as chaves reais no `.docker/env`. Mas aponta o `SUPABASE_URL` para o projeto a
sério, o que leva **também o Auth** para lá — deixa de ser um stack local, passa a ser um frontend local
contra produção. E os envios de email saem de verdade, para endereços de teste, com o domínio de envio a
coleccionar reputação de spam. Esse caminho continua documentado, mas não é o caminho normal.

## Decisão

Acrescentar **substitutos locais**, escolhidos por variável de ambiente e **recusados em produção no
arranque**, exatamente como o `DATABASE_SSL=disable` do ADR-0029.

### 1. Armazenamento: interface estreita, duas implementações

O `UploadsService` deixa de depender do `SupabaseAdminService` e passa a depender de uma interface de três
métodos (`apps/api/src/uploads/object-store.ts`):

```ts
interface ObjectStore {
  readonly configured: boolean;
  putObject(bucket, path, bytes, contentType): Promise<void>;
  removeObjects(bucket, paths): Promise<void>;
}
```

Com `UPLOADS_DRIVER=local`, o provider devolve um `LocalObjectStore` que escreve em
`<UPLOADS_LOCAL_DIR>/<bucket>/<path>`. Tudo o que importa continua no `UploadsService`: a posse, a
quarentena, a re-codificação com o `sharp`, o consumo único. O armazenamento só grava e apaga bytes.

A interface não é invenção para este ADR: o teste de integração dos uploads já passava um duplo com estes
três métodos (`fakeStorage`). Isto só lhe dá um nome e um tipo.

### 2. A validação do nome do objeto passa a ser nossa

No Storage, o nome do objeto é uma chave; em disco, é um caminho — e um caminho pode sair da pasta. Por
isso `isSafeObjectPath` aceita um ou dois segmentos de `[A-Za-z0-9._-]` e recusa `..`, barras invertidas,
caminhos absolutos e bytes nulos. A gravação usa `flag: 'wx'`, que falha se o ficheiro existir: é o
equivalente ao `upsert: false` do Storage, e os nomes são gerados pelo sistema, logo uma colisão é um erro.

### 3. As imagens servem-se num caminho da mesma origem

Com o driver local, o endereço público de uma imagem é `/api/public/images/<fim>/<uuid>.webp`, servido por
um controlador novo (`LocalImagesController`), público e só de leitura.

**É um caminho, não um URL absoluto**, por duas razões: o `toSafeImageUrl` dos schemas partilhados só
aceita `https:` ou caminhos na mesma origem — um `http://127.0.0.1:8080/...` seria recusado e a imagem
nunca apareceria —, e um caminho continua a funcionar quer o frontend esteja no contentor (8080) quer no
Vite (5173).

O nome é validado **duas vezes**: pelo padrão do controlador (lista fechada de fins, UUID em minúsculas,
extensão `.webp`) antes de tocar no disco, e pelo `isSafeObjectPath` do armazenamento. A resposta vai com
`Cache-Control: public, max-age=31536000, immutable`, porque o nome muda a cada imagem.

### 4. O email escreve-se num ficheiro

Com `EMAIL_TRANSPORT=ficheiro`, o `EmailService` escreve cada email em `EMAIL_LOCAL_DIR` em vez de o
enviar: um `.html` que abre no browser, com um cabeçalho (de, para, assunto, anexo, aviso de que não foi
enviado) e o corpo real do modelo fixo, mais o `.vcf` do anexo ao lado. O `configured` passa a ser
verdadeiro, logo o canal email deixa de dar 503 e o fluxo completo é exercitado: limites, auditoria,
máscara do destinatário, link de cancelamento.

O escape é o mesmo de sempre: o corpo vem de `renderContactEmailHtml`, e o assunto e o destinatário — que
são texto do utilizador — passam pelo mesmo `escapeHtml` antes de entrarem no cabeçalho.

### 5. Recusa em produção, no arranque

`loadEnv` lança se `NODE_ENV=production` vier com `UPLOADS_DRIVER=local` ou `EMAIL_TRANSPORT=ficheiro`, e
lança sempre se um driver local vier sem a respetiva pasta. As razões não são simétricas:

- imagens em disco num alojamento efémero como o Render **desaparecem no deploy seguinte**;
- um email escrito num ficheiro é um email que **o destinatário nunca recebe** — uma falha silenciosa pior
  do que o 503 que havia antes.

## Alternativas consideradas

| Alternativa | Porque não |
|---|---|
| `supabase/storage-api` no compose | Arrasta o PostgREST (recebe `POSTGREST_URL` e valida os JWT por lá), que é a Data API que a regra 3 mantém deliberadamente fora do caminho. Era pôr em local a peça que em produção se desligou de propósito. |
| MinIO (S3) com um driver S3 | Um contentor e um SDK novos, para exercitar um caminho (S3) que **não é** o de produção (Storage). Mais dependências e menos fidelidade. |
| Mailpit ou MailHog para o email | São servidores SMTP, e o `EmailService` fala HTTP com o Resend. Exigia um cliente SMTP (`nodemailer`) na cadeia de fornecimento só para desenvolvimento, e um segundo caminho de envio para manter. |
| Um emulador HTTP da API do Resend | Mais um serviço a escrever e a manter, para terminar no mesmo sítio: ver o email. O ficheiro mostra exatamente o que o destinatário veria. |
| Deixar os 503 e testar só com mocks | É o estado que levou a que o painel contra o backend real nunca tivesse corrido fora de produção (ADR-0029). Os 503 não são um ambiente de desenvolvimento, são uma lacuna. |
| Guardar as imagens em `bytea` na base de dados | Evitava o disco, mas afasta-se do modelo de produção (objetos fora da base de dados), obriga a mexer no schema e põe megabytes a passar pelo pool do `app_backend`. |

## Consequências

**Boas.** A plataforma funciona inteira em local, sem nenhuma chave externa e sem nada sair da máquina. O
caminho dos uploads passou a ser exercitado de ponta a ponta todos os dias, e não só contra um duplo em
memória. O `ObjectStore` torna o `UploadsService` testável sem Supabase e deixa a porta aberta a outro
armazenamento com um ADR, sem mexer no domínio.

**Custo.** Duas implementações da mesma coisa, e a validação do nome do objeto passou a ser
responsabilidade nossa — daí os testes de travessia em `object-store.test.ts` e
`local-images.controller.test.ts`. Há uma rota nova que lê ficheiros do disco; em produção ela existe mas
responde 404 a tudo, porque sem `UPLOADS_DRIVER=local` o controlador não tem armazenamento local nenhum
para onde apontar.

**O que isto não resolve.** O Storage a sério continua só provado pelo segundo bloco de
`uploads.integration.test.ts`, que precisa de `.env` e de rede. O envio de email verdadeiro (SPF, DKIM,
DMARC, reputação do domínio) continua a ter de ser verificado em staging antes do lançamento — escrever um
ficheiro prova o caminho da aplicação, não a entrega.

**Defeito encontrado por isto.** A primeira versão do `LocalImagesController` devolvia um `Buffer`. O Nest
serializa objetos devolvidos como JSON, por isso a resposta saía com 200, `image/webp` e
`{"type":"Buffer","data":[...]}` no corpo — nenhuma imagem. Passou a devolver `StreamableFile`, e a
verificação funcional passou a olhar para os bytes (`RIFF`/`WEBP`), não só para o estado e o cabeçalho.
