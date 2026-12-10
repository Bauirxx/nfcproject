// Espelho de uma conta em `app.users`, para o stack local (ADR-0027 fase B, ADR-0029).
//
// PORQUÊ: desde a migração 0007, o papel e a empresa da sessão saem de `app.users` e não do `app_metadata`
// do Supabase Auth. Uma conta criada só pela rota de administração do Auth não tem linha no espelho, e o
// `SessionService` recusa-lhe a sessão — fica trancada fora, sem erro visível no login (401 genérico).
//
// A migração 0006 preencheu o espelho uma vez, para as contas que já existiam; não é um gatilho. Na
// aplicação, quem escreve o espelho é o convite (`MembersService.invite`), que é o caminho normal. Mas a
// primeira conta da plataforma e as contas de verificação não passam pelo convite — não há quem as convide —
// e por isso precisam de escrever o espelho elas próprias. É o que esta função faz.
//
// Só serve o stack local: fala com o PostgreSQL do `docker compose` como `postgres`. Em produção o espelho
// é escrito pela API, com o papel `app_backend` e os privilégios mínimos (regra 3).
import { spawnSync } from 'node:child_process';

const SQL = `
insert into app.users (id, name, email, role, company_id, status)
values (:'id', nullif(:'nome', ''), :'email', :'papel', nullif(:'empresa', ''), 'active')
on conflict (id) do update set
  name       = excluded.name,
  email      = excluded.email,
  role       = excluded.role,
  company_id = excluded.company_id,
  status     = 'active';
`;

/**
 * Cria ou atualiza a linha de `app.users` de uma conta que já existe no Supabase Auth.
 *
 * Os valores vão como variáveis do psql e são usados na forma `:'nome'`, que o psql escreve como literal
 * com escape — nada é interpolado na string do SQL. O SQL vai pela entrada padrão e não por `-c`, porque
 * com `-c` o psql entrega a string ao servidor sem a processar e as variáveis não são substituídas
 * (verificado: `select :'x'` com `-c` dá erro de sintaxe).
 *
 * @param {{ id: string, email: string, nome?: string | null, papel: string, empresa?: string | null }} conta
 */
export function espelhar(conta) {
  const resultado = spawnSync(
    'docker',
    [
      'compose', '--env-file', '.docker/env', 'exec', '-T', 'db',
      'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q',
      '-v', `id=${conta.id}`,
      '-v', `nome=${conta.nome ?? ''}`,
      '-v', `email=${conta.email}`,
      '-v', `papel=${conta.papel}`,
      '-v', `empresa=${conta.empresa ?? ''}`,
    ],
    { encoding: 'utf8', input: SQL },
  );
  if (resultado.status !== 0) {
    const detalhe = `${resultado.stderr ?? ''}${resultado.stdout ?? ''}`.trim().slice(0, 300);
    throw new Error(`não foi possível espelhar ${conta.email} em app.users: ${detalhe || 'psql falhou'}`);
  }
}
