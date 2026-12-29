import { zodResolver } from '@hookform/resolvers/zod';
import { INVOICE_STATUSES, PAYMENT_METHODS, type InvoiceStatus } from '@nfc-business/shared/constants';
import type { Invoice } from '@nfc-business/shared/schemas';
import { Plus, Receipt } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { usePermission } from '@/app/session';
import { Alert } from '@/shared/components/ui/alert';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { downloadInvoicePdf } from './invoice-download';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { Dialog } from '@/shared/components/ui/dialog';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { ErrorState } from '@/shared/components/ui/error-state';
import { PageHeader } from '@/shared/components/ui/page-header';
import { Pagination } from '@/shared/components/ui/pagination';
import { SelectField } from '@/shared/components/ui/select';
import { Spinner } from '@/shared/components/ui/spinner';
import { TBody, THead, Table, Td, Th, Tr } from '@/shared/components/ui/table';
import { TextField } from '@/shared/components/ui/text-field';
import { toast } from '@/shared/components/ui/toast-store';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { errorMessage } from '@/shared/i18n/errors';
import { formatCivilDate, formatDateTime, formatMoney } from '@/shared/i18n/format';
import { billingTexts, invoiceStatusLabels, paymentMethodLabels } from '@/shared/i18n/panel/billing';
import { commonTexts } from '@/shared/i18n/panel/common';
import { validationMessage } from '@/shared/i18n/validation';
import { useCompaniesQuery } from '../companies/queries';
import { useCancelInvoice, useCreateInvoice, useInvoicesQuery, useRecordPayment } from './queries';

const PAGE_SIZE = 20;

const BADGE_OF: Record<InvoiceStatus, 'success' | 'warning' | 'neutral'> = {
  issued: 'warning',
  paid: 'success',
  cancelled: 'neutral',
};

/**
 * Valor escrito em meticais («1500» ou «1500,50») para centavos inteiros. A conversão acontece **só aqui**,
 * à entrada: a partir deste ponto o valor é um inteiro até à base de dados (ADR-0040).
 */
function toCents(value: string): number | null {
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(value.trim().replace(/\s/g, ''));
  if (!match) return null;
  const centavos = (match[2] ?? '').padEnd(2, '0');
  return Number.parseInt(match[1]!, 10) * 100 + Number.parseInt(centavos, 10);
}

const amountField = z
  .string()
  .min(1, 'required')
  .refine((value) => toCents(value) !== null, 'invalid_amount')
  .refine((value) => (toCents(value) ?? 0) >= 1, 'too_small')
  .refine((value) => (toCents(value) ?? 0) <= 100_000_000, 'too_big');

const invoiceFormSchema = z.object({
  companyId: z.string().min(1, 'required'),
  description: z.string().trim().min(3, 'too_short').max(200, 'too_long'),
  amount: amountField,
  dueDate: z.string(),
  note: z.string().trim().max(300, 'too_long'),
});

const paymentFormSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  amount: amountField,
  reference: z.string().trim().max(60, 'too_long'),
  note: z.string().trim().max(300, 'too_long'),
});

/**
 * Faturação e pagamentos (T-BE-32, ADR-0040). A mesma página serve o cliente (as suas faturas, só de leitura)
 * e o operador da plataforma (todas, com emissão e registo de pagamentos): quem vê o quê é decidido no
 * servidor; aqui muda a descrição e aparecem ou não os botões.
 */
export function BillingPage() {
  useDocumentTitle(billingTexts.title);
  const canManage = usePermission('billing.manage');
  const [status, setStatus] = useState<'' | InvoiceStatus>('');
  const [companyId, setCompanyId] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Qual a fatura cujo PDF está a ser gerado, para não haver dois pedidos ao mesmo botão.
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const companies = useCompaniesQuery({ enabled: canManage });
  const invoices = useInvoicesQuery({
    page,
    pageSize: PAGE_SIZE,
    status: status || undefined,
    companyId: canManage ? companyId || undefined : undefined,
  });

  return (
    <section>
      <PageHeader
        title={billingTexts.title}
        description={canManage ? billingTexts.description : billingTexts.clientDescription}
        actions={
          canManage ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              {billingTexts.actions.create}
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 flex flex-wrap gap-4">
        <div className="max-w-56 grow">
          <SelectField
            label={billingTexts.filters.status}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as '' | InvoiceStatus);
              setPage(1);
            }}
          >
            <option value="">{billingTexts.filters.statusAll}</option>
            {INVOICE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {invoiceStatusLabels[value]}
              </option>
            ))}
          </SelectField>
        </div>
        {canManage ? (
          <div className="max-w-56 grow">
            <SelectField
              label={billingTexts.filters.company}
              value={companyId}
              onChange={(event) => {
                setCompanyId(event.target.value);
                setPage(1);
              }}
            >
              <option value="">{billingTexts.filters.companyAll}</option>
              {(companies.data?.items ?? []).map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </SelectField>
          </div>
        ) : null}
      </div>

      {pdfError ? <Alert variant="error">{pdfError}</Alert> : null}

      {invoices.isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-8" label={billingTexts.title} />
        </div>
      ) : invoices.isError ? (
        <ErrorState error={invoices.error} onRetry={() => void invoices.refetch()} />
      ) : invoices.data.items.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title={canManage ? billingTexts.empty.title : billingTexts.emptyClient.title}
          description={canManage ? billingTexts.empty.description : billingTexts.emptyClient.description}
        />
      ) : (
        <>
          <Table>
            <THead>
              <Tr>
                <Th>{billingTexts.columns.reference}</Th>
                {canManage ? <Th>{billingTexts.columns.company}</Th> : null}
                <Th>{billingTexts.columns.description}</Th>
                <Th>{billingTexts.columns.amount}</Th>
                <Th>{billingTexts.columns.paid}</Th>
                <Th>{billingTexts.columns.due}</Th>
                <Th>{billingTexts.columns.status}</Th>
                <Th className="text-right">{billingTexts.columns.actions}</Th>
              </Tr>
            </THead>
            <TBody>
              {invoices.data.items.map((invoice) => (
                <Tr key={invoice.id}>
                  <Td className="font-mono text-xs">{invoice.reference}</Td>
                  {canManage ? <Td className="text-muted-foreground">{invoice.companyName ?? '—'}</Td> : null}
                  <Td className="font-medium">
                    {invoice.description}
                    {expanded === invoice.id ? <InvoicePayments invoice={invoice} /> : null}
                  </Td>
                  <Td className="whitespace-nowrap">{formatMoney(invoice.amountCents)}</Td>
                  <Td className="whitespace-nowrap text-muted-foreground">{formatMoney(invoice.paidCents)}</Td>
                  <Td className="text-muted-foreground">{invoice.dueDate ? formatCivilDate(invoice.dueDate) : '—'}</Td>
                  <Td>
                    <Badge variant={BADGE_OF[invoice.status]}>{invoiceStatusLabels[invoice.status]}</Badge>
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setExpanded(expanded === invoice.id ? null : invoice.id)}
                      >
                        {expanded === invoice.id ? billingTexts.actions.hideDetails : billingTexts.actions.details}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pdfBusy === invoice.id}
                        onClick={() => {
                          setPdfBusy(invoice.id);
                          setPdfError(null);
                          downloadInvoicePdf(invoice.id, invoice.reference)
                            .catch(() => setPdfError(billingTexts.actions.pdfFailed))
                            .finally(() => setPdfBusy(null));
                        }}
                      >
                        {billingTexts.actions.pdf}
                      </Button>
                      {canManage && invoice.status !== 'cancelled' && invoice.status !== 'paid' ? (
                        <Button variant="outline" size="sm" onClick={() => setPayTarget(invoice)}>
                          {billingTexts.actions.pay}
                        </Button>
                      ) : null}
                      {canManage && invoice.status === 'issued' && invoice.payments.length === 0 ? (
                        <Button variant="outline" size="sm" onClick={() => setCancelTarget(invoice)}>
                          {billingTexts.actions.cancel}
                        </Button>
                      ) : null}
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination
            page={invoices.data.page}
            pageSize={invoices.data.pageSize}
            total={invoices.data.total}
            onPageChange={setPage}
          />
          <p className="mt-4 text-xs text-muted-foreground">{billingTexts.noPaymentGateway}</p>
        </>
      )}

      {canManage ? <CreateInvoiceDialog open={createOpen} onClose={() => setCreateOpen(false)} /> : null}
      {payTarget ? <RecordPaymentDialog invoice={payTarget} onClose={() => setPayTarget(null)} /> : null}
      {cancelTarget ? <CancelInvoiceDialog invoice={cancelTarget} onClose={() => setCancelTarget(null)} /> : null}
    </section>
  );
}

/** Os pagamentos já registados numa fatura, abertos debaixo da descrição. */
function InvoicePayments({ invoice }: { invoice: Invoice }) {
  return (
    <div className="mt-2 rounded-md border border-border bg-muted/40 p-3 text-xs">
      <p className="mb-2 font-medium">{billingTexts.payments.title}</p>
      {invoice.payments.length === 0 ? (
        <p className="text-muted-foreground">{billingTexts.payments.empty}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {invoice.payments.map((payment) => (
            <li key={payment.id} className="flex flex-wrap gap-x-4 text-muted-foreground">
              <span className="font-medium text-foreground">{formatMoney(payment.amountCents)}</span>
              <span>{paymentMethodLabels[payment.method]}</span>
              {payment.reference ? <span className="font-mono">{payment.reference}</span> : null}
              <span>{formatDateTime(payment.paidAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CreateInvoiceDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const companies = useCompaniesQuery();
  const create = useCreateInvoice();
  const form = useForm({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues: { companyId: '', description: '', amount: '', dueDate: '', note: '' },
  });

  function close() {
    form.reset();
    create.reset();
    onClose();
  }

  return (
    <Dialog open={open} onClose={close} title={billingTexts.create.title} description={billingTexts.create.description}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => {
          create.mutate(
            {
              companyId: values.companyId,
              description: values.description,
              amountCents: toCents(values.amount) ?? 0,
              ...(values.dueDate ? { dueDate: values.dueDate } : {}),
              ...(values.note ? { note: values.note } : {}),
            },
            {
              onSuccess: () => {
                toast.success(billingTexts.create.saved);
                close();
              },
            },
          );
        })}
      >
        {create.isError ? <Alert variant="error">{errorMessage(create.error)}</Alert> : null}

        <SelectField
          label={billingTexts.create.company}
          required
          {...form.register('companyId')}
          error={validationMessage(form.formState.errors.companyId?.message)}
        >
          <option value="">{billingTexts.create.companyPlaceholder}</option>
          {(companies.data?.items ?? []).map((company) => (
            <option key={company.id} value={company.id}>
              {company.name}
            </option>
          ))}
        </SelectField>
        <TextField
          label={billingTexts.create.descriptionField}
          placeholder={billingTexts.create.descriptionPlaceholder}
          required
          {...form.register('description')}
          error={validationMessage(form.formState.errors.description?.message)}
        />
        <TextField
          label={billingTexts.create.amount}
          description={billingTexts.create.amountHint}
          inputMode="decimal"
          required
          {...form.register('amount')}
          error={validationMessage(form.formState.errors.amount?.message)}
        />
        <TextField
          label={billingTexts.create.dueDate}
          type="date"
          {...form.register('dueDate')}
          error={validationMessage(form.formState.errors.dueDate?.message)}
        />
        <TextField
          label={billingTexts.create.note}
          {...form.register('note')}
          error={validationMessage(form.formState.errors.note?.message)}
        />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>
            {commonTexts.actions.cancel}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? <Spinner className="size-4" /> : null}
            {billingTexts.create.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RecordPaymentDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const pay = useRecordPayment();
  const remaining = Math.max(0, invoice.amountCents - invoice.paidCents);
  const form = useForm({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: { method: 'mpesa' as const, amount: String(remaining / 100), reference: '', note: '' },
  });

  return (
    <Dialog open onClose={onClose} title={billingTexts.pay.title} description={billingTexts.pay.description}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => {
          pay.mutate(
            {
              id: invoice.id,
              method: values.method,
              amountCents: toCents(values.amount) ?? 0,
              ...(values.reference ? { reference: values.reference } : {}),
              ...(values.note ? { note: values.note } : {}),
            },
            {
              onSuccess: () => {
                toast.success(billingTexts.pay.saved);
                onClose();
              },
            },
          );
        })}
      >
        {pay.isError ? <Alert variant="error">{errorMessage(pay.error)}</Alert> : null}

        <p className="text-sm text-muted-foreground">{billingTexts.pay.remaining(formatMoney(remaining))}</p>

        <SelectField
          label={billingTexts.pay.method}
          required
          {...form.register('method')}
          error={validationMessage(form.formState.errors.method?.message)}
        >
          {PAYMENT_METHODS.map((value) => (
            <option key={value} value={value}>
              {paymentMethodLabels[value]}
            </option>
          ))}
        </SelectField>
        <TextField
          label={billingTexts.pay.amount}
          inputMode="decimal"
          required
          {...form.register('amount')}
          error={validationMessage(form.formState.errors.amount?.message)}
        />
        <TextField
          label={billingTexts.pay.reference}
          description={billingTexts.pay.referenceHint}
          {...form.register('reference')}
          error={validationMessage(form.formState.errors.reference?.message)}
        />
        <TextField
          label={billingTexts.pay.note}
          {...form.register('note')}
          error={validationMessage(form.formState.errors.note?.message)}
        />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {commonTexts.actions.cancel}
          </Button>
          <Button type="submit" disabled={pay.isPending}>
            {pay.isPending ? <Spinner className="size-4" /> : null}
            {billingTexts.pay.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function CancelInvoiceDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const cancel = useCancelInvoice();
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={() =>
        cancel.mutate(invoice.id, {
          onSuccess: () => {
            toast.success(billingTexts.cancel.done);
            onClose();
          },
        })
      }
      title={billingTexts.cancel.title}
      description={billingTexts.cancel.description}
      confirmLabel={billingTexts.cancel.confirm}
      destructive
      loading={cancel.isPending}
    />
  );
}
