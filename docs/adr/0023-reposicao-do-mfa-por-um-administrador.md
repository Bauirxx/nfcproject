# ADR-0023: Reposição do MFA por um administrador

- Estado: Aceite (decisão do dono do produto, 2026-11-20)
- Data: 2026-11-20
- Relacionados: ADR-0016 (MFA sem códigos de recuperação, que deixou isto pendente), ADR-0017 (service_role isolada), ADR-0011 (Supabase Auth); CLAUDE.md, regras 1, 2 e 3

## Contexto

O ADR-0016 decidiu não ter códigos de recuperação na v1: quem perde a aplicação de autenticação pede a um administrador que reponha o MFA. Esse endpoint nunca foi feito, por isso a reposição só era possível no painel do Supabase, pelo dono da plataforma. Era também a única ação do cenário 5.2 do plano de incidentes (conta comprometida) que não existia no produto.

Duas restrições moldaram a decisão:

- apagar o fator de **outro** utilizador exige a API de administração do Supabase, ligada à `service_role` (regra 3), que só o `SupabaseAdminService` pode tocar (ADR-0017);
- o `platform_admin` não pertence a nenhuma empresa e não tem (nem deve ter) acesso às listas de membros das empresas clientes, que são dados pessoais de terceiros.

## Decisão

1. **Dois âmbitos, duas permissões.** `members.resetMfa` (company_admin) e `companies.resetAdminMfa` (platform_admin). Nenhum papel tem as duas: os âmbitos são diferentes e a matriz deve mostrá-lo.

2. **O company_admin repõe o MFA dos membros da sua empresa**, em `POST /api/members/:id/mfa-reset`, no ecrã de Membros, com confirmação. A posse é verificada por `id` + `company_id` da sessão, além da RLS: um membro de outra empresa dá 404. **O próprio não se repõe** (`cannot_change_self`): quem perde o segundo fator não pode ser quem o repõe.

3. **O platform_admin repõe o MFA dos administradores de empresa por email**, em `POST /api/members/admin-mfa-reset`, num diálogo na página de Empresas. Vai por email, e não por uma lista, precisamente para o platform_admin **não** passar a ver os nomes e emails dos membros das empresas clientes: só age sobre um endereço que já conhece, porque a pessoa lhe pediu ajuda. Só o papel `company_admin` é alvo; para os outros papéis é o administrador da empresa que repõe. Um email desconhecido e um email de outro papel dão a **mesma** resposta (404), para o endpoint não servir de oráculo de papéis.

4. **O que a reposição faz.** Apaga todos os fatores **verificados** com `auth.admin.mfa.deleteFactor`. O Supabase, ao apagar um fator verificado, termina todas as sessões ativas do utilizador — não é preciso (nem possível, com a API disponível) terminá-las à parte. Além disso, um papel que exige MFA fica com `mfaSetupRequired` e o guard global só o deixa configurar o MFA de novo. Sem nenhum fator verificado não há nada a repor: 409 `mfa_not_enabled`, mostrado onde a ação foi pedida.

5. **Rasto.** Cada reposição grava `member.mfa_reset` em `audit_logs`, com o autor e o email do alvo.

6. **A `service_role` continua confinada** ao `SupabaseAdminService`, que ganhou só `listMfaFactors` e `deleteMfaFactor`.

## Alternativas

- **Lista de membros por empresa para o platform_admin** (um seletor de empresa no ecrã de Membros, como nas Estatísticas). Rejeitada: dava-lhe acesso permanente a dados pessoais de todas as empresas para resolver um caso raro, e obrigava a mexer no `GET /api/members`, nas permissões e no guard da rota.
- **Só o company_admin repor, mantendo o platform_admin no painel do Supabase.** Rejeitada: deixava o caso que mais interessa — o administrador único de uma empresa que perde o telemóvel — a depender do painel do Supabase e da `service_role` em mãos humanas.
- **Códigos de recuperação.** Já rejeitada no ADR-0016 (o MFA do Supabase não os tem).
- **Terminar as sessões com uma consulta a `auth.sessions`.** Rejeitada: o `app_backend` não tem (nem deve ter) acesso ao schema `auth`, e o `deleteFactor` já o faz.

## Consequências

- **Elevação de privilégio (STRIDE E), o risco principal:** uma conta de administrador comprometida pode repor o MFA de outra pessoa e, com a recuperação de palavra-passe, tomar-lhe a conta. Mitigação: a ação exige sessão com MFA verificado (o guard obriga), fica em `audit_logs`, e o atacante não ganha a palavra-passe. Não acrescenta superfície real ao platform_admin, que já pode fazer tudo isto no painel do Supabase; acrescenta-a ao company_admin, e é por isso que a ação é auditada e nunca se aplica ao próprio.
- **Divulgação de informação (STRIDE I):** o endpoint por email confirma, a quem já é platform_admin, se um email é de um administrador de empresa. Aceite: é o operador da plataforma, e o 404 comum a «não existe» e «outro papel» limita o que se aprende.
- O `deleteFactor` da API de administração do Supabase está marcado como `@experimental` no `@supabase/supabase-js` 2.119. Se mudar, muda num sítio só (`SupabaseAdminService`).
- O MFA do alvo não aparece na lista de membros (viria do Supabase Auth, uma chamada por membro), por isso a ação está sempre disponível e o 409 explica quando não havia nada a repor. Fica desativada para convites pendentes, que ainda não têm conta configurada.
- A lista de ações de `app.audit_logs` é fechada por uma restrição `check` na base de dados (migração 0002), por isso a ação nova obrigou à **migração 0005**. Sem ela a reposição funcionaria mas ficaria sem rasto, porque o `AuditService` só regista a falha no log. Qualquer ação nova de auditoria exige a mesma migração.
- O cenário 5.2 do plano de incidentes passa a apontar para o produto em vez do painel do Supabase. A reposição do MFA do **próprio platform_admin** continua a fazer-se no painel do Supabase: é o único papel sem ninguém acima.
