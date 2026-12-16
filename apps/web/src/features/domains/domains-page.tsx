import { zodResolver } from '@hookform/resolvers/zod';
import { hostnameSchema, type CustomDomain } from '@nfc-business/shared/schemas';
import { Globe, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useCurrentUser } from '@/app/session';
import { Alert } from '@/shared/components/ui/alert';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { Dialog } from '@/shared/components/ui/dialog';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { ErrorState } from '@/shared/components/ui/error-state';
import { PageHeader } from '@/shared/components/ui/page-header';
import { SelectField } from '@/shared/components/ui/select';
import { Spinner } from '@/shared/components/ui/spinner';
import { TBody, THead, Table, Td, Th, Tr } from '@/shared/components/ui/table';
import { TextField } from '@/shared/components/ui/text-field';
import { toast } from '@/shared/components/ui/toast-store';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { errorMessage } from '@/shared/i18n/errors';
import { formatDateTime } from '@/shared/i18n/format';
import { commonTexts } from '@/shared/i18n/panel/common';
import { domainStatusLabels, domainTexts } from '@/shared/i18n/panel/domains';
import { validationMessage } from '@/shared/i18n/validation';
import { useProfileOptionsQuery } from '../cards/queries';
import {
  useCreateCustomDomain,
  useCustomDomainsQuery,
  useRemoveCustomDomain,
  useVerifyCustomDomain,
} from './queries';

const BADGE_OF = {
  pending: 'warning',
  verified: 'success',
  failed: 'destructive',
} as const;

const domainFormSchema = z.object({ hostname: hostnameSchema, profileId: z.string().min(1, 'required') });

/**
 * Domínios próprios (T-BE-31, ADR-0039). A mesma página serve a organização (os seus domínios) e o operador
 * da plataforma (todos): o conjunto de linhas é decidido no servidor.
 */
export function DomainsPage() {
  useDocumentTitle(domainTexts.title);
  const isPlatform = useCurrentUser()?.role === 'platform_admin';
  const domains = useCustomDomainsQuery();
  const verify = useVerifyCustomDomain();
  const [createOpen, setCreateOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<CustomDomain | null>(null);

  function verificar(domain: CustomDomain) {
    verify.mutate(domain.id, {
      onSuccess: (updated) => {
        if (updated.status === 'verified') toast.success(domainTexts.verify.done);
        else toast.error(domainTexts.verify.failed);
      },
    });
  }

  return (
    <section>
      <PageHeader
        title={domainTexts.title}
        description={isPlatform ? domainTexts.platformDescription : domainTexts.description}
        actions={
          isPlatform ? undefined : (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              {domainTexts.add.button}
            </Button>
          )
        }
      />

      {domains.isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-8" label={domainTexts.title} />
        </div>
      ) : domains.isError ? (
        <ErrorState error={domains.error} onRetry={() => void domains.refetch()} />
      ) : domains.data.items.length === 0 ? (
        <EmptyState icon={Globe} title={domainTexts.empty.title} description={domainTexts.empty.description} />
      ) : (
        <div className="flex flex-col gap-6">
          <Table>
            <THead>
              <Tr>
                <Th>{domainTexts.columns.hostname}</Th>
                <Th>{domainTexts.columns.profile}</Th>
                {isPlatform ? <Th>{domainTexts.columns.company}</Th> : null}
                <Th>{domainTexts.columns.status}</Th>
                <Th>{domainTexts.columns.checked}</Th>
                <Th className="text-right">{domainTexts.columns.actions}</Th>
              </Tr>
            </THead>
            <TBody>
              {domains.data.items.map((domain) => (
                <Tr key={domain.id}>
                  <Td className="font-mono">{domain.hostname}</Td>
                  <Td className="text-muted-foreground">{domain.profileName ?? '—'}</Td>
                  {isPlatform ? <Td className="text-muted-foreground">{domain.companyName ?? '—'}</Td> : null}
                  <Td>
                    <Badge variant={BADGE_OF[domain.status]}>{domainStatusLabels[domain.status]}</Badge>
                  </Td>
                  <Td className="text-muted-foreground">
                    {domain.checkedAt ? formatDateTime(domain.checkedAt) : '—'}
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-2">
                      {domain.status === 'verified' ? null : (
                        <Button variant="outline" size="sm" disabled={verify.isPending} onClick={() => verificar(domain)}>
                          {verify.isPending ? <Spinner className="size-4" /> : null}
                          {domainTexts.verify.button}
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => setRemoveTarget(domain)}>
                        {domainTexts.remove.button}
                      </Button>
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>

          {domains.data.items
            .filter((domain) => domain.status !== 'verified')
            .map((domain) => (
              <VerificationCard key={domain.id} domain={domain} />
            ))}
        </div>
      )}

      {isPlatform ? null : <AddDomainDialog open={createOpen} onClose={() => setCreateOpen(false)} />}
      {removeTarget ? <RemoveDomainDialog domain={removeTarget} onClose={() => setRemoveTarget(null)} /> : null}
    </section>
  );
}

/** As instruções do registo TXT, por domínio ainda não verificado. O valor é para copiar, não para decorar. */
function VerificationCard({ domain }: { domain: CustomDomain }) {
  function copiar() {
    void navigator.clipboard
      .writeText(domain.verification)
      .then(() => toast.success(domainTexts.verification.copied))
      .catch(() => undefined);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {domainTexts.verification.title} · <span className="font-mono text-sm">{domain.hostname}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        <p>{domainTexts.verification.step1(domain.hostname)}</p>
        <p className="break-all font-mono text-xs">{domainTexts.verification.step2(domain.verification)}</p>
        <p>{domainTexts.verification.step3}</p>
        <p>{domainTexts.verification.step4}</p>
        <div>
          <Button variant="outline" size="sm" onClick={copiar}>
            {domainTexts.verification.copy}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function AddDomainDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const profiles = useProfileOptionsQuery();
  const create = useCreateCustomDomain();
  const form = useForm({ resolver: zodResolver(domainFormSchema), defaultValues: { hostname: '', profileId: '' } });

  function close() {
    form.reset();
    create.reset();
    onClose();
  }

  return (
    <Dialog open={open} onClose={close} title={domainTexts.add.title}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => {
          create.mutate(values, {
            onSuccess: () => {
              toast.success(domainTexts.add.done);
              close();
            },
          });
        })}
      >
        {create.isError ? <Alert variant="error">{errorMessage(create.error)}</Alert> : null}

        <TextField
          label={domainTexts.add.hostnameLabel}
          placeholder={domainTexts.add.hostnamePlaceholder}
          description={domainTexts.add.hostnameHint}
          required
          {...form.register('hostname')}
          error={validationMessage(form.formState.errors.hostname?.message)}
        />
        <SelectField
          label={domainTexts.add.profileLabel}
          required
          {...form.register('profileId')}
          error={validationMessage(form.formState.errors.profileId?.message)}
        >
          <option value="">{domainTexts.add.profilePlaceholder}</option>
          {(profiles.data ?? []).map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.displayName}
            </option>
          ))}
        </SelectField>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>
            {commonTexts.actions.cancel}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? <Spinner className="size-4" /> : null}
            {domainTexts.add.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveDomainDialog({ domain, onClose }: { domain: CustomDomain; onClose: () => void }) {
  const remove = useRemoveCustomDomain();
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={() =>
        remove.mutate(domain.id, {
          onSuccess: () => {
            toast.success(domainTexts.remove.done);
            onClose();
          },
        })
      }
      title={domainTexts.remove.title}
      description={domainTexts.remove.description}
      confirmLabel={domainTexts.remove.confirm}
      destructive
      loading={remove.isPending}
    />
  );
}
