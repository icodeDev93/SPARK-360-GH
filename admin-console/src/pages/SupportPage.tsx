import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cls, timeAgo } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  NOTIFICATIONS_EVENT,
  SUPPORT_MAX_MESSAGE,
  adminSupportApi,
  attachmentUrl,
  categoryLabel,
  statusLabel,
  uploadSupportFile,
  type AppNotification,
  type SupportAttachment,
  type SupportStatus,
  type SupportThread,
  type SupportTicket,
} from '@/lib/alerts';
import { friendlyErrorMessage } from '@/lib/errors';

type Filter = 'open' | 'answered' | 'resolved' | 'all';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'open', label: 'Needs reply' },
  { key: 'answered', label: 'Replied' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'all', label: 'All' },
];
/** Backup check while the page is open; new messages normally arrive at once. */
const REFRESH_MS = 45_000;

const STATUS_STYLE: Record<SupportStatus, string> = {
  open: 'bg-amber-100 text-amber-900',
  answered: 'bg-indigo-50 text-indigo-700',
  resolved: 'bg-emerald-50 text-emerald-700',
};

export function SupportPage({ userId, ticketId, onOpenTicket, onError, onWaitingCount }: {
  userId: string;
  ticketId: string | null;
  onOpenTicket: (id: string | null) => void;
  onError: (text: string) => void;
  onWaitingCount: (count: number) => void;
}) {
  const [filter, setFilter] = useState<Filter>('open');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await adminSupportApi.tickets(filter === 'all' ? null : filter);
      setTickets(data.items);
      onWaitingCount(data.waiting);
    } catch (e) {
      onError(friendlyErrorMessage(e, 'Support conversations could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [filter, onError, onWaitingCount]);

  useEffect(() => {
    setLoading(true);
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const onAlert = (e: Event) => {
      if ((e as CustomEvent<AppNotification[]>).detail.some((n) => n.kind.startsWith('support_'))) void load();
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onAlert);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_EVENT, onAlert);
    };
  }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter((t) =>
      [t.subject, t.owner_name, t.owner_email, t.business_name, `#${t.number}`].some((v) => v?.toLowerCase().includes(q)));
  }, [tickets, search]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(300px,380px)_1fr]">
      {/* List */}
      <div className={cls('card flex min-h-[60vh] flex-col overflow-hidden', ticketId && 'hidden lg:flex')}>
        <div className="space-y-3 border-b border-slate-100 p-3">
          <div role="tablist" className="grid grid-cols-4 rounded-lg bg-slate-100 p-1">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                role="tab"
                aria-selected={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cls('h-8 rounded-md text-[12.5px] font-semibold', filter === f.key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800')}
              >
                {f.label}
              </button>
            ))}
          </div>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search owner, subject or #number" className="input h-9 w-full" aria-label="Search conversations" />
        </div>
        <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {shown.length === 0 && (
            <li className="px-4 py-10 text-center text-sm text-slate-500">
              {loading ? 'Loading conversations…' : filter === 'open' ? 'No one is waiting for a reply.' : 'No conversations here.'}
            </li>
          )}
          {shown.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => onOpenTicket(t.id)}
                aria-current={t.id === ticketId ? 'true' : undefined}
                className={cls('block w-full px-4 py-3 text-left hover:bg-slate-50', t.id === ticketId && 'bg-indigo-50/70')}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className={cls('truncate text-[13.5px]', t.unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800')}>{t.owner_name}</span>
                  <span className="shrink-0 text-[11px] text-slate-400">{timeAgo(t.last_message_at)}</span>
                </div>
                <p className="truncate text-[13px] text-slate-700">{t.subject}</p>
                <div className="mt-1 flex items-center gap-2">
                  <span className={cls('rounded px-1.5 py-0.5 text-[10.5px] font-semibold', STATUS_STYLE[t.status])}>{statusLabel(t.status, 'admin')}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-slate-500">
                    {t.last_message ? `${t.last_message.from_admin ? 'Support: ' : ''}${t.last_message.body}` : ''}
                  </span>
                  {t.unread > 0 && <span className="tabular min-w-[20px] rounded-full bg-indigo-600 px-1.5 text-center text-[10.5px] font-bold leading-5 text-white">{t.unread}</span>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {/* Thread */}
      <div className={cls(!ticketId && 'hidden lg:block')}>
        {ticketId ? (
          <AdminThread key={ticketId} ticketId={ticketId} userId={userId} onBack={() => onOpenTicket(null)} onChanged={load} onError={onError} />
        ) : (
          <EmptyState icon="ri-customer-service-2-line" title="Choose a conversation" text="Owners write in from the Support page in GeoStella. New messages chime and appear here straight away." />
        )}
      </div>
    </div>
  );
}

function AdminThread({ ticketId, userId, onBack, onChanged, onError }: {
  ticketId: string;
  userId: string;
  onBack: () => void;
  onChanged: () => void;
  onError: (text: string) => void;
}) {
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [failed, setFailed] = useState('');
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    try {
      setThread(await adminSupportApi.ticket(ticketId));
      setFailed('');
    } catch (e) {
      setFailed(friendlyErrorMessage(e, 'This conversation could not be opened.'));
    }
  }, [ticketId]);

  useEffect(() => {
    void load().then(onChanged);
    const onAlert = (e: Event) => {
      if ((e as CustomEvent<AppNotification[]>).detail.some((n) => n.ref === `ticket:${ticketId}`)) void load();
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onAlert);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, onAlert);
    // onChanged only refreshes the list's unread markers once the thread is opened.
  }, [load]);

  useEffect(() => {
    const count = thread?.messages.length ?? 0;
    if (count !== lastCount.current) bottom.current?.scrollIntoView({ block: 'end' });
    lastCount.current = count;
  }, [thread]);

  const send = async () => {
    if (!body.trim() && !file) return;
    setSending(true);
    try {
      let attachment: SupportAttachment | null = null;
      if (file) attachment = await uploadSupportFile(userId, file);
      setThread(await adminSupportApi.reply(ticketId, body.trim(), attachment));
      setBody('');
      setFile(null);
      onChanged();
    } catch (e) {
      onError(friendlyErrorMessage(e, 'Your reply could not be sent.'));
    } finally {
      setSending(false);
    }
  };

  const setResolved = async (resolved: boolean) => {
    setStatusBusy(true);
    try {
      setThread(await adminSupportApi.setResolved(ticketId, resolved));
      onChanged();
    } catch (e) {
      onError(friendlyErrorMessage(e, 'The conversation could not be updated.'));
    } finally {
      setStatusBusy(false);
    }
  };

  if (failed) return <EmptyState icon="ri-error-warning-line" title="Couldn't open the conversation" text={failed} />;
  if (!thread) return <div className="card p-8 text-center text-sm text-slate-500">Opening conversation…</div>;
  const t = thread.ticket;

  return (
    <div className="card flex min-h-[60vh] flex-col overflow-hidden">
      <div className="flex flex-wrap items-start gap-3 border-b border-slate-100 p-4">
        <button onClick={onBack} className="btn-ghost h-8 px-2 lg:hidden" aria-label="Back to conversations">
          <i className="ri-arrow-left-line" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-bold text-slate-900">{t.subject}</h2>
            <span className={cls('rounded px-1.5 py-0.5 text-[11px] font-semibold', STATUS_STYLE[t.status])}>{statusLabel(t.status, 'admin')}</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            #{t.number} · {categoryLabel(t.category)}
            {t.business_name ? ` · ${t.business_name}` : ''} · opened {timeAgo(t.created_at)}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">{t.owner_name}</span>
            {t.owner_email && <> · <a className="text-indigo-600 hover:underline" href={`mailto:${t.owner_email}`}>{t.owner_email}</a></>}
            {t.owner_phone && <> · <a className="text-indigo-600 hover:underline" href={`tel:${t.owner_phone}`}>{t.owner_phone}</a></>}
          </p>
        </div>
        {t.status === 'resolved' ? (
          <button onClick={() => void setResolved(false)} disabled={statusBusy} className="btn-secondary h-9">
            <i className="ri-restart-line" aria-hidden="true" /> Open again
          </button>
        ) : (
          <button onClick={() => void setResolved(true)} disabled={statusBusy} className="btn-secondary h-9">
            <i className="ri-check-double-line" aria-hidden="true" /> Mark resolved
          </button>
        )}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 p-4" style={{ maxHeight: '60vh' }}>
        {thread.messages.map((m) =>
          m.kind === 'event' ? (
            <p key={m.id} className="text-center text-[11.5px] text-slate-500">{m.body} · {timeAgo(m.created_at)}</p>
          ) : (
            <div key={m.id} className={cls('flex', m.from_admin ? 'justify-end' : 'justify-start')}>
              <div className={cls('max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs', m.from_admin ? 'rounded-br-md bg-indigo-600 text-white' : 'rounded-bl-md bg-white text-slate-800 ring-1 ring-slate-200')}>
                <p className={cls('mb-0.5 text-[11px] font-semibold', m.from_admin ? 'text-indigo-100' : 'text-slate-500')}>
                  {m.from_admin ? (m.mine ? 'You' : `${m.author_name} (support)`) : m.author_name}
                </p>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                {m.attachment && <AttachmentLink attachment={m.attachment} light={m.from_admin} />}
                <p className={cls('mt-1 text-[10.5px]', m.from_admin ? 'text-indigo-200' : 'text-slate-400')}>{new Date(m.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
              </div>
            </div>
          ),
        )}
        <div ref={bottom} />
      </div>

      <form
        className="space-y-2 border-t border-slate-100 p-3"
        onSubmit={(e) => { e.preventDefault(); void send(); }}
      >
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value.slice(0, SUPPORT_MAX_MESSAGE))}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
          rows={3}
          placeholder={`Reply to ${t.owner_name}…`}
          className="input w-full resize-y py-2"
          aria-label="Reply"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            <button type="button" onClick={() => fileInput.current?.click()} className="btn-ghost h-9 px-2" title="Attach a file (JPEG, PNG, WebP or PDF, up to 5 MB)">
              <i className="ri-attachment-2" aria-hidden="true" /> Attach
            </button>
            {file && (
              <span className="flex min-w-0 items-center gap-1 rounded bg-slate-100 px-2 py-1 text-xs text-slate-700">
                <span className="truncate">{file.name}</span>
                <button type="button" onClick={() => setFile(null)} aria-label="Remove file" className="text-slate-400 hover:text-slate-700"><i className="ri-close-line" aria-hidden="true" /></button>
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] text-slate-400 sm:inline">Ctrl + Enter to send</span>
            <button type="submit" disabled={sending || (!body.trim() && !file)} className="btn-primary h-9">
              <i className={sending ? 'ri-loader-4-line animate-spin' : 'ri-send-plane-2-line'} aria-hidden="true" />
              Send reply
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function AttachmentLink({ attachment, light }: { attachment: SupportAttachment; light: boolean }) {
  const url = attachmentUrl(attachment);
  if (!url) return null;
  const image = attachment.type.startsWith('image/');
  return (
    <a href={url} target="_blank" rel="noreferrer" className={cls('mt-2 block', light ? 'text-white' : 'text-indigo-700')}>
      {image ? (
        <img src={url} alt={attachment.name} className="max-h-56 rounded-lg border border-black/10 object-contain" />
      ) : (
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold underline">
          <i className="ri-file-pdf-2-line" aria-hidden="true" /> {attachment.name}
        </span>
      )}
    </a>
  );
}
