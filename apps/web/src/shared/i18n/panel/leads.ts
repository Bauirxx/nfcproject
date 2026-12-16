// Contactos recebidos pelo formulário público (T-BE-30, ADR-0038).
import type { LeadStatus } from '@nfc-business/shared/constants';

export const leadStatusLabels: Record<LeadStatus, string> = {
  new: 'Novo',
  read: 'Lido',
  archived: 'Arquivado',
};

export const leadTexts = {
  title: 'Contactos recebidos',
  description:
    'Contactos deixados por visitantes no formulário da página pública. Só aparecem aqui os perfis com o formulário ligado.',
  ownerDescription: 'Contactos que os visitantes deixaram no seu perfil.',
  statusLabel: 'Estado',
  statusAll: 'Todos os estados',
  columns: {
    name: 'Nome',
    contact: 'Contacto',
    profile: 'Perfil',
    message: 'Mensagem',
    received: 'Recebido',
    status: 'Estado',
    actions: 'Ações',
  },
  empty: {
    title: 'Ainda não há contactos recebidos',
    description:
      'Ligue o formulário num perfil (na página do perfil) e partilhe o cartão. Os contactos deixados aparecem aqui.',
  },
  actions: {
    markRead: 'Marcar como lido',
    archive: 'Arquivar',
    reopen: 'Voltar a novo',
    delete: 'Apagar',
  },
  statusChanged: 'Contacto arrumado.',
  deleted: 'Contacto apagado.',
  remove: {
    title: 'Apagar este contacto?',
    description:
      'O contacto é apagado definitivamente. É esta a forma de responder a quem peça que os seus dados sejam removidos — arquivar não apaga nada.',
    confirm: 'Apagar',
  },
  retention: 'Os contactos são apagados automaticamente ao fim de 365 dias.',
} as const;

/** Interruptor do formulário, na página do perfil. */
export const leadFormTexts = {
  title: 'Formulário de contacto',
  description:
    'Com o formulário ligado, quem abrir este cartão pode deixar-lhe o seu nome e contacto. O visitante nunca vê os contactos já recebidos.',
  toggle: 'Mostrar o formulário na página pública',
  notContracted:
    'A captação de contactos não está contratada para esta organização. Fale com o operador da plataforma.',
  saved: 'Formulário atualizado.',
} as const;
