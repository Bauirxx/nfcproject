#!/bin/sh
# Corre uma única vez, quando o volume da base de dados é criado (entrypoint do postgres).
#
# Cria o que o Supabase traz de fábrica e que as migrações e o GoTrue esperam encontrar: os papéis
# `anon`, `authenticated` e `service_role`, o `app_backend` da aplicação e o `supabase_auth_admin` do
# GoTrue, mais o schema `auth` (que o GoTrue depois povoa com as suas tabelas).
#
# As passwords vêm do ambiente, geradas por máquina em `scripts/docker-local.sh` e guardadas em
# `.docker/env`, que está no .gitignore (CLAUDE.md, regra 9: nenhum segredo no repositório).
#
# O `app_backend` fica como em produção: pode entrar, e mais nada. Sem BYPASSRLS, sem SUPERUSER,
# sem CREATEDB e sem CREATEROLE — é o papel que a RLS tem de filtrar (regra 3). O teste de
# integração `isolation.integration.test.ts` e o `scripts/test-migrations.sh` verificam isso.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_backend_password="$APP_BACKEND_PASSWORD" \
  -v auth_admin_password="$AUTH_ADMIN_PASSWORD" <<'SQL'
create extension if not exists pgcrypto;
create extension if not exists "uuid-ossp";

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'app_backend') then
    create role app_backend login nosuperuser nocreatedb nocreaterole nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    create role supabase_auth_admin login nosuperuser nocreatedb createrole noinherit;
  end if;
end $$;
SQL

# Fora do bloco `do $$`: o psql não substitui variáveis dentro de dollar-quoting.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_backend_password="$APP_BACKEND_PASSWORD" \
  -v auth_admin_password="$AUTH_ADMIN_PASSWORD" <<'SQL'
alter role app_backend         with password :'app_backend_password';
alter role supabase_auth_admin with password :'auth_admin_password';

-- O GoTrue cria as suas tabelas aqui. O schema é dele; as nossas migrações só leem `auth.users`.
create schema if not exists auth authorization supabase_auth_admin;
grant usage, create on schema auth to supabase_auth_admin;
grant all on all tables    in schema auth to supabase_auth_admin;
grant all on all sequences in schema auth to supabase_auth_admin;
alter default privileges for role supabase_auth_admin in schema auth
  grant all on tables to supabase_auth_admin;

-- O `app_backend` NÃO recebe nada sobre o schema `auth`: há um teste de integração a confirmar que
-- não o alcança. O espelho `app.users` é preenchido pela migração 0006, que corre como superutilizador.

-- Substituto mínimo de `storage.buckets`, o mesmo que `scripts/lib/postgres-temporario.sh` cria. O
-- serviço de Storage não faz parte do stack local (ADR-0029), mas a migração 0003 registra aqui os
-- buckets: sem a tabela, as migrações param. Tem só as colunas que a 0003 escreve — se uma migração
-- passar a depender de outra coisa do Storage, falha aqui, que é onde deve falhar.
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
SQL

echo 'Papéis e schema auth criados.'
