import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api';
import { BrandMark } from '@/components/feature/AuthShell';
import SupportButton from '@/components/feature/SupportButton';
import { NOTIFICATIONS_EVENT, timeAgo, type AppNotification } from '@/lib/notifications';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_MAX_MESSAGE,
  SUPPORT_READ_EVENT,
  attachmentUrl,
  categoryLabel,
  statusLabel,
  supportApi,
  uploadSupportFile,
  type SupportAttachment,
  type SupportCategory,
  type SupportStatus,
  type SupportThread,
  type SupportTicket,
} from '@/lib/support';
import { friendlyErrorMessage } from '@/lib/appErrors';

const STATUS_STYLE: Record<SupportStatus, string> = {
  open: 'bg-amber-50 text-amber-800 ring-amber-200',
  answered: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';

/**
 * Support: the owner's conversations with the GeoStella team. ?ticket=<id> opens one;
 * ?new=1 starts a new one.
 */
export default function SupportPage() {
  const { currentUser, sessionLoading } = useAuth();
  const [params, setParams] = useSearchParams();
  const ticketId = params.get('ticket');
  const composing = params.get('new') === '1';
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      setTickets(await supportApi.myTickets());
      setLoadError('');
    } catch (e) {
      setLoadError(friendlyErrorMessage(e, 'Your conversations could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!currentUser || currentUser.role === 'cashier') return;
    void load();
    const onAlert = (e: Event) => {
      if ((e as CustomEvent<AppNotification[]>).detail.some((n) => n.kind === 'support_reply')) void load();
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onAlert);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, onAlert);
  }, [currentUser, load]);

  const openTicket = (id: string | null) => setParams(id ? { ticket: id } : {});
  const startNew = () => setParams({ new: '1' });

  if (!sessionLoading && !currentUser) return <Navigate to="/login" replace />;
  if (currentUser?.role === 'cashier') return <Navigate to="/" replace />;

  const showDetail = Boolean(ticketId) || composing;

  return (
    <div className="min-h-screen bg-[rgb(var(--page-bg))]">
      <header className="sticky top-0 z-20 h-16 bg-white/85 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between px-4 sm:px-8">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandMark className="w-8 h-8 flex-shrink-0" />
          <span className="text-slate-950 font-display text-[16px] font-bold truncate">GeoStella</span>
        </div>
        <Link to="/businesses" className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">
          <i className="ri-arrow-left-line" aria-hidden="true"></i>
          Your businesses
        </Link>
      </header>
      <SupportButton listenerOnly />

      <main className="px-4 py-8 sm:px-8">
        <div className="mx-auto w-full max-w-[1100px] space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-slate-950 font-display text-[26px] font-bold leading-tight">Support</h1>
              <p className="text-slate-500 text-sm mt-1">Message the GeoStella team about billing, problems or ideas. We reply here and by email.</p>
            </div>
            <button type="button" onClick={startNew} className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 cursor-pointer">
              <i className="ri-add-line" aria-hidden="true"></i>
              New conversation
            </button>
          </div>

          {loadError ? (
            <section className="bg-white border border-slate-200 rounded-2xl p-6">
              <p className="text-sm text-slate-700">{loadError}</p>
              <button type="button" onClick={() => { setLoading(true); void load(); }} className="mt-4 h-9 px-4 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer">Try again</button>
            </section>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
              <section className={`bg-white border border-slate-200 rounded-2xl overflow-hidden ${showDetail ? 'hidden lg:block' : ''}`}>
                <ul className="divide-y divide-slate-100 max-h-[70vh] overflow-y-auto">
                  {tickets.length === 0 && (
                    <li className="px-5 py-10 text-center text-sm text-slate-500">
                      {loading || sessionLoading ? 'Loading…' : 'No conversations yet. Start one and we’ll get back to you here.'}
                    </li>
                  )}
                  {tickets.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => openTicket(t.id)}
                        aria-current={t.id === ticketId ? 'true' : undefined}
                        className={`block w-full px-4 py-3 text-left hover:bg-slate-50 cursor-pointer ${t.id === ticketId ? 'bg-indigo-50/70' : ''}`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className={`truncate text-[13.5px] ${t.unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'}`}>{t.subject}</span>
                          <span className="shrink-0 text-[11px] text-slate-400">{timeAgo(t.last_message_at)}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <span className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset ${STATUS_STYLE[t.status]}`}>{statusLabel(t.status, 'owner')}</span>
                          <span className="min-w-0 flex-1 truncate text-xs text-slate-500">
                            {t.last_message ? `${t.last_message.from_admin ? 'Support: ' : 'You: '}${t.last_message.body}` : ''}
                          </span>
                          {t.unread > 0 && <span className="min-w-[20px] rounded-full bg-indigo-600 px-1.5 text-center text-[10.5px] font-bold leading-5 text-white">{t.unread}</span>}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>

              <div className={showDetail ? '' : 'hidden lg:block'}>
                {composing ? (
                  <NewConversation
                    ownerId={currentUser?.id ?? ''}
                    onCancel={() => openTicket(null)}
                    onCreated={(thread) => { void load(); openTicket(thread.ticket.id); }}
                  />
                ) : ticketId ? (
                  <Thread key={ticketId} ticketId={ticketId} ownerId={currentUser?.id ?? ''} onBack={() => openTicket(null)} onChanged={load} />
                ) : (
                  <section className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
                    <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                      <i className="ri-customer-service-2-line text-xl" aria-hidden="true"></i>
                    </div>
                    <h2 className="text-base font-bold text-slate-900">How can we help?</h2>
                    <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-500">Pick a conversation, or start a new one. You&apos;ll hear a chime when we reply.</p>
                  </section>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function FilePicker({ file, onChange }: { file: File | null; onChange: (file: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => { onChange(e.target.files?.[0] ?? null); e.target.value = ''; }} />
      <button type="button" onClick={() => input.current?.click()} title="Attach a screenshot or PDF (up to 5 MB)" className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer">
        <i className="ri-attachment-2" aria-hidden="true"></i> Attach
      </button>
      {file && (
        <span className="flex min-w-0 items-center gap-1 rounded bg-slate-100 px-2 py-1 text-xs text-slate-700">
          <span className="truncate">{file.name}</span>
          <button type="button" onClick={() => onChange(null)} aria-label="Remove file" className="text-slate-400 hover:text-slate-700 cursor-pointer"><i className="ri-close-line" aria-hidden="true"></i></button>
        </span>
      )}
    </div>
  );
}

function NewConversation({ ownerId, onCancel, onCreated }: { ownerId: string; onCancel: () => void; onCreated: (thread: SupportThread) => void }) {
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<SupportCategory>('technical');
  const [businessId, setBusinessId] = useState('');
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [businesses, setBusinesses] = useState<{ id: string; business_name: string }[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!ownerId) return;
    void api.from('businesses').select('id,business_name').eq('owner_id', ownerId).neq('status', 'archived').order('business_name')
      .then(({ data }) => setBusinesses((data ?? []) as { id: string; business_name: string }[]));
  }, [ownerId]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (subject.trim().length < 3) { setError('Please give it a short subject.'); return; }
    if (!body.trim() && !file) { setError('Please write a message.'); return; }
    setSending(true);
    try {
      let attachment: SupportAttachment | null = null;
      if (file) attachment = await uploadSupportFile(ownerId, file);
      onCreated(await supportApi.create({ subject: subject.trim(), category, body: body.trim(), businessId: businessId || null, attachment }));
    } catch (err) {
      setError(friendlyErrorMessage(err, 'Your message could not be sent.'));
    } finally {
      setSending(false);
    }
  };

  const field = 'w-full h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20';

  return (
    <form onSubmit={submit} className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-slate-900 font-bold text-base">New conversation</h2>
        <button type="button" onClick={onCancel} className="text-sm font-semibold text-slate-500 hover:text-slate-800 cursor-pointer">Cancel</button>
      </div>
      <label className="block">
        <span className="text-xs font-semibold text-slate-600">Subject</span>
        <input value={subject} onChange={(e) => setSubject(e.target.value.slice(0, 150))} placeholder="e.g. Receipt printer prints blank pages" className={`${field} mt-1`} autoFocus />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs font-semibold text-slate-600">What is it about?</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as SupportCategory)} className={`${field} mt-1`}>
            {SUPPORT_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-xs font-semibold text-slate-600">Business (optional)</span>
          <select value={businessId} onChange={(e) => setBusinessId(e.target.value)} className={`${field} mt-1`}>
            <option value="">Not about one business</option>
            {businesses.map((b) => <option key={b.id} value={b.id}>{b.business_name}</option>)}
          </select>
        </label>
      </div>
      <label className="block">
        <span className="text-xs font-semibold text-slate-600">Message</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, SUPPORT_MAX_MESSAGE))} rows={6} placeholder="Tell us what happened, and what you expected." className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20" />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FilePicker file={file} onChange={setFile} />
        <button type="submit" disabled={sending} className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-60 cursor-pointer">
          <i className={sending ? 'ri-loader-4-line animate-spin' : 'ri-send-plane-2-line'} aria-hidden="true"></i>
          Send
        </button>
      </div>
    </form>
  );
}

function Thread({ ticketId, ownerId, onBack, onChanged }: { ticketId: string; ownerId: string; onBack: () => void; onChanged: () => void }) {
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [failed, setFailed] = useState('');
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    try {
      setThread(await supportApi.ticket(ticketId));
      setFailed('');
      window.dispatchEvent(new Event(SUPPORT_READ_EVENT));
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  useEffect(() => {
    const count = thread?.messages.length ?? 0;
    if (count !== lastCount.current) bottom.current?.scrollIntoView({ block: 'end' });
    lastCount.current = count;
  }, [thread]);

  const send = async () => {
    if (!body.trim() && !file) return;
    setSending(true);
    setError('');
    try {
      let attachment: SupportAttachment | null = null;
      if (file) attachment = await uploadSupportFile(ownerId, file);
      setThread(await supportApi.reply(ticketId, body.trim(), attachment));
      setBody('');
      setFile(null);
      onChanged();
    } catch (e) {
      setError(friendlyErrorMessage(e, 'Your message could not be sent.'));
    } finally {
      setSending(false);
    }
  };

  const setResolved = async (resolved: boolean) => {
    setError('');
    try {
      setThread(await supportApi.setResolved(ticketId, resolved));
      onChanged();
    } catch (e) {
      setError(friendlyErrorMessage(e, 'The conversation could not be updated.'));
    }
  };

  if (failed) return <section className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-700">{failed}</section>;
  if (!thread) return <section className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">Opening conversation…</section>;
  const t = thread.ticket;

  return (
    <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
      <div className="flex flex-wrap items-start gap-3 border-b border-slate-100 p-4">
        <button type="button" onClick={onBack} aria-label="Back to conversations" className="lg:hidden h-8 w-8 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer">
          <i className="ri-arrow-left-line" aria-hidden="true"></i>
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-bold text-slate-900">{t.subject}</h2>
            <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${STATUS_STYLE[t.status]}`}>{statusLabel(t.status, 'owner')}</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">#{t.number} · {categoryLabel(t.category)}{t.business_name ? ` · ${t.business_name}` : ''} · started {timeAgo(t.created_at)}</p>
        </div>
        {t.status === 'resolved' ? (
          <button type="button" onClick={() => void setResolved(false)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
            <i className="ri-restart-line" aria-hidden="true"></i> Open again
          </button>
        ) : (
          <button type="button" onClick={() => void setResolved(true)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
            <i className="ri-check-double-line" aria-hidden="true"></i> Mark resolved
          </button>
        )}
      </div>

      <div className="space-y-3 overflow-y-auto bg-slate-50/60 p-4" style={{ maxHeight: '58vh', minHeight: '240px' }}>
        {thread.messages.map((m) =>
          m.kind === 'event' ? (
            <p key={m.id} className="text-center text-[11.5px] text-slate-500">{m.body} · {timeAgo(m.created_at)}</p>
          ) : (
            <div key={m.id} className={`flex ${m.from_admin ? 'justify-start' : 'justify-end'}`}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${m.from_admin ? 'rounded-bl-md bg-white text-slate-800 ring-1 ring-slate-200' : 'rounded-br-md bg-indigo-600 text-white'}`}>
                <p className={`mb-0.5 text-[11px] font-semibold ${m.from_admin ? 'text-indigo-600' : 'text-indigo-100'}`}>
                  {m.from_admin ? `${m.author_name} · GeoStella support` : 'You'}
                </p>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                {m.attachment && <AttachmentLink attachment={m.attachment} light={!m.from_admin} />}
                <p className={`mt-1 text-[10.5px] ${m.from_admin ? 'text-slate-400' : 'text-indigo-200'}`}>
                  {new Date(m.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
            </div>
          ),
        )}
        <div ref={bottom} />
      </div>

      <form className="space-y-2 border-t border-slate-100 p-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value.slice(0, SUPPORT_MAX_MESSAGE))}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
          rows={3}
          placeholder={t.status === 'resolved' ? 'Write to open this again…' : 'Write a message…'}
          aria-label="Message"
          className="w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FilePicker file={file} onChange={setFile} />
          <button type="submit" disabled={sending || (!body.trim() && !file)} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-60 cursor-pointer">
            <i className={sending ? 'ri-loader-4-line animate-spin' : 'ri-send-plane-2-line'} aria-hidden="true"></i>
            Send
          </button>
        </div>
      </form>
    </section>
  );
}

function AttachmentLink({ attachment, light }: { attachment: SupportAttachment; light: boolean }) {
  const url = attachmentUrl(attachment);
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer" className={`mt-2 block ${light ? 'text-white' : 'text-indigo-700'}`}>
      {attachment.type.startsWith('image/') ? (
        <img src={url} alt={attachment.name} className="max-h-56 rounded-lg border border-black/10 object-contain" />
      ) : (
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold underline">
          <i className="ri-file-pdf-2-line" aria-hidden="true"></i> {attachment.name}
        </span>
      )}
    </a>
  );
}
