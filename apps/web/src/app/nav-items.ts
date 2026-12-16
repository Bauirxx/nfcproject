import type { Permission } from '@nfc-business/shared/permissions';
import {
  Boxes,
  Building2,
  ChartColumn,
  Contact,
  Globe,
  IdCard,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Link2,
  Palette,
  Receipt,
  ScrollText,
  Send,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { navTexts } from '@/shared/i18n/panel/nav';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Sem permissão, o item aparece a todos. O esconder serve só a usabilidade; o acesso é do backend. */
  permission?: Permission;
  /** Correspondência exata do caminho (só o painel inicial). */
  end?: boolean;
}

export const navItems: readonly NavItem[] = [
  { to: '/painel', label: navTexts.items.dashboard, icon: LayoutDashboard, end: true },
  { to: '/painel/clientes', label: navTexts.items.companies, icon: Building2, permission: 'companies.manage' },
  { to: '/painel/inventario', label: navTexts.items.inventory, icon: Boxes, permission: 'inventory.manage' },
  // A lista de domínios de destino é da plataforma: quem gere cartões lê-a na página do cartão, não aqui.
  { to: '/painel/redirecionamentos', label: navTexts.items.redirects, icon: Globe, permission: 'redirects.manage' },
  // «Acessos» aparece aos dois lados: a plataforma concede delegações, o cliente vê as que existem sobre si.
  { to: '/painel/acessos', label: navTexts.items.access, icon: KeyRound, permission: 'access.view' },
  { to: '/painel/membros', label: navTexts.items.members, icon: Users, permission: 'members.manage' },
  { to: '/painel/cartoes', label: navTexts.items.cards, icon: IdCard, permission: 'cards.view' },
  { to: '/painel/perfis', label: navTexts.items.profiles, icon: Contact, permission: 'profiles.view' },
  { to: '/painel/enviar-contacto', label: navTexts.items.contact, icon: Send, permission: 'contact.send' },
  // Aparece a quem tem o serviço `leads` contratado: a permissão já é papel ∩ serviços (ADR-0034).
  { to: '/painel/contactos-recebidos', label: navTexts.items.leads, icon: Inbox, permission: 'leads.view' },
  // «Domínios» aparece aos dois lados: o cliente regista o seu, o operador vê todos (T-BE-31).
  { to: '/painel/dominios', label: navTexts.items.domains, icon: Link2, permission: 'domains.manage' },
  // «Faturação» aparece aos dois lados: o operador emite, o cliente lê as suas faturas (T-BE-32).
  { to: '/painel/faturacao', label: navTexts.items.billing, icon: Receipt, permission: 'billing.view' },
  { to: '/painel/temas', label: navTexts.items.themes, icon: Palette, permission: 'themes.manage' },
  { to: '/painel/estatisticas', label: navTexts.items.analytics, icon: ChartColumn, permission: 'analytics.view' },
  { to: '/painel/auditoria', label: navTexts.items.audit, icon: ScrollText, permission: 'audit.view' },
  { to: '/painel/conta', label: navTexts.items.account, icon: Settings, permission: 'account.manage' },
];
