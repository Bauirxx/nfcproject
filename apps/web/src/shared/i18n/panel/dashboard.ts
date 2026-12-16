export const dashboardTexts = {
  title: 'Painel',
  welcome: (name: string) => `Olá, ${name}.`,
  rangeLabel: 'Últimos 30 dias',
  metrics: {
    views: 'Visitas',
    clicks: 'Cliques',
    vcfDownloads: 'Contactos guardados',
    contactsSent: 'Contactos enviados',
    leads: 'Contactos recebidos',
  },
  shortcutsTitle: 'Ações rápidas',
  shortcuts: {
    sendContact: 'Enviar contacto',
    cards: 'Cartões',
    profiles: 'Perfis',
    members: 'Membros',
    companies: 'Clientes',
    analytics: 'Estatísticas',
    audit: 'Auditoria',
    account: 'Conta',
  },
} as const;
