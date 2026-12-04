# Cópias de segurança e restauro

Decisão e exceção à regra 11 no [ADR-0022](adr/0022-copias-de-seguranca-plano-free.md).

**Atenção:** no plano Free, o Supabase **não faz cópias automáticas** e não tem PITR. Até haver um fornecedor e um plano pago, a única cópia é a que o dono faz com o script abaixo.

## 1. Preparar (uma vez por máquina)

Existem dois pares de scripts com o mesmo comportamento e o mesmo formato de ficheiro, por isso **uma cópia feita num sistema restaura-se no outro**:

| Sistema | Cópia | Restauro |
|---|---|---|
| Windows (PowerShell) | `scripts/backup/backup-db.ps1` | `scripts/backup/restore-db.ps1` |
| macOS e Linux (bash) | `scripts/backup/backup-db.sh` | `scripts/backup/restore-db.sh` |

### Ferramentas

**Windows:**

1. **Instale o PostgreSQL 17 command line tools**, pelo instalador oficial em postgresql.org > Download > Windows. No instalador marque só *Command Line Tools*, sem servidor. Confirme que funciona:
   ```powershell
   pg_dump --version   # 17.x ou superior
   ```
   Se o `pg_dump` não ficar no PATH, use `-PgBin 'C:\Program Files\PostgreSQL\17\bin'` nos scripts.
2. **O gpg** já vem com o Git para Windows. Os scripts usam `C:\Program Files\Git\usr\bin\gpg.exe`.

**macOS** (com o [Homebrew](https://brew.sh)):

```bash
brew install gnupg postgresql@17
```

O `postgresql@17` é keg-only: acrescente `/opt/homebrew/opt/postgresql@17/bin` ao PATH (no `~/.zshrc`) ou passe `--pg-bin` aos scripts. **Não inicie o servidor local** (`brew services start` não é preciso): só são usados o `pg_dump` e o `pg_restore`. Confirme com `pg_dump --version`.

**Linux:** instale o `postgresql-client-17` (ou superior) e o `gnupg` da distribuição.

### Ligação e frase-passe (igual em todos os sistemas)

3. **URL de ligação, sem a palavra-passe.** No Supabase, abra **Connect > Session pooler**. O utilizador é `postgres.<ref>`. Copie o URL e **retire** a palavra-passe (`:[YOUR-PASSWORD]`), para ficar assim:
   ```
   postgresql://postgres.ughsgiqolymjyzdjkpks@aws-0-eu-west-1.pooler.supabase.com:5432/postgres
   ```
   A palavra-passe da base de dados é pedida pelo script. Se não a souber, pode redefini-la em **Database > Settings**; isto não afeta o `app_backend`.
4. **Escolha uma frase-passe forte para as cópias** e guarde-a num gestor de palavras-passe. **Sem ela, nenhuma cópia se recupera.** Use sempre a mesma.

## 2. Fazer uma cópia

Corra a partir da raiz do repositório.

**Windows:**

```powershell
.\scripts\backup\backup-db.ps1 -DbUrl 'postgresql://postgres.<ref>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
```

**macOS e Linux:**

```bash
./scripts/backup/backup-db.sh --db-url 'postgresql://postgres.<ref>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
```

Opções do `.sh`: `--out-dir` (por omissão `~/nfc-backups`), `--pg-bin`, `--gpg`, `--keep-days` e `--help`.

- **O que acontece:** o script pede a palavra-passe da base de dados (não aparece no ecrã) e o gpg pede a frase-passe da cópia, duas vezes. A cópia cifrada fica em `%USERPROFILE%\nfc-backups\` (Windows) ou `~/nfc-backups/` (macOS e Linux), com o nome `nfc-business-AAAAMMDD-HHMM.dump.gpg` e o `.sha256` ao lado. Nos sistemas Unix o ficheiro fica só legível pelo dono (permissões 600).
- **Para fora deste PC:** copie os dois ficheiros para um **disco externo ou outra máquina**. É isto que protege contra perder o projeto ou a conta Supabase.
- **Retenção:** as cópias com mais de 35 dias são apagadas automaticamente da pasta `nfc-backups`, mas não do disco externo.

**Quando fazer uma cópia:**
- **pelo menos uma vez por semana**;
- **sempre antes** de aplicar uma migração;
- antes de importar dados em massa.

**O que está na cópia:**
- schema `app`: empresas, membros, perfis, cartões, envios, estatísticas, auditoria e uploads;
- schema `auth`: contas, palavras-passe cifradas pelo Supabase e fatores de MFA.

**O que NÃO está:** as imagens do bucket `public-images` (fotografias e logótipos). Se se perderem, os perfis ficam sem imagem e voltam a ser carregados na interface.

## 3. Teste de restauro mensal

O teste faz-se **num projeto Supabase separado**, nunca em produção. O plano Free permite um segundo projeto gratuito.

1. **Criar o projeto de teste.** No Supabase, crie o projeto `nfc-restore-test`, na mesma região.
2. **Aplicar as migrações.** No SQL Editor desse projeto, aplique as migrações de `supabase/migrations`, por ordem (0001 a 0004 e as seguintes). Elas criam o schema, os papéis, as permissões e o RLS.
3. **Restaurar a cópia mais recente.** Windows:
   ```powershell
   .\scripts\backup\restore-db.ps1 -Backup "$HOME\nfc-backups\nfc-business-AAAAMMDD-HHMM.dump.gpg" `
     -DbUrl 'postgresql://postgres.<ref-de-teste>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
   ```
   macOS e Linux:
   ```bash
   ./scripts/backup/restore-db.sh --backup "$HOME/nfc-backups/nfc-business-AAAAMMDD-HHMM.dump.gpg" \
     --db-url 'postgresql://postgres.<ref-de-teste>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
   ```
   - O script verifica o SHA-256 e decifra para uma pasta temporária.
   - Restaura primeiro `auth` e depois `app`, e apaga o ficheiro decifrado no fim.
   - Recusa o projeto de produção.
4. **Comparar com a produção** (secção 4).
5. **Registar o teste** em `PROJECT_STATE.md`: data, cópia usada, resultado e contagens.
6. **Limpar.** Pode apagar os dados do projeto de teste ou mantê-lo para o próximo mês.

## 4. Verificação depois do restauro

Corra a mesma consulta nos dois projetos (produção e teste) e compare:

```sql
select 'companies' t, count(*) from app.companies
union all select 'profiles', count(*) from app.profiles
union all select 'cards', count(*) from app.cards
union all select 'contact_shares', count(*) from app.contact_shares
union all select 'audit_logs', count(*) from app.audit_logs
union all select 'auth.users', count(*) from auth.users;
```

As contagens devem coincidir com as da produção no momento da cópia.

## 5. Num incidente real (perda de dados em produção)

1. **Pare as escritas.** No Render, suspenda o serviço do backend. A página pública fica indisponível e mostra o 404 neutro.
2. **Escolha a cópia** mais recente anterior ao problema.
3. **Ensaie primeiro** o restauro dessa cópia no projeto de teste (secção 3).
4. **Restaure em produção.** Esvazie as tabelas afetadas e corra o `restore-db.ps1` com `-AllowProduction` (ou o `restore-db.sh` com `--allow-production`). Se a perda for total, use um projeto novo com as migrações aplicadas e atualize o `DATABASE_URL` e as chaves no Render.
5. **Registe o incidente** em `audit_logs` e no plano de resposta a incidentes. Os dados criados entre a cópia e o incidente perdem-se.

## 6. Verificar os scripts (macOS e Linux)

```bash
./scripts/backup/test-backup-scripts.sh
```

Corre 17 testes **sem tocar na base de dados**: usa um `pg_dump` e um `pg_restore` falsos e o gpg verdadeiro. Verifica que o script recusa uma palavra-passe no URL, recusa um `pg_dump` anterior ao 17, deteta a falha do `pg_dump` a meio do pipe sem deixar ficheiros atrás, recusa uma cópia vazia, cifra mesmo em AES-256, não abre com a frase-passe errada, deixa a cópia só legível pelo dono, grava o SHA-256 certo, aplica a retenção, e que o restauro recusa o projeto de produção, recusa um SHA-256 diferente e não deixa a cópia decifrada no disco.

Deve terminar com `17 testes OK, 0 falhados`. Corra-o depois de mexer nos scripts.

## 7. Problemas comuns

**`gpg: problem with the agent: Inappropriate ioctl for device`** ou **`Screen or window too small`** (macOS)

O gpg não conseguiu pedir a frase-passe. A primeira mensagem é o gpg-agent sem saber qual é o terminal; a segunda é o `pinentry-curses`, que no macOS é frágil e recusa-se a desenhar em muitos terminais.

**No Mac do dono isto já está resolvido** (2026-11-20), de duas formas:

1. os scripts definem o `GPG_TTY` sozinhos, e ele está também no `~/.zshrc`:
   ```bash
   if [ -t 0 ]; then GPG_TTY=$(tty); export GPG_TTY; fi
   ```
2. a frase-passe é pedida numa **janela gráfica**, com o `pinentry-mac`, que não depende do terminal:
   ```bash
   brew install pinentry-mac
   printf 'pinentry-program /opt/homebrew/bin/pinentry-mac\n' >> ~/.gnupg/gpg-agent.conf
   defaults write org.gpgtools.common DisableKeychain -bool yes   # não guardar a frase-passe no Keychain
   gpgconf --kill gpg-agent
   ```
   O `DisableKeychain` é deliberado: se a frase-passe ficasse no Keychain, quem tivesse a sessão do Mac aberta decifrava as cópias.

Numa sessão sem ambiente gráfico (por SSH, por exemplo) o `pinentry-mac` não funciona: aí comente a linha `pinentry-program` e use o `pinentry-tty`.

**`FATAL: password authentication failed for user "postgres"`**

A palavra-passe pedida pelo script é a **da base de dados** (utilizador `postgres`), que **não é** a do `app_backend` nem a da sua conta Supabase. Encontra-a, ou redefine-a, em **Supabase > Database > Settings > Database password**. Redefini-la **não afeta** o `app_backend` nem o backend em produção.

O script testa a ligação antes de começar, por isso este erro aparece sozinho, antes de lhe pedir a frase-passe da cópia.
