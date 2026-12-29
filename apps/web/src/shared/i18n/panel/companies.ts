export const companyTexts = {
  // A secção chama-se «Clientes» porque um cliente tanto pode ser uma empresa como um particular
  // (T-BE-24). A tabela continua a ser `app.companies` e a API continua em `/api/companies`:
  // o nome técnico não muda, só o que o utilizador lê.
  title: 'Clientes',
  description: 'Faça a gestão dos clientes da plataforma: empresas e particulares.',
  open: 'Editar',
  columns: {
    name: 'Cliente',
    kind: 'Tipo',
    contact: 'Email de contacto',
    cards: 'Cartões',
    members: 'Membros',
    created: 'Criado',
    status: 'Estado',
    actions: 'Ações',
  },
  /** Empresa ou cliente particular (T-BE-24). */
  kind: {
    company: 'Empresa',
    individual: 'Particular',
  },
  status: {
    active: 'Ativo',
    inactive: 'Inativo',
  },
  /** Serviços contratados (T-BE-25). Os nomes são do produto, não do nome técnico do serviço. */
  services: {
    profiles: 'Perfis digitais',
    cards: 'Cartões NFC',
    contact_sharing: 'Envio de contacto',
    analytics: 'Estatísticas',
    themes: 'Personalização',
    leads: 'Captação de contactos',
    custom_domain: 'Domínio próprio',
  },
  servicesHints: {
    profiles: 'Criar e editar os perfis que os cartões mostram.',
    cards: 'Gerir os cartões, os estados e a ligação ao perfil.',
    contact_sharing: 'Enviar o contacto de um perfil por email, WhatsApp ou SMS.',
    analytics: 'Ver as visitas, os cliques e as transferências dos cartões.',
    themes: 'Mudar as cores, o modelo e o logótipo da página pública.',
    leads: 'Receber contactos deixados por visitantes no formulário da página pública.',
    custom_domain: 'Servir a página de um perfil também num domínio do cliente.',
  },
  statusChange: {
    deactivateButton: 'Desativar',
    activateButton: 'Reativar',
    deactivateTitle: 'Desativar este cliente?',
    deactivateDescription:
      'Enquanto estiver inativo, nenhum membro consegue iniciar sessão, e os cartões respondem com a página neutra 404. Pode reativar a qualquer momento — os dados ficam preservados.',
    deactivateConfirm: 'Desativar',
    activateTitle: 'Reativar este cliente?',
    activateDescription:
      'Os membros voltam a conseguir iniciar sessão e os cartões voltam a responder.',
    activateConfirm: 'Reativar',
    deactivated: 'Cliente desativado.',
    activated: 'Cliente reativado.',
  },
  empty: {
    title: 'Ainda não há clientes',
    description: 'Crie o primeiro cliente e convide o seu administrador.',
  },
  resendAdminInvite: {
    action: 'Reenviar convite',
    done: (sent: number) => (sent === 1 ? 'Convite reenviado.' : `${sent} convites reenviados.`),
  },
  resetAdminMfa: {
    button: 'Repor MFA de um administrador',
    title: 'Repor o MFA de um administrador',
    description:
      'Indique o email do administrador do cliente. Só funciona para o papel Administrador: os outros membros são repostos pelo administrador da sua organização.',
    emailLabel: 'Email do administrador',
    warning:
      'A verificação em dois passos é apagada e todas as sessões abertas terminam. A pessoa terá de a configurar de novo no próximo início de sessão.',
    submit: 'Repor MFA',
    done: 'Verificação em dois passos reposta.',
    notFound: 'Não há nenhum administrador com este email.',
  },
  create: {
    button: 'Novo cliente',
    title: 'Novo cliente',
    submit: 'Criar cliente',
    created: 'Cliente criado. O administrador recebeu um convite.',
  },
  kindChange: {
    toIndividualBlocked: 'Este cliente tem mais do que um membro: não pode passar a particular.',
  },
  edit: {
    title: 'Editar cliente',
    submit: 'Guardar alterações',
    saved: 'Cliente guardado.',
    back: 'Voltar aos clientes',
  },
  fields: {
    kind: 'Tipo de cliente',
    services: 'Serviços contratados',
    servicesHint:
      'Só aparece ao cliente o que estiver contratado. Tirar um serviço não apaga dados nem desliga cartões já em circulação — esconde a secção e recusa as operações desse serviço.',
    kindCompany: 'Empresa',
    kindIndividual: 'Particular',
    kindHint: 'Um particular é uma organização de um: tem um único membro, que é o próprio.',
    name: 'Nome do cliente',
    contactEmail: 'Email de contacto',
    adminEmail: 'Email do administrador',
    adminEmailHint: 'Recebe um convite para gerir o cliente. O registo é só por convite.',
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
