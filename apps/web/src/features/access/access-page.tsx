import { zodResolver } from '@hookform/resolvers/zod';
import { grantReasonSchema, type AccessGrant } from '@nfc-business/shared/schemas';
import { KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { usePermission } from '@/app/session';
import { Alert } from '@/shared/components/ui/alert';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { Dialog } from '@/shared/components/ui/dialog';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { ErrorState } from '@/shared/components/ui/error-state';
import { PageHeader } from '@/shared/components/ui/page-header';
import { SelectField } from '@/shared/components/ui/select';
import { Spinner } from '@/shared/components/ui/spinner';
import { TBody, THead, Table, Td, Th, Tr } from '@/shared/components/ui/table';
import { TextareaField } from '@/shared/components/ui/textarea';
import { toast } from '@/shared/components/ui/toast-store';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { errorMessage } from '@/shared/i18n/errors';
import { formatDateTime } from '@/shared/i18n/format';
import { accessTexts } from '@/shared/i18n/panel/access';
import { commonTexts } from '@/shared/i18n/panel/common';
import { validationMessage } from '@/shared/i18n/validation';
import { useCompaniesQuery } from '../companies/queries';
import { useAccessGrantsQuery, useCreateAccessGrant, useRevokeAccessGrant } from './queries';

/** Durações oferecidas. Valores fixos e não um campo livre: escolher «720 horas» nunca é o que se quis fazer. */
const HOUR_OPTIONS = [
  { value: '1', label: accessTexts.hours.h1 },
  { value: '4', label: accessTexts.hours.h4 },
  { value: '24', label: accessTexts.hours.h24 },
  { value: '72', label: accessTexts.hours.h72 },
  { value: '168', label: accessTexts.hours.h168 },
] as const;

const grantFormSchema = z.object({
  companyId: z.string().min(1, 'required'),
  reason: grantReasonSchema,
  hours: z.string(),
});

function statusOf(grant: AccessGrant): { label: string; variant: 'success' | 'neutral' | 'destructive' } {
  if (grant.revokedAt !== null) return { label: accessTexts.status.revoked, variant: 'destructive' };
  if (!grant.active) return { label: accessTexts.status.expired, variant: 'neutral' };
  return { label: accessTexts.status.active, variant: 'success' };
}

export function AccessPage() {
  useDocumentTitle(accessTexts.title);
  const canManage = usePermission('access.manage');
  const grants = useAccessGrantsQuery();
  const [createOpen, setCreateOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<AccessGrant | null>(null);

  return (
    <section>
      <PageHeader
        title={accessTexts.title}
        description={canManage ? accessTexts.description : accessTexts.clientDescription}
        actions={
          canManage ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              {accessTexts.create.button}
            </Button>
          ) : undefined
        }
      />

      {grants.isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-8" label={accessTexts.title} />
        </div>
      ) : grants.isError ? (
        <ErrorState error={grants.error} onRetry={() => void grants.refetch()} />
      ) : grants.data.items.length === 0 ? (
        <EmptyState icon={KeyRound} title={accessTexts.empty.title} description={accessTexts.empty.description} />
      ) : (
        <Table>
          <THead>
            <Tr>
              {canManage ? <Th>{accessTexts.columns.company}</Th> : null}
              <Th>{accessTexts.columns.grantee}</Th>
              <Th>{accessTexts.columns.reason}</Th>
              <Th>{accessTexts.columns.expires}</Th>
              <Th>{accessTexts.columns.createdBy}</Th>
              <Th>{accessTexts.columns.status}</Th>
              {canManage ? <Th className="text-right">{accessTexts.columns.actions}</Th> : null}
            </Tr>
          </THead>
          <TBody>
            {grants.data.items.map((grant) => {
              const status = statusOf(grant);
              return (
                <Tr key={grant.id}>
                  {canManage ? <Td className="font-medium">{grant.companyName ?? grant.companyId}</Td> : null}
                  <Td>{grant.granteeEmail}</Td>
                  <Td className="max-w-xs text-muted-foreground">{grant.reason}</Td>
                  <Td className="text-muted-foreground">{formatDateTime(grant.expiresAt)}</Td>
                  <Td className="text-muted-foreground">{grant.createdByEmail ?? '—'}</Td>
                  <Td>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </Td>
                  {canManage ? (
                    <Td className="text-right">
                      {grant.active ? (
                        <Button variant="outline" size="sm" onClick={() => setRevokeTarget(grant)}>
                          {accessTexts.revoke.button}
                        </Button>
                      ) : null}
                    </Td>
                  ) : null}
                </Tr>
              );
            })}
          </TBody>
        </Table>
      )}

      {canManage ? <GrantDialog open={createOpen} onClose={() => setCreateOpen(false)} /> : null}
      {revokeTarget ? <RevokeDialog grant={revokeTarget} onClose={() => setRevokeTarget(null)} /> : null}
    </section>
  );
}

function GrantDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const companies = useCompaniesQuery();
  const create = useCreateAccessGrant();
  const form = useForm({
    resolver: zodResolver(grantFormSchema),
    defaultValues: { companyId: '', reason: '', hours: '24' },
  });

  function close() {
    form.reset();
    create.reset();
    onClose();
  }

  return (
    <Dialog open={open} onClose={close} title={accessTexts.create.title} description={accessTexts.create.description}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => {
          create.mutate(
            { companyId: values.companyId, reason: values.reason, hours: Number(values.hours) },
            {
              onSuccess: () => {
                toast.success(accessTexts.create.created);
                close();
              },
            },
          );
        })}
      >
        {create.isError ? <Alert variant="error">{errorMessage(create.error)}</Alert> : null}

        <SelectField
          label={accessTexts.create.company}
          required
          {...form.register('companyId')}
          error={validationMessage(form.formState.errors.companyId?.message)}
        >
          <option value="">{accessTexts.create.companyPlaceholder}</option>
          {(companies.data?.items ?? []).map((company) => (
            <option key={company.id} value={company.id}>
              {company.name}
            </option>
          ))}
        </SelectField>

        <TextareaField
          label={accessTexts.create.reason}
          description={accessTexts.create.reasonHint}
          required
          rows={3}
          {...form.register('reason')}
          error={validationMessage(form.formState.errors.reason?.message)}
        />

        <SelectField
          label={accessTexts.create.hours}
          description={accessTexts.create.hoursHint}
          hideOptional
          {...form.register('hours')}
        >
          {HOUR_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close}>
            {commonTexts.actions.cancel}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? <Spinner className="size-4" /> : null}
            {accessTexts.create.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RevokeDialog({ grant, onClose }: { grant: AccessGrant; onClose: () => void }) {
  const revoke = useRevokeAccessGrant();
  return (
    <ConfirmDialog
      open
      destructive
      loading={revoke.isPending}
      title={accessTexts.revoke.title}
      description={accessTexts.revoke.description}
      confirmLabel={accessTexts.revoke.confirm}
      onClose={() => {
        if (!revoke.isPending) onClose();
      }}
      onConfirm={() =>
        revoke.mutate(grant.id, {
          onSuccess: () => {
            toast.success(accessTexts.revoke.revoked);
            onClose();
          },
          onError: () => toast.error(commonTexts.states.errorTitle),
        })
      }
    />
  );
}
