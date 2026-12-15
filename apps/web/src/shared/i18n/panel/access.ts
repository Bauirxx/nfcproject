// Acesso delegado aos dados privados de uma organização (T-BE-27, ADR-0036).
export const accessTexts = {
  title: 'Acessos',
  description: 'Quem teve acesso aos dados privados de um cliente, com que motivo e até quando.',
  /** Visto do lado do cliente, a página responde a outra pergunta — daí o segundo texto. */
  clientDescription: 'Acessos da plataforma aos seus dados privados. Cada um tem motivo, autor e prazo.',
  empty: {
    title: 'Não há acessos delegados',
    description:
      'Por omissão, a plataforma não lê os perfis nem os envios de contacto de nenhum cliente. Um acesso só existe quando é concedido, com motivo e prazo.',
  },
  columns: {
    company: 'Cliente',
    grantee: 'Quem acede',
    reason: 'Motivo',
    expires: 'Válido até',
    createdBy: 'Concedido por',
    status: 'Estado',
    actions: 'Ações',
  },
  status: {
    active: 'Ativo',
    revoked: 'Revogado',
    expired: 'Expirado',
  },
  create: {
    button: 'Conceder acesso',
    title: 'Conceder acesso aos dados de um cliente',
    description:
      'O acesso abrange os perfis e os envios de contacto desse cliente, expira sozinho e fica na auditoria dele.',
    company: 'Cliente',
    companyPlaceholder: 'Escolha o cliente',
    reason: 'Motivo',
    reasonHint: 'Diga para que precisa do acesso. No mínimo 10 caracteres; o cliente vê este texto.',
    hours: 'Validade',
    hoursHint: 'No máximo 7 dias.',
    submit: 'Conceder',
    created: 'Acesso concedido.',
  },
  hours: {
    h1: '1 hora',
    h4: '4 horas',
    h24: '24 horas',
    h72: '3 dias',
    h168: '7 dias',
  },
  revoke: {
    button: 'Revogar',
    title: 'Revogar este acesso?',
    description: 'O acesso termina já. A delegação fica no histórico e na auditoria.',
    confirm: 'Revogar',
    revoked: 'Acesso revogado.',
  },
};
