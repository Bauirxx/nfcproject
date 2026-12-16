import { zodResolver } from '@hookform/resolvers/zod';
import {
  redirectDomainNameSchema,
  redirectDomainNoteSchema,
  type RedirectDomain,
} from '@nfc-business/shared/schemas';
import { Globe, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '@/shared/components/ui/alert';
import { Button } from '@/shared/components/ui/button';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { Dialog } from '@/shared/components/ui/dialog';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { ErrorState } from '@/shared/components/ui/error-state';
import { PageHeader } from '@/shared/components/ui/page-header';
import { Spinner } from '@/shared/components/ui/spinner';
import { TBody, THead, Table, Td, Th, Tr } from '@/shared/components/ui/table';
import { TextField } from '@/shared/components/ui/text-field';
import { toast } from '@/shared/components/ui/toast-store';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { errorMessage } from '@/shared/i18n/errors';
import { commonTexts } from '@/shared/i18n/panel/common';
import { formatDateTime } from '@/shared/i18n/format';
import { redirectDomainTexts } from '@/shared/i18n/panel/redirects';
import { validationMessage } from '@/shared/i18n/validation';
import { useRedirectDomainsQuery } from '../cards/queries';
import { useCreateRedirectDomain, useRemoveRedirectDomain } from './queries';

const domainFormSchema = z.object({
  domain: redirectDomainNameSchema,
  note: redirectDomainNoteSchema,
});

/**
 * Domínios de destino aprovados (T-BE-29, ADR-0037). Só o operador da plataforma chega aqui
 * (`redirects.manage`); quem gere cartões lê a mesma lista na página de cada cartão.
 */
export function RedirectDomainsPage() {
  useDocumentTitle(redirectDomainTexts.title);
  const domains = useRedirectDomainsQuery();
  const [createOpen, setCreateOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<RedirectDomain | null>(null);

  return (
    <section>
      <PageHeader
        title={redirectDomainTexts.title}
        description={redirectDomainTexts.description}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" />
            {redirectDomainTexts.add.button}
          </Button>
        }
      />

      <Alert variant="warning" className="mb-6">
        {redirectDomainTexts.warning}
      </Alert>

      {domains.isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-8" label={redirectDomainTexts.title} />
        </div>
      ) : domains.isError ? (
        <ErrorState error={domains.error} onRetry={() => void domains.refetch()} />
      ) : domains.data.items.length === 0 ? (
        <EmptyState
          icon={Globe}
          title={redirectDomainTexts.empty.title}
          description={redirectDomainTexts.empty.description}
        />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{redirectDomainTexts.columns.domain}</Th>
              <Th>{redirectDomainTexts.columns.note}</Th>
              <Th>{redirectDomainTexts.columns.created}</Th>
              <Th className="text-right">{redirectDomainTexts.columns.actions}</Th>
            </Tr>
          </THead>
          <TBody>
            {domains.data.items.map((domain) => (
              <Tr key={domain.id}>
                <Td className="font-mono">{domain.domain}</Td>
                <Td className="text-muted-foreground">{domain.note ?? '—'}</Td>
                <Td className="text-muted-foreground">{formatDateTime(domain.createdAt)}</Td>
                <Td className="text-right">
                  <Button variant="outline" size="sm" onClick={() => setRemoveTarget(domain)}>
                    {redirectDomainTexts.remove.button}
                  </Button>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}

      <AddDomainDialog open={createOpen} onClose={() => setCreateOpen(false)} />
      {removeTarget ? <RemoveDomainDialog domain={removeTarget} onClose={() => setRemoveTarget(null)} /> : null}
    </section>
  );
}

function AddDomainDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateRedirectDomain();
  const form = useForm({ resolver: zodResolver(domainFormSchema), defaultValues: { domain: '', note: '' } });

  function close() {
    form.reset();
    create.reset();
    onClose();
  }

  return (
    <Dialog open={open} onClose={close} title={redirectDomainTexts.add.title}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => {
          create.mutate(
            { domain: values.domain, note: values.note || undefined },
            {
              onSuccess: () => {
                toast.success(redirectDomainTexts.add.done);
                close();
              },
            },
          );
        })}
      >
        {create.isError ? <Alert variant="error">{errorMessage(create.error)}</Alert> : null}

        <TextField
          label={redirectDomainTexts.add.domainLabel}
          placeholder={redirectDomainTexts.add.domainPlaceholder}
          description={redirectDomainTexts.add.domainHint}
          required
          {...form.register('domain')}
          error={validationMessage(form.formState.errors.domain?.message)}
        />
        <TextField
          label={redirectDomainTexts.add.noteLabel}
          description={redirectDomainTexts.add.noteHint}
          {...form.register('note')}
          error={validationMessage(form.formState.errors.note?.message)}
        />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>
            {commonTexts.actions.cancel}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? <Spinner className="size-4" /> : null}
            {redirectDomainTexts.add.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveDomainDialog({ domain, onClose }: { domain: RedirectDomain; onClose: () => void }) {
  const remove = useRemoveRedirectDomain();
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={() =>
        remove.mutate(domain.id, {
          onSuccess: () => {
            toast.success(redirectDomainTexts.remove.done);
            onClose();
          },
        })
      }
      title={redirectDomainTexts.remove.title}
      description={redirectDomainTexts.remove.description}
      confirmLabel={redirectDomainTexts.remove.confirm}
      destructive
      loading={remove.isPending}
    />
  );
}
