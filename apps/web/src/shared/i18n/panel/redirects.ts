// Modo de redirecionamento do cartão e lista de domínios aprovados (T-BE-29, ADR-0037).

/** Secção «Destino do cartão», na página de um cartão. */
export const destinationTexts = {
  title: 'Destino do cartão',
  description:
    'Por omissão, o cartão mostra a página do perfil. Em alternativa pode encaminhar o visitante para um endereço seu — o chip não é regravado, muda só o que a plataforma responde.',
  modeProfile: 'Mostrar a página do perfil',
  modeRedirect: 'Encaminhar para outro endereço',
  urlLabel: 'Endereço de destino',
  urlPlaceholder: 'https://',
  allowedHint: (domains: string) => `Domínios aceites: ${domains}.`,
  allowedEmpty:
    'Ainda não há nenhum domínio aprovado. Peça ao operador da plataforma que aprove o domínio do seu site.',
  interstitial:
    'O visitante vê primeiro para onde vai e pode optar por ficar no cartão: é o que evita que um endereço morto deixe o contacto inacessível.',
  save: 'Guardar destino',
  clear: 'Voltar ao perfil',
  saved: 'O cartão passou a encaminhar.',
  cleared: 'O cartão voltou a mostrar o perfil.',
  current: 'A encaminhar para',
  needsProfile: 'Associe um perfil ao cartão antes de definir um destino.',
} as const;

/** Página «Redirecionamentos» do operador da plataforma. */
export const redirectDomainTexts = {
  title: 'Redirecionamentos',
  description:
    'Domínios aprovados como destino dos cartões em modo de redirecionamento. Um cartão só pode apontar para um destes domínios (ou para um subdomínio deles).',
  warning:
    'Aprovar um domínio é dizer que um cartão desta plataforma pode levar lá um visitante. Retirar um domínio não desliga os destinos já definidos: impede apenas que se definam novos.',
  columns: {
    domain: 'Domínio',
    note: 'Nota',
    created: 'Aprovado',
    actions: 'Ações',
  },
  empty: {
    title: 'Ainda não há domínios aprovados',
    description: 'Enquanto a lista estiver vazia, nenhum cartão consegue encaminhar para lado nenhum.',
  },
  add: {
    button: 'Aprovar domínio',
    title: 'Aprovar um domínio de destino',
    domainLabel: 'Domínio',
    domainPlaceholder: 'exemplo.co.mz',
    domainHint: 'Só o nome do domínio, sem https:// nem caminho. Os subdomínios ficam incluídos.',
    noteLabel: 'Nota',
    noteHint: 'Para quem é, ou porque foi aprovado.',
    submit: 'Aprovar',
    done: 'Domínio aprovado.',
  },
  remove: {
    button: 'Retirar',
    title: 'Retirar este domínio?',
    description:
      'Deixa de ser possível definir destinos neste domínio. Os cartões que já apontam para lá continuam a funcionar — para os mudar, fale com o cliente.',
    confirm: 'Retirar',
    done: 'Domínio retirado.',
  },
} as const;
