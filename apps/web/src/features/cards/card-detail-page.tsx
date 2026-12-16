import { CARD_TRANSITIONS, type CardAction } from '@nfc-business/shared/constants';
import type { Card as CardModel } from '@nfc-business/shared/schemas';
import { ArrowLeft, Copy } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { usePermission } from '@/app/session';
import { Alert } from '@/shared/components/ui/alert';
import { Button } from '@/shared/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { ErrorState } from '@/shared/components/ui/error-state';
import { Input } from '@/shared/components/ui/input';
import { QrCode } from '@/shared/components/ui/qr-code';
import { Select, SelectField } from '@/shared/components/ui/select';
import { Spinner } from '@/shared/components/ui/spinner';
import { toast } from '@/shared/components/ui/toast-store';
import { errorMessage } from '@/shared/i18n/errors';
import { formatDateTime } from '@/shared/i18n/format';
import { cardHistoryLabels, cardTexts } from '@/shared/i18n/panel/cards';
import { commonTexts } from '@/shared/i18n/panel/common';
import { passportTexts } from '@/shared/i18n/panel/inventory';
import { destinationTexts } from '@/shared/i18n/panel/redirects';
import { useDocumentTitle } from '@/shared/hooks/use-document-title';
import { CardStatusBadge } from './card-status-badge';
import { downloadQrPng, downloadQrSvg } from './qr-download';
import {
  useCardAction,
  useCardAssignmentsQuery,
  useCardHistoryQuery,
  useCardPassportQuery,
  useCardQuery,
  useClearCardRedirect,
  useLinkCardUnit,
  useRedirectDomainsQuery,
  useSetCardRedirect,
  useProfileOptionsQuery,
  useUnlinkCardUnit,
  useUpdateCard,
} from './queries';

type ConfirmableAction = 'deactivate' | 'lost' | 'block';

export function CardDetailPage() {
  const { id = '' } = useParams();
  const card = useCardQuery(id);
  const history = useCardHistoryQuery(id);
  const action = useCardAction(id);
  const [pending, setPending] = useState<ConfirmableAction | null>(null);
  useDocumentTitle(card.data?.label ?? cardTexts.title);

  const backLink = (
    <Link to="/painel/cartoes" className="mb-4 inline-flex items-center gap-2 text-sm text-primary underline-offset-4 hover:underline">
      <ArrowLeft aria-hidden="true" className="size-4" />
      {cardTexts.detail.back}
    </Link>
  );

  if (card.isPending) {
    return (
      <div className="flex justify-center py-12">
        <Spinner className="size-8" label={commonTexts.states.loading} />
      </div>
    );
  }
  if (card.isError) {
    return (
      <section>
        {backLink}
        <ErrorState error={card.error} onRetry={() => void card.refetch()} />
      </section>
    );
  }

  const data = card.data;
  // Vem do servidor (`PUBLIC_APP_URL`), nunca do `window.location`: ver ADR-0026.
  const chipUrl = data.chipUrl ?? '';
  const transitions = CARD_TRANSITIONS[data.status];

  function runAction(next: CardAction) {
    if (next === 'activate') {
      action.mutate(next);
      return;
    }
    setPending(next);
  }

  function copyChipUrl() {
    void navigator.clipboard
      .writeText(chipUrl)
      .then(() => toast.success(cardTexts.detail.copied))
      .catch(() => undefined);
  }

  return (
    <section>
      {backLink}

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{data.label}</h1>
        <CardStatusBadge status={data.status} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{cardTexts.detail.chipUrl}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{cardTexts.detail.chipUrlHint}</p>
            <div className="flex gap-2">
              <Input readOnly value={chipUrl} aria-label={cardTexts.detail.chipUrl} className="font-mono text-xs" />
              <Button variant="outline" size="icon" aria-label={cardTexts.detail.copy} onClick={copyChipUrl}>
                <Copy aria-hidden="true" />
              </Button>
            </div>
            <div className="flex flex-col items-center gap-3 pt-2">
              <div className="rounded-lg bg-white p-4">
                <QrCode value={chipUrl} title={cardTexts.detail.qrAlt(data.label)} className="h-40 w-40" />
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => downloadQrPng(chipUrl, `qr-${data.token}.png`)}>
                  {cardTexts.detail.downloadPng}
                </Button>
                <Button variant="outline" size="sm" onClick={() => downloadQrSvg(chipUrl, `qr-${data.token}.svg`)}>
                  {cardTexts.detail.downloadSvg}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <CardProfileSection card={data} />

          <Card>
            <CardHeader>
              <CardTitle>{cardTexts.detail.statusSection}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {transitions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{cardTexts.detail.historyEmpty}</p>
              ) : (
                transitions.map((next) => (
                  <Button
                    key={next}
                    variant={next === 'activate' ? 'primary' : next === 'block' ? 'destructive' : 'outline'}
                    onClick={() => runAction(next)}
                    disabled={action.isPending}
                  >
                    {cardTexts.actions[next]}
                  </Button>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>{cardTexts.detail.historyTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          {history.isPending ? (
            <Spinner className="size-5" label={commonTexts.states.loading} />
          ) : history.isError ? (
            <ErrorState error={history.error} onRetry={() => void history.refetch()} />
          ) : history.data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{cardTexts.detail.historyEmpty}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {history.data.items.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2 last:border-0">
                  <span className="font-medium">{cardHistoryLabels[entry.action]}</span>
                  <span className="text-sm text-muted-foreground">
                    {entry.actorName} · {formatDateTime(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      <CardDestinationSection card={data} />

      <CardPassportSection cardId={data.id} />

      {pending ? (
        <ConfirmDialog
          open
          onClose={() => setPending(null)}
          onConfirm={() => action.mutate(pending, { onSettled: () => setPending(null) })}
          title={cardTexts.confirm[pending].title}
          description={cardTexts.confirm[pending].body}
          confirmLabel={cardTexts.actions[pending]}
          destructive
          loading={action.isPending}
        />
      ) : null}
    </section>
  );
}

/**
 * Destino do cartão (T-BE-29, ADR-0037): mostrar o perfil ou encaminhar para um endereço do cliente.
 *
 * A lista de domínios aprovados é lida aqui e mostrada antes de se escrever o que quer que seja: o cliente
 * precisa de saber o que é aceite, e não de descobrir pela recusa. A validação a sério é do servidor, que
 * verifica o domínio contra a mesma lista na transação da escrita.
 */
function CardDestinationSection({ card }: { card: CardModel }) {
  const canManage = usePermission('cards.manage');
  const domains = useRedirectDomainsQuery();
  const setRedirect = useSetCardRedirect(card.id);
  const clearRedirect = useClearCardRedirect(card.id);
  const [url, setUrl] = useState(card.redirectUrl ?? '');

  const allowed = domains.data?.items ?? [];
  const redirecting = card.mode === 'redirect';

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{destinationTexts.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{destinationTexts.description}</p>

        {setRedirect.isError ? <Alert variant="error">{errorMessage(setRedirect.error)}</Alert> : null}
        {clearRedirect.isError ? <Alert variant="error">{errorMessage(clearRedirect.error)}</Alert> : null}

        {redirecting ? (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">{destinationTexts.current}</dt>
            <dd className="break-all font-mono text-xs">{card.redirectUrl}</dd>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">{destinationTexts.modeProfile}</p>
        )}

        {canManage ? (
          card.profileId === null ? (
            <Alert variant="warning">{destinationTexts.needsProfile}</Alert>
          ) : (
            <>
              {allowed.length === 0 ? (
                <Alert variant="warning">{destinationTexts.allowedEmpty}</Alert>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {destinationTexts.allowedHint(allowed.map((entry) => entry.domain).join(', '))}
                </p>
              )}
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-72 flex-1">
                  <label className="mb-1 block text-sm font-medium" htmlFor="card-redirect-url">
                    {destinationTexts.urlLabel}
                  </label>
                  <Input
                    id="card-redirect-url"
                    value={url}
                    placeholder={destinationTexts.urlPlaceholder}
                    inputMode="url"
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </div>
                <Button
                  disabled={setRedirect.isPending || url.trim() === '' || allowed.length === 0}
                  onClick={() =>
                    setRedirect.mutate(url.trim(), { onSuccess: () => toast.success(destinationTexts.saved) })
                  }
                >
                  {setRedirect.isPending ? <Spinner className="size-4" /> : null}
                  {destinationTexts.save}
                </Button>
                {redirecting ? (
                  <Button
                    variant="outline"
                    disabled={clearRedirect.isPending}
                    onClick={() =>
                      clearRedirect.mutate(undefined, { onSuccess: () => toast.success(destinationTexts.cleared) })
                    }
                  >
                    {clearRedirect.isPending ? <Spinner className="size-4" /> : null}
                    {destinationTexts.clear}
                  </Button>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">{destinationTexts.interstitial}</p>
            </>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * Passaporte do cartão físico (T-BE-26): número de série, lote e histórico de atribuições. Fica vazio nos
 * cartões gravados antes do inventário existir — dizê-lo é melhor do que esconder a secção, porque é
 * precisamente nesses que o utilizador vai procurar de onde veio o plástico.
 */
function CardPassportSection({ cardId }: { cardId: string }) {
  const canManage = usePermission('cards.manage');
  const passport = useCardPassportQuery(cardId);
  const assignments = useCardAssignmentsQuery();
  const link = useLinkCardUnit(cardId);
  const unlink = useUnlinkCardUnit(cardId);
  const [choice, setChoice] = useState('');

  // Só se oferece o que está mesmo livre: atribuições ativas e ainda sem cartão lógico.
  const available = (assignments.data?.items ?? []).filter(
    (assignment) => assignment.releasedAt === null && assignment.cardId === null,
  );

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{passportTexts.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{passportTexts.description}</p>

        {passport.isPending ? (
          <Spinner className="size-5" label={commonTexts.states.loading} />
        ) : passport.isError ? (
          <ErrorState error={passport.error} onRetry={() => void passport.refetch()} />
        ) : (
          <>
            {link.isError ? <Alert variant="error">{errorMessage(link.error)}</Alert> : null}
            {unlink.isError ? <Alert variant="error">{errorMessage(unlink.error)}</Alert> : null}

            {passport.data.unit ? (
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-muted-foreground">{passportTexts.serial}</dt>
                <dd className="font-mono">{passport.data.unit.serial}</dd>
                <dt className="text-muted-foreground">{passportTexts.lot}</dt>
                <dd>{passport.data.unit.lotReference}</dd>
                <dt className="text-muted-foreground">{passportTexts.since}</dt>
                <dd>{formatDateTime(passport.data.unit.assignedAt)}</dd>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">{passportTexts.none}</p>
            )}

            {canManage ? (
              passport.data.unit ? (
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={unlink.isPending}
                    onClick={() => unlink.mutate(undefined, { onSuccess: () => toast.success(passportTexts.unlinked) })}
                  >
                    {unlink.isPending ? <Spinner className="size-4" /> : null}
                    {passportTexts.unlink}
                  </Button>
                </div>
              ) : available.length === 0 ? (
                <p className="text-sm text-muted-foreground">{passportTexts.noneAvailable}</p>
              ) : (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-56">
                    <SelectField
                      label={passportTexts.link}
                      description={passportTexts.linkDescription}
                      hideOptional
                      value={choice}
                      onChange={(event) => setChoice(event.target.value)}
                    >
                      <option value="">{passportTexts.link}</option>
                      {available.map((assignment) => (
                        <option key={assignment.id} value={assignment.id}>
                          {`${assignment.serial} · ${assignment.lotReference}`}
                        </option>
                      ))}
                    </SelectField>
                  </div>
                  <Button
                    size="sm"
                    disabled={choice === '' || link.isPending}
                    onClick={() =>
                      link.mutate(choice, {
                        onSuccess: () => {
                          toast.success(passportTexts.linked);
                          setChoice('');
                        },
                      })
                    }
                  >
                    {link.isPending ? <Spinner className="size-4" /> : null}
                    {passportTexts.link}
                  </Button>
                </div>
              )
            ) : null}

            {passport.data.history.length > 0 ? (
              <div>
                <h3 className="mb-2 text-sm font-medium">{passportTexts.history}</h3>
                <ol className="flex flex-col gap-2 text-sm">
                  {passport.data.history.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2 last:border-0">
                      <span className="font-mono text-xs">{entry.serial}</span>
                      <span className="text-muted-foreground">
                        {formatDateTime(entry.assignedAt)}
                        {entry.releasedAt ? ` · ${passportTexts.released} ${formatDateTime(entry.releasedAt)}` : ''}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function CardProfileSection({ card }: { card: CardModel }) {
  const canManage = usePermission('cards.manage');
  const options = useProfileOptionsQuery();
  const update = useUpdateCard(card.id);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(card.profileId ?? '');

  function startEditing() {
    setValue(card.profileId ?? '');
    setEditing(true);
  }

  function save() {
    update.mutate(
      { profileId: value === '' ? null : value },
      { onSuccess: () => setEditing(false) },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{cardTexts.detail.profileSection}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {editing ? (
          <>
            <Select value={value} onChange={(event) => setValue(event.target.value)} aria-label={cardTexts.fields.profile}>
              <option value="">{cardTexts.fields.profileNone}</option>
              {(options.data ?? []).map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.displayName}
                </option>
              ))}
            </Select>
            <div className="flex gap-2">
              <Button size="sm" onClick={save} disabled={update.isPending}>
                {update.isPending ? <Spinner className="size-4" /> : null}
                {cardTexts.detail.saveProfile}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditing(false)} disabled={update.isPending}>
                {commonTexts.actions.cancel}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className={card.profileName ? 'font-medium' : 'text-muted-foreground'}>
              {card.profileName ?? cardTexts.noProfile}
            </p>
            {canManage ? (
              <Button variant="outline" size="sm" className="self-start" onClick={startEditing}>
                {cardTexts.detail.changeProfile}
              </Button>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
