# Emails e links do Supabase Auth

Os emails de convite, recuperação e confirmação **não saem do Resend**: saem do Supabase Auth. O backend
só lhe diz para onde o destinatário deve voltar; o resto — o texto, o remetente e o link — é configuração
no painel do Supabase.

Por isso nada do que está aqui se resolve com código. É tudo no painel, e só o dono lhe tem acesso.

## 1. O link do convite leva para `localhost`

**Sintoma.** O convidado abre o email, carrega no botão e aterra em `http://localhost:3000`, que no
computador dele não é coisa nenhuma.

**O que não é.** Não é o backend. O backend monta o endereço a partir de `PUBLIC_APP_URL` e envia-o no
`redirectTo` (`apps/api/src/members/members.service.ts`). Verificado em produção a 2026-12-29:
`PUBLIC_APP_URL` é exatamente `https://nfcproject-zeta.vercel.app` — um pedido com essa origem é aceite e
um com qualquer outra leva `origin_invalid`, o que só acontece se o valor estiver certo.

**O que é.** O Supabase só honra o `redirectTo` se o endereço estiver na lista de permitidos. Quando não
está, ignora-o em silêncio e usa o **Site URL**, cujo valor por omissão é `http://localhost:3000`.

**Correção.** Painel do Supabase → **Authentication → URL Configuration**:

| Campo | Valor |
| --- | --- |
| **Site URL** | `https://nfcproject-zeta.vercel.app` |
| **Redirect URLs** | `https://nfcproject-zeta.vercel.app/**` |

O `/**` cobre `/convite`, `/definir-password` e o que vier a seguir, sem ter de voltar lá por cada rota.

**Quando houver domínio próprio**, estes dois campos mudam ao mesmo tempo que o `PUBLIC_APP_URL` do
Render. Se mudar um e esquecer o outro, os convites voltam a partir — e partem em silêncio, que é o pior
modo de partir.

## 2. Os emails não são personalizados

Os textos por omissão do Supabase são em inglês, genéricos, e assinados pelo Supabase. Mudam-se em
**Authentication → Email Templates**. Cada modelo é HTML com variáveis entre `{{ }}`; a que interessa é
`{{ .ConfirmationURL }}`, o link de uso único.

Os modelos abaixo não têm imagens de propósito. Quase todos os clientes de email bloqueiam imagens por
omissão, e um logótipo que não carrega deixa um retângulo partido no cimo da mensagem — fica pior do que
não ter nenhum. Tipografia e uma linha de cor fazem o mesmo trabalho e chegam sempre.

### Convite (*Invite user*)

Assunto: `Convite para o NFC Business`

```html
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#1a1a1a">
  <div style="border-top:3px solid #2b8fc9;padding-top:24px">
    <h1 style="font-size:20px;margin:0 0 16px">Foi convidado para o NFC Business</h1>
    <p style="font-size:15px;line-height:1.6;margin:0 0 16px">
      Foi criada uma conta para si na plataforma de cartões de visita digitais.
      Para começar, defina a sua palavra-passe.
    </p>
    <p style="margin:28px 0">
      <a href="{{ .ConfirmationURL }}"
         style="background:#2b8fc9;color:#fff;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;display:inline-block">
        Definir a minha palavra-passe
      </a>
    </p>
    <p style="font-size:13px;line-height:1.6;color:#6b7280;margin:0 0 8px">
      O link é de uso único e expira. Se não funcionar, peça um convite novo a quem o convidou.
    </p>
    <p style="font-size:13px;line-height:1.6;color:#6b7280;margin:0">
      Se não estava à espera deste convite, ignore esta mensagem — sem carregar no link, nada acontece.
    </p>
  </div>
</div>
```

### Recuperação de palavra-passe (*Reset password*)

Assunto: `Recuperar a palavra-passe do NFC Business`

```html
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#1a1a1a">
  <div style="border-top:3px solid #2b8fc9;padding-top:24px">
    <h1 style="font-size:20px;margin:0 0 16px">Recuperar a sua palavra-passe</h1>
    <p style="font-size:15px;line-height:1.6;margin:0 0 16px">
      Recebemos um pedido para definir uma palavra-passe nova na sua conta.
    </p>
    <p style="margin:28px 0">
      <a href="{{ .ConfirmationURL }}"
         style="background:#2b8fc9;color:#fff;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;display:inline-block">
        Definir palavra-passe nova
      </a>
    </p>
    <p style="font-size:13px;line-height:1.6;color:#6b7280;margin:0 0 8px">
      O link vale uma hora e só pode ser usado uma vez. Ao usá-lo, todas as sessões abertas terminam.
    </p>
    <p style="font-size:13px;line-height:1.6;color:#6b7280;margin:0">
      Se não foi você que pediu, ignore esta mensagem: a palavra-passe atual continua a valer.
    </p>
  </div>
</div>
```

## 3. Usar o Resend para enviar estes emails

Dá, e fica melhor: o remetente passa a ser o seu domínio em vez de um endereço do Supabase, e o limite
de envios deixa de ser o do plano gratuito (que é de poucos emails por hora e não serve para operar).

**Painel do Supabase → Project Settings → Authentication → SMTP Settings:**

| Campo | Valor |
| --- | --- |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | a chave de API do Resend |
| Sender email | `nao-responder@<o-seu-dominio>` |
| Sender name | `NFC Business` |

**Mas isto depende do domínio, e não há volta a dar.** Sem um domínio verificado no Resend, com SPF, DKIM
e DMARC publicados, o Resend só entrega no endereço de email da conta Resend. Configurar o SMTP antes
disso não melhora nada: troca um limite por uma recusa.

A ordem é: domínio → verificar no Resend → publicar SPF, DKIM e DMARC → só então apontar o SMTP do
Supabase para cá.

## 5. Reenviar um convite que se perdeu

Desde a T-BE-41 (ADR-0043) não é preciso apagar ninguém para repetir um convite:

- **Lista de membros** (`company_admin`): botão **Reenviar convite**, na linha de quem ainda não aceitou.
- **Lista de clientes** (`platform_admin`): link **Reenviar convite**, que reenvia aos administradores
  daquele cliente que ainda não aceitaram.

Duas coisas a saber antes de usar:

1. **O reenvio não corrige um link errado.** Enquanto o **Site URL** apontar para `localhost`, o convite
   reenviado aterra exatamente no mesmo sítio. Primeiro a secção 1 deste documento, depois o reenvio.
2. **O Supabase não deixa enviar dois emails seguidos para o mesmo endereço** (cerca de um minuto entre
   eles). Nessa altura a interface diz «Já foi enviado um convite para este endereço há pouco tempo» — não
   é um erro da plataforma, é o limite de quem envia. Com o plano gratuito há também um limite por hora,
   que é mais um motivo para a secção 4.
