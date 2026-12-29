import type { MemberRole } from '@nfc-business/shared/constants';

export const memberRoleLabels: Record<MemberRole, string> = {
  company_admin: 'Administrador',
  company_editor: 'Editor',
  profile_owner: 'Dono de perfil',
};

export const memberStatusLabels: Record<'active' | 'invited', string> = {
  active: 'Ativo',
  invited: 'Convidado',
};

export const memberTexts = {
  title: 'Membros',
  description: 'Faça a gestão das pessoas com acesso à sua empresa.',
  pending: 'Convite pendente',
  self: '(você)',
  columns: {
    member: 'Membro',
    role: 'Papel',
    status: 'Estado',
    actions: 'Ações',
  },
  empty: {
    title: 'Ainda não há membros',
    description: 'Convide a primeira pessoa para a sua empresa.',
  },
  roleLabel: 'Papel',
  invite: {
    button: 'Convidar membro',
    title: 'Convidar membro',
    submit: 'Enviar convite',
    emailLabel: 'Email',
    roleLabel: 'Papel',
    sent: 'Convite enviado.',
  },
  roleChanged: 'Papel atualizado.',
  resendInvite: {
    action: 'Reenviar convite',
    sent: 'Convite reenviado.',
    hint: 'Só para quem ainda não aceitou o convite.',
  },
  resetMfa: {
    action: 'Repor MFA',
    title: 'Repor a verificação em dois passos?',
    body: (name: string) =>
      `${name} perde a verificação em dois passos e todas as sessões abertas terminam. Terá de a configurar de novo no próximo início de sessão, com a aplicação de autenticação.`,
    confirm: 'Repor MFA',
    done: 'Verificação em dois passos reposta.',
  },
  remove: {
    action: 'Remover',
    title: 'Remover o membro?',
    body: (name: string) => `${name} deixa de ter acesso à empresa. Esta ação não pode ser anulada.`,
    confirm: 'Remover',
    removed: 'Membro removido.',
  },
} as const;
