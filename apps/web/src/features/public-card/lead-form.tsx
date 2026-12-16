// Formulário de captação de contactos da página pública (T-BE-30, ADR-0038).
//
// Sem Zod e sem react-hook-form de propósito: esta página entra no carregamento inicial do visitante
// (ADR-0003), e o que o formulário precisa de validar são três regras que cabem em dez linhas. A validação
// que conta é a do servidor, com o schema partilhado.
import { useState, type FormEvent } from 'react';
import { apiFetch } from '@/shared/api/client';
import { endpoints } from '@/shared/api/endpoints';
import { publicTexts } from '@/shared/i18n/public';
import type { PublicKind } from './public-events';

const NAME_MIN = 2;
const NAME_MAX = 80;
const MESSAGE_MAX = 500;

type State = 'idle' | 'sending' | 'sent' | 'failed';

export function LeadForm({
  kind,
  id,
  primaryColor,
  onPrimary,
}: {
  kind: PublicKind;
  id: string;
  primaryColor: string;
  onPrimary: string;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  // Campo-armadilha: fica fora do ecrã e nenhuma pessoa o preenche (ver `publicLeadRequestSchema`).
  const [website, setWebsite] = useState('');
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const nome = name.trim();
    const mail = email.trim();
    const tel = phone.trim();
    if (nome.length < NAME_MIN || nome.length > NAME_MAX) {
      setError(publicTexts.leadForm.errors.name);
      return;
    }
    if (mail === '' && tel === '') {
      setError(publicTexts.leadForm.errors.contact);
      return;
    }
    setError(null);
    setState('sending');
    apiFetch(endpoints.public.leads, {
      method: 'POST',
      body: {
        ...(kind === 'card' ? { token: id } : { slug: id }),
        name: nome,
        ...(mail === '' ? {} : { email: mail }),
        ...(tel === '' ? {} : { phone: tel }),
        ...(message.trim() === '' ? {} : { message: message.trim() }),
        ...(website === '' ? {} : { website }),
      },
    })
      .then(() => setState('sent'))
      .catch(() => {
        setState('failed');
        setError(publicTexts.leadForm.errors.failed);
      });
  }

  if (state === 'sent') {
    return (
      <p role="status" className="w-full rounded-lg border border-current/30 px-4 py-3 text-center text-sm">
        {publicTexts.leadForm.sent}
      </p>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="flex w-full flex-col gap-3">
      <h2 className="text-sm font-semibold opacity-80">{publicTexts.leadForm.heading}</h2>
      <p className="text-xs opacity-80">{publicTexts.leadForm.hint}</p>

      <Field label={publicTexts.leadForm.name} required>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={NAME_MAX}
          autoComplete="name"
          className="w-full rounded-md border border-current/30 bg-transparent px-3 py-2 text-sm"
        />
      </Field>
      <Field label={publicTexts.leadForm.email}>
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          maxLength={254}
          autoComplete="email"
          inputMode="email"
          className="w-full rounded-md border border-current/30 bg-transparent px-3 py-2 text-sm"
        />
      </Field>
      <Field label={publicTexts.leadForm.phone} description={publicTexts.leadForm.phoneHint}>
        <input
          type="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          maxLength={20}
          autoComplete="tel"
          inputMode="tel"
          placeholder="+258…"
          className="w-full rounded-md border border-current/30 bg-transparent px-3 py-2 text-sm"
        />
      </Field>
      <Field label={publicTexts.leadForm.message} description={publicTexts.leadForm.messageHint}>
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={MESSAGE_MAX}
          rows={3}
          className="w-full rounded-md border border-current/30 bg-transparent px-3 py-2 text-sm"
        />
      </Field>

      {/* Fora do ecrã e fora da ordem de tabulação: um robô preenche-o, uma pessoa não lhe chega. */}
      <input
        type="text"
        value={website}
        onChange={(event) => setWebsite(event.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="absolute left-[-9999px] size-px overflow-hidden"
      />

      <p aria-live="polite" className="min-h-4 text-xs">
        {error}
      </p>

      <button
        type="submit"
        disabled={state === 'sending'}
        style={{ backgroundColor: primaryColor, color: onPrimary }}
        className="rounded-lg px-4 py-3 font-medium disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
      >
        {state === 'sending' ? publicTexts.leadForm.sending : publicTexts.leadForm.submit}
      </button>
    </form>
  );
}

function Field({
  label,
  description,
  required,
  children,
}: {
  label: string;
  description?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </span>
      {children}
      {description ? <span className="text-xs opacity-70">{description}</span> : null}
    </label>
  );
}
