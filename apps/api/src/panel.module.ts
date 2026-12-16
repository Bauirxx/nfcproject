import { Module } from '@nestjs/common';
import { AccessGrantsController } from './access/access-grants.controller';
import { AnalyticsController } from './analytics/analytics.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { AuditController } from './audit/audit.controller';
import { InvoicesController } from './billing/invoices.controller';
import { CardsController } from './cards/cards.controller';
import { CompaniesController } from './companies/companies.controller';
import { ContactSendingService } from './contact-sending/contact-sending.service';
import { ContactSharesController, UnsubscribeController } from './contact-sending/contact-shares.controller';
import { DiagnosticsController } from './diagnostics/diagnostics.controller';
import { CustomDomainsController } from './domains/custom-domains.controller';
import { DnsService } from './domains/dns.service';
import { CardAssignmentsController, InventoryController } from './inventory/inventory.controller';
import { LeadsController } from './leads/leads.controller';
import { PublicCardService } from './public/public-card.service';
import { MembersController } from './members/members.controller';
import { MembersService } from './members/members.service';
import { ProfilesController } from './profiles/profiles.controller';
import { RedirectDomainsController } from './redirects/redirect-domains.controller';
import { ImageProcessorService } from './uploads/image-processor.service';
import { UploadsController } from './uploads/uploads.controller';
import { UploadsService } from './uploads/uploads.service';

/** Endpoints autenticados do painel (módulos access, analytics, audit, billing, cards, companies, contact-sending, diagnostics, domains, inventory, leads, members, profiles, redirects e uploads). */
@Module({
  controllers: [
    AccessGrantsController,
    AnalyticsController,
    AuditController,
    CardAssignmentsController,
    CardsController,
    CompaniesController,
    InvoicesController,
    ContactSharesController,
    CustomDomainsController,
    DiagnosticsController,
    InventoryController,
    LeadsController,
    MembersController,
    ProfilesController,
    RedirectDomainsController,
    UnsubscribeController,
    UploadsController,
  ],
  providers: [
    AnalyticsService,
    DnsService,
    ContactSendingService,
    ImageProcessorService,
    MembersService,
    PublicCardService,
    UploadsService,
  ],
})
export class PanelModule {}
