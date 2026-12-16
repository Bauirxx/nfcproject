// Domínios próprios (T-BE-31, ADR-0039).
import type { DomainStatus } from '@nfc-business/shared/constants';

export const domainStatusLabels: Record<DomainStatus, string> = {
  pending: 'Por verificar',
  verified: 'Verificado',
  failed: 'Verificação falhou',
};

export const domainTexts = {
  title: 'Domínios próprios',
  description:
    'Um domínio seu a servir a página de um perfil. O endereço gravado no cartão não muda: o domínio é uma entrada adicional, não um endereço novo do chip.',
  platformDescription: 'Domínios próprios de todos os clientes. Cada domínio tem de ser acrescentado também no alojamento.',
  columns: {
    hostname: 'Domínio',
    profile: 'Perfil',
    company: 'Cliente',
    status: 'Estado',
    checked: 'Última verificação',
    actions: 'Ações',
  },
  empty: {
    title: 'Ainda não há domínios próprios',
    description: 'Registe um domínio e publique o registo TXT indicado para provar que é seu.',
  },
  add: {
    button: 'Registar domínio',
    title: 'Registar um domínio próprio',
    hostnameLabel: 'Domínio',
    hostnamePlaceholder: 'cartao.exemplo.co.mz',
    hostnameHint: 'Só o nome, sem https:// nem caminho. Use um subdomínio dedicado.',
    profileLabel: 'Perfil a mostrar',
    profilePlaceholder: 'Escolha o perfil',
    submit: 'Registar',
    done: 'Domínio registado. Falta publicar o registo TXT.',
  },
  verification: {
    title: 'Como provar que o domínio é seu',
    step1: (host: string) => `1. No DNS do seu domínio, crie um registo TXT em _nfc-business.${host}`,
    step2: (value: string) => `2. Com o valor: ${value}`,
    step3: '3. Aponte o domínio para o alojamento da plataforma (o operador indica como).',
    step4: '4. Volte aqui e carregue em «Verificar». A propagação do DNS pode levar algumas horas.',
    copy: 'Copiar valor',
    copied: 'Valor copiado.',
  },
  verify: {
    button: 'Verificar',
    done: 'Domínio verificado.',
    failed: 'O registo TXT ainda não foi encontrado. Verifique o DNS e tente mais tarde.',
  },
  remove: {
    button: 'Remover',
    title: 'Remover este domínio?',
    description:
      'A página deixa de responder neste domínio. Os cartões continuam a funcionar no endereço da plataforma — é esse que está gravado nos chips.',
    confirm: 'Remover',
    done: 'Domínio removido.',
  },
} as const;
