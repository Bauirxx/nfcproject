import type { Company } from '@nfc-business/shared/schemas';
import { Building2, Plus, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { ErrorState } from '@/shared/components/ui/error-state';
import { PageHeader } from '@/shared/components/ui/page-header';
import { Spinner } from '@/shared/components/ui/spinner';
import { TBody, THead, Table, Td, Th, Tr } from '@/shared/components/ui/table';
import { toast } from '@/shared/components/ui/toast-store';
import { errorMessage } from '@/shared/i18n/errors';
import { formatDate } from '@/shared/i18n/format';
import { companyTexts } from '@/shared/i18n/panel/companies';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { commonTexts } from '@/shared/i18n/panel/common';
import { useCompaniesQuery, useResendAdminInvite, useUpdateCompany } from './queries';
import { ResetAdminMfaDialog } from './reset-admin-mfa-dialog';

export function CompaniesPage() {
  useDocumentTitle(companyTexts.title);
  const companies = useCompaniesQuery();
  const resendInvite = useResendAdminInvite();
  const [resetMfaOpen, setResetMfaOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState<Company | null>(null);

  return (
    <section>
      <PageHeader
        title={companyTexts.title}
        description={companyTexts.description}
        actions={
          <>
            {/* Reposição do MFA de um administrador de empresa (ADR-0023): por email, sem listar membros. */}
            <Button variant="outline" onClick={() => setResetMfaOpen(true)}>
              <ShieldOff aria-hidden="true" />
              {companyTexts.resetAdminMfa.button}
            </Button>
            <Button asChild>
              <Link to="/painel/clientes/nova">
                <Plus aria-hidden="true" />
                {companyTexts.create.button}
              </Link>
            </Button>
          </>
        }
      />

      {companies.isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-8" label={companyTexts.title} />
        </div>
      ) : companies.isError ? (
        <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />
      ) : companies.data.items.length === 0 ? (
        <EmptyState icon={Building2} title={companyTexts.empty.title} description={companyTexts.empty.description} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{companyTexts.columns.name}</Th>
              <Th>{companyTexts.columns.kind}</Th>
              <Th>{companyTexts.columns.contact}</Th>
              <Th className="text-right">{companyTexts.columns.cards}</Th>
              <Th className="text-right">{companyTexts.columns.members}</Th>
              <Th>{companyTexts.columns.created}</Th>
              <Th>{companyTexts.columns.status}</Th>
              <Th className="text-right">{companyTexts.columns.actions}</Th>
            </Tr>
          </THead>
          <TBody>
            {companies.data.items.map((company) => (
              <Tr key={company.id}>
                <Td className="font-medium">{company.name}</Td>
                <Td>
                  <Badge variant="neutral">
                    {company.kind === 'individual' ? companyTexts.kind.individual : companyTexts.kind.company}
                  </Badge>
                </Td>
                <Td className="text-muted-foreground">{company.contactEmail}</Td>
                <Td className="text-right tabular-nums">{company.cardsCount}</Td>
                <Td className="text-right tabular-nums">{company.membersCount}</Td>
                <Td className="text-muted-foreground">{formatDate(company.createdAt)}</Td>
                <Td>
                  <Badge variant={company.status === 'active' ? 'success' : 'neutral'}>
                    {company.status === 'active' ? companyTexts.status.active : companyTexts.status.inactive}
                  </Badge>
                </Td>
                <Td className="text-right">
                  <div className="flex items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setStatusTarget(company)}
                      className="text-muted-foreground underline-offset-4 hover:underline hover:text-foreground"
                    >
                      {company.status === 'active'
                        ? companyTexts.statusChange.deactivateButton
                        : companyTexts.statusChange.activateButton}
                    </button>
                    {/*
                      Reenvio do convite ao administrador do cliente (T-BE-41). Aparece em todos os clientes
                      porque o operador não vê as listas de membros (ADR-0036) e não dá para saber daqui se há
                      algum convite por aceitar; quando não há, o servidor responde e a mensagem explica-o.
                    */}
                    <button
                      type="button"
                      disabled={resendInvite.isPending}
                      onClick={() =>
                        resendInvite.mutate(company.id, {
                          onSuccess: (result) => toast.success(companyTexts.resendAdminInvite.done(result.sent)),
                          onError: (error) => toast.error(errorMessage(error)),
                        })
                      }
                      className="text-muted-foreground underline-offset-4 hover:underline hover:text-foreground disabled:opacity-50"
                    >
                      {companyTexts.resendAdminInvite.action}
                    </button>
                    <Link
                      to={`/painel/clientes/${company.id}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {companyTexts.open}
                    </Link>
                  </div>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <ResetAdminMfaDialog open={resetMfaOpen} onClose={() => setResetMfaOpen(false)} />
      {statusTarget ? (
        <CompanyStatusDialog company={statusTarget} onClose={() => setStatusTarget(null)} />
      ) : null}
    </section>
  );
}

/**
 * Diálogo de confirmação para alternar `status` de uma empresa (T-BE-21). O hook de mutação é
 * aqui dentro: só é instanciado quando há uma empresa escolhida (depende do `id`).
 */
function CompanyStatusDialog({ company, onClose }: { company: Company; onClose: () => void }) {
  const update = useUpdateCompany(company.id);
  const activating = company.status === 'inactive';
  return (
    <ConfirmDialog
      open
      onClose={() => {
        if (!update.isPending) onClose();
      }}
      destructive={!activating}
      loading={update.isPending}
      title={activating ? companyTexts.statusChange.activateTitle : companyTexts.statusChange.deactivateTitle}
      description={
        activating ? companyTexts.statusChange.activateDescription : companyTexts.statusChange.deactivateDescription
      }
      confirmLabel={activating ? companyTexts.statusChange.activateConfirm : companyTexts.statusChange.deactivateConfirm}
      onConfirm={() => {
        update.mutate(
          { status: activating ? 'active' : 'inactive' },
          {
            onSuccess: () => {
              toast.success(
                activating ? companyTexts.statusChange.activated : companyTexts.statusChange.deactivated,
              );
              onClose();
            },
            onError: () => toast.error(commonTexts.states.errorTitle),
          },
        );
      }}
    />
  );
}
