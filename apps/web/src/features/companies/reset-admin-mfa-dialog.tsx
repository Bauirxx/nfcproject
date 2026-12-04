import { zodResolver } from '@hookform/resolvers/zod';
import { adminMfaResetRequestSchema } from '@nfc-business/shared/schemas';
import { useForm } from 'react-hook-form';
import { Alert } from '@/shared/components/ui/alert';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Spinner } from '@/shared/components/ui/spinner';
import { TextField } from '@/shared/components/ui/text-field';
import { toast } from '@/shared/components/ui/toast-store';
import { errorMessage } from '@/shared/i18n/errors';
import { commonTexts } from '@/shared/i18n/panel/common';
import { companyTexts } from '@/shared/i18n/panel/companies';
import { validationMessage } from '@/shared/i18n/validation';
import { isApiError } from '@/shared/api/errors';
import { useResetAdminMfa } from './queries';

interface ResetAdminMfaDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Reposição do MFA de um administrador de empresa pelo platform_admin (ADR-0023). Vai por email porque o
 * platform_admin não vê as listas de membros das empresas.
 */
export function ResetAdminMfaDialog({ open, onClose }: ResetAdminMfaDialogProps) {
  const reset = useResetAdminMfa();
  const form = useForm({ resolver: zodResolver(adminMfaResetRequestSchema), defaultValues: { email: '' } });

  function close() {
    form.reset();
    reset.reset();
    onClose();
  }

  // Um email sem administrador correspondente dá 404: aqui não é «não encontrámos a página», é o email.
  const error = reset.isError
    ? isApiError(reset.error) && reset.error.status === 404
      ? companyTexts.resetAdminMfa.notFound
      : errorMessage(reset.error)
    : null;

  return (
    <Dialog open={open} onClose={close} title={companyTexts.resetAdminMfa.title}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => {
          reset.mutate(values.email, {
            onSuccess: () => {
              toast.success(companyTexts.resetAdminMfa.done);
              close();
            },
          });
        })}
      >
        <p className="text-sm text-muted-foreground">{companyTexts.resetAdminMfa.description}</p>

        {error ? <Alert variant="error">{error}</Alert> : null}

        <TextField
          label={companyTexts.resetAdminMfa.emailLabel}
          type="email"
          required
          {...form.register('email')}
          error={validationMessage(form.formState.errors.email?.message)}
        />

        <Alert variant="warning">{companyTexts.resetAdminMfa.warning}</Alert>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close} disabled={reset.isPending}>
            {commonTexts.actions.cancel}
          </Button>
          <Button type="submit" variant="destructive" disabled={reset.isPending}>
            {reset.isPending ? <Spinner className="size-4" /> : null}
            {companyTexts.resetAdminMfa.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
