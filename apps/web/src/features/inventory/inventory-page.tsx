import { zodResolver } from '@hookform/resolvers/zod';
import {
  lotReferenceSchema,
  lotTextSchema,
  serialSchema,
  type CardLot,
  type CardUnit,
} from '@nfc-business/shared/schemas';
import { Boxes, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '@/shared/components/ui/alert';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { Dialog } from '@/shared/components/ui/dialog';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { ErrorState } from '@/shared/components/ui/error-state';
import { PageHeader } from '@/shared/components/ui/page-header';
import { SelectField } from '@/shared/components/ui/select';
import { Spinner } from '@/shared/components/ui/spinner';
import { TBody, THead, Table, Td, Th, Tr } from '@/shared/components/ui/table';
import { TextField } from '@/shared/components/ui/text-field';
import { TextareaField } from '@/shared/components/ui/textarea';
import { toast } from '@/shared/components/ui/toast-store';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { errorMessage } from '@/shared/i18n/errors';
import { formatCivilDate } from '@/shared/i18n/format';
import { commonTexts } from '@/shared/i18n/panel/common';
import { inventoryTexts } from '@/shared/i18n/panel/inventory';
import { validationMessage } from '@/shared/i18n/validation';
import { useCompaniesQuery } from '../companies/queries';
import { useAddUnits, useAssignUnit, useCreateLot, useLotQuery, useLotsQuery, useReleaseUnit } from './queries';

/**
 * Lê uma lista de séries escrita à mão: uma por linha, sem vazias e sem repetidas. É uma caixa de texto e não
 * um campo por série porque um lote tem centenas — colar a lista do fornecedor tem de ser o caminho fácil.
 */
export function parseSerials(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    const serial = line.trim();
    if (serial !== '' && !seen.has(serial)) seen.add(serial);
  }
  return [...seen];
}

/** O mesmo que o servidor aceita, mas sobre o texto colado: cada linha é uma série, no máximo 500 de cada vez. */
const serialsFieldSchema = z
  .string()
  .refine((value) => parseSerials(value).every((serial) => serialSchema.safeParse(serial).success), 'invalid_text')
  .refine((value) => parseSerials(value).length <= 500, 'too_long');

const lotFormSchema = z.object({
  reference: lotReferenceSchema,
  supplier: lotTextSchema,
  chipModel: lotTextSchema,
  receivedAt: z.string(),
  notes: z.string().max(300, 'too_long'),
  serials: serialsFieldSchema,
});

export function InventoryPage() {
  useDocumentTitle(inventoryTexts.title);
  const lots = useLotsQuery();
  const [createOpen, setCreateOpen] = useState(false);
  const [openLotId, setOpenLotId] = useState<string | null>(null);

  return (
    <section className="flex flex-col gap-6">
      <div>
        <PageHeader
          title={inventoryTexts.title}
          description={inventoryTexts.description}
          actions={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              {inventoryTexts.create.button}
            </Button>
          }
        />

        {lots.isPending ? (
          <div className="flex justify-center py-12">
            <Spinner className="size-8" label={inventoryTexts.title} />
          </div>
        ) : lots.isError ? (
          <ErrorState error={lots.error} onRetry={() => void lots.refetch()} />
        ) : lots.data.items.length === 0 ? (
          <EmptyState icon={Boxes} title={inventoryTexts.empty.title} description={inventoryTexts.empty.description} />
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>{inventoryTexts.columns.reference}</Th>
                <Th>{inventoryTexts.columns.supplier}</Th>
                <Th>{inventoryTexts.columns.chipModel}</Th>
                <Th>{inventoryTexts.columns.received}</Th>
                <Th>{inventoryTexts.columns.units}</Th>
                <Th className="text-right">{inventoryTexts.columns.actions}</Th>
              </Tr>
            </THead>
            <TBody>
              {lots.data.items.map((lot) => (
                <LotRow key={lot.id} lot={lot} open={lot.id === openLotId} onOpen={() => setOpenLotId(lot.id)} />
              ))}
            </TBody>
          </Table>
        )}
      </div>

      {/* O detalhe fica em linha e não num diálogo: a tabela de unidades é larga, e os diálogos de atribuir e
          de receber de volta abrem por cima dela sem modais encaixados. */}
      {openLotId ? <LotPanel lotId={openLotId} onClose={() => setOpenLotId(null)} /> : null}

      <CreateLotDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </section>
  );
}

function LotRow({ lot, open, onOpen }: { lot: CardLot; open: boolean; onOpen: () => void }) {
  return (
    <Tr>
      <Td className="font-medium">{lot.reference}</Td>
      <Td>{lot.supplier}</Td>
      <Td className="text-muted-foreground">{lot.chipModel}</Td>
      <Td className="text-muted-foreground">{lot.receivedAt ? formatCivilDate(lot.receivedAt) : '—'}</Td>
      <Td className="text-muted-foreground tabular-nums">
        {`${lot.unitsInStock} ${inventoryTexts.counts.stock} · ${lot.unitsAssigned} ${inventoryTexts.counts.assigned} · ${lot.unitsTotal} ${inventoryTexts.counts.total}`}
      </Td>
      <Td className="text-right">
        <Button variant="outline" size="sm" onClick={onOpen} aria-expanded={open}>
          {commonTexts.actions.open}
        </Button>
      </Td>
    </Tr>
  );
}

function CreateLotDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateLot();
  const form = useForm({
    resolver: zodResolver(lotFormSchema),
    defaultValues: { reference: '', supplier: '', chipModel: '', receivedAt: '', notes: '', serials: '' },
  });

  function close() {
    form.reset();
    create.reset();
    onClose();
  }

  return (
    <Dialog open={open} onClose={close} title={inventoryTexts.create.title}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => {
          const serials = parseSerials(values.serials);
          create.mutate(
            {
              reference: values.reference,
              supplier: values.supplier,
              chipModel: values.chipModel,
              ...(values.receivedAt === '' ? {} : { receivedAt: values.receivedAt }),
              ...(values.notes === '' ? {} : { notes: values.notes }),
              ...(serials.length === 0 ? {} : { serials }),
            },
            {
              onSuccess: () => {
                toast.success(inventoryTexts.create.created);
                close();
              },
            },
          );
        })}
      >
        {create.isError ? <Alert variant="error">{errorMessage(create.error)}</Alert> : null}

        <TextField
          label={inventoryTexts.create.reference}
          description={inventoryTexts.create.referenceHint}
          required
          {...form.register('reference')}
          error={validationMessage(form.formState.errors.reference?.message)}
        />
        <TextField
          label={inventoryTexts.create.supplier}
          required
          {...form.register('supplier')}
          error={validationMessage(form.formState.errors.supplier?.message)}
        />
        <TextField
          label={inventoryTexts.create.chipModel}
          description={inventoryTexts.create.chipModelHint}
          required
          {...form.register('chipModel')}
          error={validationMessage(form.formState.errors.chipModel?.message)}
        />
        <TextField label={inventoryTexts.create.receivedAt} type="date" {...form.register('receivedAt')} />
        <TextareaField
          label={inventoryTexts.create.serials}
          description={inventoryTexts.create.serialsHint}
          rows={6}
          {...form.register('serials')}
          error={validationMessage(form.formState.errors.serials?.message)}
        />
        <TextareaField
          label={inventoryTexts.create.notes}
          rows={2}
          {...form.register('notes')}
          error={validationMessage(form.formState.errors.notes?.message)}
        />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close}>
            {commonTexts.actions.cancel}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? <Spinner className="size-4" /> : null}
            {inventoryTexts.create.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function LotPanel({ lotId, onClose }: { lotId: string; onClose: () => void }) {
  const lot = useLotQuery(lotId);
  const addUnits = useAddUnits(lotId);
  const [serials, setSerials] = useState('');
  const [assignTarget, setAssignTarget] = useState<CardUnit | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<CardUnit | null>(null);
  const parsed = parseSerials(serials);

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <CardTitle>
          {lot.data ? `${inventoryTexts.units.title} — ${lot.data.reference}` : inventoryTexts.units.title}
        </CardTitle>
        <Button variant="ghost" size="sm" onClick={onClose}>
          {commonTexts.actions.close}
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {lot.isPending ? (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" label={inventoryTexts.units.title} />
          </div>
        ) : lot.isError ? (
          <ErrorState error={lot.error} onRetry={() => void lot.refetch()} />
        ) : (
          <>
            <div className="flex flex-col gap-3">
              {addUnits.isError ? <Alert variant="error">{errorMessage(addUnits.error)}</Alert> : null}
              <TextareaField
                label={inventoryTexts.create.serials}
                description={inventoryTexts.create.serialsHint}
                rows={4}
                value={serials}
                onChange={(event) => setSerials(event.target.value)}
              />
              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={addUnits.isPending || parsed.length === 0}
                  onClick={() =>
                    addUnits.mutate(
                      { serials: parsed },
                      {
                        onSuccess: () => {
                          toast.success(inventoryTexts.units.added);
                          setSerials('');
                        },
                      },
                    )
                  }
                >
                  {addUnits.isPending ? <Spinner className="size-4" /> : null}
                  {inventoryTexts.units.addButton}
                </Button>
              </div>
            </div>

            {lot.data.units.length === 0 ? (
              <p className="text-sm text-muted-foreground">{inventoryTexts.units.none}</p>
            ) : (
              <Table>
                <THead>
                  <Tr>
                    <Th>{inventoryTexts.columns.serial}</Th>
                    <Th>{inventoryTexts.columns.status}</Th>
                    <Th>{inventoryTexts.columns.company}</Th>
                    <Th className="text-right">{inventoryTexts.columns.actions}</Th>
                  </Tr>
                </THead>
                <TBody>
                  {lot.data.units.map((unit) => (
                    <Tr key={unit.id}>
                      <Td className="font-mono text-xs">{unit.serial}</Td>
                      <Td>
                        <Badge
                          variant={
                            unit.status === 'stock' ? 'success' : unit.status === 'assigned' ? 'info' : 'neutral'
                          }
                        >
                          {inventoryTexts.unitStatus[unit.status]}
                        </Badge>
                      </Td>
                      <Td className="text-muted-foreground">{unit.companyName ?? '—'}</Td>
                      <Td className="text-right">
                        {unit.status === 'assigned' ? (
                          <Button variant="outline" size="sm" onClick={() => setReleaseTarget(unit)}>
                            {inventoryTexts.units.release}
                          </Button>
                        ) : unit.status === 'stock' || unit.status === 'returned' ? (
                          <Button variant="outline" size="sm" onClick={() => setAssignTarget(unit)}>
                            {inventoryTexts.units.assign}
                          </Button>
                        ) : null}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </>
        )}
      </CardContent>

      {assignTarget ? <AssignDialog unit={assignTarget} onClose={() => setAssignTarget(null)} /> : null}
      {releaseTarget ? <ReleaseDialog unit={releaseTarget} onClose={() => setReleaseTarget(null)} /> : null}
    </Card>
  );
}

function AssignDialog({ unit, onClose }: { unit: CardUnit; onClose: () => void }) {
  const companies = useCompaniesQuery();
  const assign = useAssignUnit();
  const [companyId, setCompanyId] = useState('');
  const [note, setNote] = useState('');

  return (
    <Dialog open onClose={onClose} title={inventoryTexts.assign.title} description={inventoryTexts.assign.description}>
      <div className="flex flex-col gap-4">
        {assign.isError ? <Alert variant="error">{errorMessage(assign.error)}</Alert> : null}
        <p className="text-sm text-muted-foreground">
          {inventoryTexts.columns.serial}: <span className="font-mono text-foreground">{unit.serial}</span>
        </p>
        <SelectField
          label={inventoryTexts.assign.company}
          required
          value={companyId}
          onChange={(event) => setCompanyId(event.target.value)}
        >
          <option value="">{inventoryTexts.assign.placeholder}</option>
          {(companies.data?.items ?? []).map((company) => (
            <option key={company.id} value={company.id}>
              {company.name}
            </option>
          ))}
        </SelectField>
        <TextField label={inventoryTexts.assign.note} value={note} onChange={(event) => setNote(event.target.value)} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {commonTexts.actions.cancel}
          </Button>
          <Button
            disabled={companyId === '' || assign.isPending}
            onClick={() =>
              assign.mutate(
                { unitId: unit.id, companyId, ...(note === '' ? {} : { note }) },
                {
                  onSuccess: () => {
                    toast.success(inventoryTexts.units.assigned);
                    onClose();
                  },
                },
              )
            }
          >
            {assign.isPending ? <Spinner className="size-4" /> : null}
            {inventoryTexts.assign.submit}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Destinos possíveis ao receber a unidade de volta. `stock` e `assigned` não entram: quem os põe é o servidor. */
const RELEASE_STATUSES = ['returned', 'damaged', 'retired'] as const;

function ReleaseDialog({ unit, onClose }: { unit: CardUnit; onClose: () => void }) {
  const release = useReleaseUnit();
  const [status, setStatus] = useState<(typeof RELEASE_STATUSES)[number]>('returned');

  return (
    <Dialog open onClose={onClose} title={inventoryTexts.release.title} description={inventoryTexts.release.description}>
      <div className="flex flex-col gap-4">
        {release.isError ? <Alert variant="error">{errorMessage(release.error)}</Alert> : null}
        <p className="text-sm text-muted-foreground">
          {inventoryTexts.columns.serial}: <span className="font-mono text-foreground">{unit.serial}</span>
        </p>
        <SelectField
          label={inventoryTexts.release.status}
          hideOptional
          value={status}
          onChange={(event) => setStatus(event.target.value as (typeof RELEASE_STATUSES)[number])}
        >
          {RELEASE_STATUSES.map((candidate) => (
            <option key={candidate} value={candidate}>
              {inventoryTexts.unitStatus[candidate]}
            </option>
          ))}
        </SelectField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {commonTexts.actions.cancel}
          </Button>
          <Button
            disabled={release.isPending}
            onClick={() =>
              release.mutate(
                { unitId: unit.id, status },
                {
                  onSuccess: () => {
                    toast.success(inventoryTexts.units.released);
                    onClose();
                  },
                },
              )
            }
          >
            {release.isPending ? <Spinner className="size-4" /> : null}
            {inventoryTexts.release.confirm}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
