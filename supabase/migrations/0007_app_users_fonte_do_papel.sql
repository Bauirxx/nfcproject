-- NFC Business: migração 0007 (fase B do ADR-0027 — o papel e a empresa passam a sair de `app.users`).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0006). Pode correr-se mais do que uma vez.
--
-- Fase A (migração 0006) alinhou `app.users` com o `app_metadata`: todas as contas que podem iniciar sessão
-- têm agora linha aqui, e o relatório indica as que precisam de decisão humana. Enquanto esse relatório não
-- vier vazio ou resolvido, NÃO aplicar esta migração: ela ativa o canal pelo qual o backend lê o papel, e
-- uma conta sem linha fica sem sessão.
--
-- O que esta migração acrescenta é UMA política de auto-leitura em `app.users` que deixa o backend ler a
-- linha do próprio utilizador antes de saber a que empresa pertence — é isso que torna possível trocar a
-- fonte do papel para o espelho. O `app.user_id` da sessão é definido na transação pelo `DatabaseService`
-- (`set_config('app.user_id', $1, true)`) a partir do `sub` do token já validado pelo Supabase.
--
-- NÃO há mudanças de schema nem novas tabelas. A política `users_rw` existente continua a permitir ler os
-- restantes membros da própria empresa; a política nova é SELECT-only e só devolve a linha do próprio.
-- Como as políticas RLS são permissivas por omissão, a visibilidade total é a UNIÃO das duas.
--
-- A policy é recriada (`drop policy if exists`) para esta migração se poder correr mais do que uma vez.

drop policy if exists users_self_read on app.users;
create policy users_self_read on app.users for select to app_backend
  using (id = nullif(current_setting('app.user_id', true), '')::uuid);
