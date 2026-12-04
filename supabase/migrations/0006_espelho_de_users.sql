-- NFC Business: migração 0006 (espelho de `app.users`, fase A do ADR-0027).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0005). Pode correr-se mais do que uma vez.
--
-- Hoje o papel e a empresa da sessão vêm do `app_metadata` do Supabase Auth, e `app.users` é um espelho
-- usado pelas listas e pelo RLS (ADR-0027 explica porquê e o que vem depois). O espelho pode estar
-- incompleto — as contas criadas antes de `app.users` existir, ou antes de os convites passarem pelo
-- backend, não entraram lá — e pode divergir, porque mudar o papel escreve em dois sistemas que não
-- partilham transação.
--
-- Esta migração NÃO muda comportamento nenhum: só alinha o espelho com a fonte atual (o `app_metadata`),
-- para que a fase B possa trocar a fonte sem deixar ninguém sem papel — incluindo o platform_admin, que
-- é a conta com que o dono entra na plataforma.
--
-- Corre como `postgres`/`service_role` (precisa de ler `auth.users`); o `app_backend` não tem acesso a
-- `auth` e continua a não ter.
--
-- A Supabase avisa que o esquema de `auth` lhe pertence e pode mudar. Por isso as colunas que não são
-- essenciais são lidas por `to_jsonb(u)->>'...'`, que devolve `null` se a coluna não existir, em vez de
-- fazer a migração falhar. Só `id`, `email` e `raw_app_meta_data` são usados diretamente.

-- 1. As contas com papel válido no `app_metadata` entram no espelho; as que já lá estão ficam alinhadas.
--    O `company_id` só é copiado se a empresa existir de facto (há uma chave estrangeira).
--    `status` e `name` não são tocados nas linhas que já existem: são geridos pelo convite e pelo perfil.
insert into app.users (id, email, role, company_id, status)
select
  u.id,
  lower(u.email),
  u.raw_app_meta_data->>'role',
  case
    when exists (select 1 from app.companies c where c.id = u.raw_app_meta_data->>'company_id')
      then u.raw_app_meta_data->>'company_id'
    else null
  end,
  case when to_jsonb(u)->>'email_confirmed_at' is null then 'invited' else 'active' end
from auth.users u
where u.email is not null
  and to_jsonb(u)->>'deleted_at' is null
  and u.raw_app_meta_data->>'role' in ('platform_admin', 'company_admin', 'company_editor', 'profile_owner')
on conflict (id) do update
  set email      = excluded.email,
      role       = excluded.role,
      company_id = excluded.company_id;

-- 2. Relatório: as contas que precisam de decisão humana.
--    O passo 1 alinha tudo o que pode ser alinhado sozinho, por isso o que aparece aqui é o que fica
--    por resolver — e não é um erro desta migração, é estado que já existia. Vazio é o ideal.
select
  u.email,
  u.raw_app_meta_data->>'role'       as papel_no_auth,
  u.raw_app_meta_data->>'company_id' as empresa_no_auth,
  a.role                             as papel_no_espelho,
  a.company_id                       as empresa_no_espelho,
  case
    when u.raw_app_meta_data->>'role' is null then
      'sem papel: não consegue iniciar sessão (nem agora nem depois da fase B)'
    when u.raw_app_meta_data->>'role' not in
         ('platform_admin', 'company_admin', 'company_editor', 'profile_owner') then
      'papel desconhecido no app_metadata: não consegue iniciar sessão'
    when u.raw_app_meta_data->>'company_id' is not null
         and not exists (select 1 from app.companies c where c.id = u.raw_app_meta_data->>'company_id') then
      'empresa do app_metadata não existe: o espelho ficou sem empresa'
    else
      'papel que precisa de empresa, mas a conta não tem nenhuma'
  end as problema
from auth.users u
left join app.users a on a.id = u.id
where u.email is not null
  and to_jsonb(u)->>'deleted_at' is null
  and (
    -- Não consegue iniciar sessão: o papel não serve.
    coalesce(u.raw_app_meta_data->>'role', '') not in
      ('platform_admin', 'company_admin', 'company_editor', 'profile_owner')
    -- Ou aponta para uma empresa que não existe.
    or (u.raw_app_meta_data->>'company_id' is not null
        and not exists (select 1 from app.companies c where c.id = u.raw_app_meta_data->>'company_id'))
    -- Ou é um papel de empresa sem empresa nenhuma.
    or (u.raw_app_meta_data->>'role' in ('company_admin', 'company_editor', 'profile_owner')
        and a.company_id is null)
  )
order by 1;
