import { LEAD_STATUSES, type LeadStatus } from '@nfc-business/shared/constants';
import type { Lead } from '@nfc-business/shared/schemas';
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { useCurrentUser } from '@/app/session';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { ErrorState } from '@/shared/components/ui/error-state';
import { PageHeader } from '@/shared/components/ui/page-header';
import { Pagination } from '@/shared/components/ui/pagination';
import { SelectField } from '@/shared/components/ui/select';
import { Spinner } from '@/shared/components/ui/spinner';
import { TBody, THead, Table, Td, Th, Tr } from '@/shared/components/ui/table';
import { toast } from '@/shared/components/ui/toast-store';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { formatDateTime } from '@/shared/i18n/format';
import { leadStatusLabels, leadTexts } from '@/shared/i18n/panel/leads';
import { useChangeLeadStatus, useDeleteLead, useLeadsQuery } from './queries';

const PAGE_SIZE = 20;

const BADGE_OF: Record<LeadStatus, 'success' | 'neutral' | 'warning'> = {
  new: 'success',
  read: 'warning',
  archived: 'neutral',
};

/**
 * Contactos recebidos (T-BE-30, ADR-0038). A mesma página serve quem gere a organização e o dono de um
 * perfil; o que muda é o conjunto de linhas, e isso é decidido no servidor — aqui muda só a descrição.
 */
export function LeadsPage() {
  useDocumentTitle(leadTexts.title);
  const isOwner = useCurrentUser()?.role === 'profile_owner';
  const [status, setStatus] = useState<'' | LeadStatus>('');
  const [page, setPage] = useState(1);
  const [removeTarget, setRemoveTarget] = useState<Lead | null>(null);
  const leads = useLeadsQuery({ page, pageSize: PAGE_SIZE, status: status || undefined });
  const changeStatus = useChangeLeadStatus();

  function arrumar(lead: Lead, next: LeadStatus) {
    changeStatus.mutate({ id: lead.id, status: next }, { onSuccess: () => toast.success(leadTexts.statusChanged) });
  }

  return (
    <section>
      <PageHeader
        title={leadTexts.title}
        description={isOwner ? leadTexts.ownerDescription : leadTexts.description}
      />

      <div className="mb-4 max-w-56">
        <SelectField
          label={leadTexts.statusLabel}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as '' | LeadStatus);
            setPage(1);
          }}
        >
          <option value="">{leadTexts.statusAll}</option>
          {LEAD_STATUSES.map((value) => (
            <option key={value} value={value}>
              {leadStatusLabels[value]}
            </option>
          ))}
        </SelectField>
      </div>

      {leads.isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-8" label={leadTexts.title} />
        </div>
      ) : leads.isError ? (
        <ErrorState error={leads.error} onRetry={() => void leads.refetch()} />
      ) : leads.data.items.length === 0 ? (
        <EmptyState icon={Inbox} title={leadTexts.empty.title} description={leadTexts.empty.description} />
      ) : (
        <>
          <Table>
            <THead>
              <Tr>
                <Th>{leadTexts.columns.name}</Th>
                <Th>{leadTexts.columns.contact}</Th>
                <Th>{leadTexts.columns.profile}</Th>
                <Th>{leadTexts.columns.message}</Th>
                <Th>{leadTexts.columns.received}</Th>
                <Th>{leadTexts.columns.status}</Th>
                <Th className="text-right">{leadTexts.columns.actions}</Th>
              </Tr>
            </THead>
            <TBody>
              {leads.data.items.map((lead) => (
                <Tr key={lead.id}>
                  <Td className="font-medium">{lead.name}</Td>
                  <Td className="text-muted-foreground">
                    <div className="flex flex-col">
                      {lead.email ? <span>{lead.email}</span> : null}
                      {lead.phone ? <span className="font-mono text-xs">{lead.phone}</span> : null}
                    </div>
                  </Td>
                  <Td className="text-muted-foreground">{lead.profileName ?? '—'}</Td>
                  <Td className="max-w-xs whitespace-pre-line text-muted-foreground">{lead.message ?? '—'}</Td>
                  <Td className="text-muted-foreground">{formatDateTime(lead.createdAt)}</Td>
                  <Td>
                    <Badge variant={BADGE_OF[lead.status]}>{leadStatusLabels[lead.status]}</Badge>
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-2">
                      {lead.status === 'new' ? (
                        <Button variant="outline" size="sm" onClick={() => arrumar(lead, 'read')}>
                          {leadTexts.actions.markRead}
                        </Button>
                      ) : null}
                      {lead.status === 'archived' ? (
                        <Button variant="outline" size="sm" onClick={() => arrumar(lead, 'new')}>
                          {leadTexts.actions.reopen}
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => arrumar(lead, 'archived')}>
                          {leadTexts.actions.archive}
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => setRemoveTarget(lead)}>
                        {leadTexts.actions.delete}
                      </Button>
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={leads.data.page} pageSize={leads.data.pageSize} total={leads.data.total} onPageChange={setPage} />
          <p className="mt-4 text-xs text-muted-foreground">{leadTexts.retention}</p>
        </>
      )}

      {removeTarget ? <RemoveLeadDialog lead={removeTarget} onClose={() => setRemoveTarget(null)} /> : null}
    </section>
  );
}

function RemoveLeadDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const remove = useDeleteLead();
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={() =>
        remove.mutate(lead.id, {
          onSuccess: () => {
            toast.success(leadTexts.deleted);
            onClose();
          },
        })
      }
      title={leadTexts.remove.title}
      description={leadTexts.remove.description}
      confirmLabel={leadTexts.remove.confirm}
      destructive
      loading={remove.isPending}
    />
  );
}
