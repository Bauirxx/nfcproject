export const companyTexts = {
  // O título e a rota continuam a ser «Empresas»: renomear a secção para «Clientes» mexe na navegação,
  // no URL `/painel/empresas` e na documentação, e é uma tarefa editorial à parte.
  title: 'Empresas',
  description: 'Faça a gestão das empresas e dos clientes particulares da plataforma.',
  open: 'Editar',
  columns: {
    name: 'Empresa',
    kind: 'Tipo',
    contact: 'Email de contacto',
    cards: 'Cartões',
    members: 'Membros',
    created: 'Criada',
    status: 'Estado',
    actions: 'Ações',
  },
  /** Empresa ou cliente particular (T-BE-24). */
  kind: {
    company: 'Empresa',
    individual: 'Particular',
  },
  status: {
    active: 'Ativa',
    inactive: 'Inativa',
  },
  /** Serviços contratados (T-BE-25). Os nomes são do produto, não do nome técnico do serviço. */
  services: {
    profiles: 'Perfis digitais',
    cards: 'Cartões NFC',
    contact_sharing: 'Envio de contacto',
    analytics: 'Estatísticas',
    themes: 'Personalização',
  },
  servicesHints: {
    profiles: 'Criar e editar os perfis que os cartões mostram.',
    cards: 'Gerir os cartões, os estados e a ligação ao perfil.',
    contact_sharing: 'Enviar o contacto de um perfil por email, WhatsApp ou SMS.',
    analytics: 'Ver as visitas, os cliques e as transferências dos cartões.',
    themes: 'Mudar as cores, o modelo e o logótipo da página pública.',
  },
  statusChange: {
    deactivateButton: 'Desativar',
    activateButton: 'Reativar',
    deactivateTitle: 'Desativar esta empresa?',
    deactivateDescription:
      'Enquanto estiver inativa, nenhum membro consegue iniciar sessão, e os cartões respondem com a página neutra 404. Pode reativar a qualquer momento — os dados ficam preservados.',
    deactivateConfirm: 'Desativar',
    activateTitle: 'Reativar esta empresa?',
    activateDescription:
      'Os membros voltam a conseguir iniciar sessão e os cartões voltam a responder.',
    activateConfirm: 'Reativar',
    deactivated: 'Empresa desativada.',
    activated: 'Empresa reativada.',
  },
  empty: {
    title: 'Ainda não há empresas',
    description: 'Crie a primeira empresa e convide o seu administrador.',
  },
  resetAdminMfa: {
    button: 'Repor MFA de um administrador',
    title: 'Repor o MFA de um administrador',
    description:
      'Indique o email do administrador da empresa. Só funciona para o papel Administrador: os outros membros são repostos pelo administrador da sua empresa.',
    emailLabel: 'Email do administrador',
    warning:
      'A verificação em dois passos é apagada e todas as sessões abertas terminam. A pessoa terá de a configurar de novo no próximo início de sessão.',
    submit: 'Repor MFA',
    done: 'Verificação em dois passos reposta.',
    notFound: 'Não há nenhum administrador de empresa com este email.',
  },
  create: {
    button: 'Nova empresa',
    title: 'Nova empresa',
    submit: 'Criar empresa',
    created: 'Empresa criada. O administrador recebeu um convite.',
  },
  kindChange: {
    toIndividualBlocked: 'Esta empresa tem mais do que um membro: não pode passar a particular.',
  },
  edit: {
    title: 'Editar empresa',
    submit: 'Guardar alterações',
    saved: 'Empresa guardada.',
    back: 'Voltar às empresas',
  },
  fields: {
    kind: 'Tipo de cliente',
    services: 'Serviços contratados',
    servicesHint:
      'Só aparece ao cliente o que estiver contratado. Tirar um serviço não apaga dados nem desliga cartões já em circulação — esconde a secção e recusa as operações desse serviço.',
    kindCompany: 'Empresa',
    kindIndividual: 'Particular',
    kindHint: 'Um particular é uma organização de um: tem um único membro, que é o próprio.',
    name: 'Nome da empresa',
    nameIndividual: 'Nome do cliente',
    contactEmail: 'Email de contacto',
    adminEmail: 'Email do administrador',
    adminEmailHint: 'Recebe um convite para gerir a empresa. O registo é só por convite.',
    adminEmailIndividualHint: 'Num particular o convite vai para o email de contacto: é a própria pessoa que gere a sua organização.',
    brand: 'Identidade visual',
    primaryColor: 'Cor principal',
    accentColor: 'Cor de destaque',
    logo: 'Logótipo',
    logoHint: 'JPEG, PNG ou WebP até 2 MB.',
    logoNone: 'Sem logótipo',
    logoChoose: 'Escolher logótipo',
    logoChange: 'Alterar logótipo',
    logoRemove: 'Remover logótipo',
  },
  uploadFailed: 'Não foi possível enviar o logótipo. Tente novamente.',
} as const;
