import { CHUNK_BYTES } from '../../../shared/constants.ts';
import type { ChatMessage, UploadStatus } from '../../../shared/types.ts';
import { call } from '../call/engine.ts';
import { api, ApiError, errorText } from '../lib/api.ts';
import { app, socket, toast } from '../lib/app.ts';
import { createStore } from '../lib/store.ts';

export interface Outgoing {
  clientId: string;
  callId: string;
  text: string;
  replyTo?: number;
  file?: File;
  sent: number;
  status: 'queued' | 'sending' | 'offline' | 'failed';
  error?: string;
}

interface ChatState {
  callId: string | null;
  messages: ChatMessage[];
  more: boolean;
  loading: boolean;
  error: string | null;
  outgoing: Outgoing[];
  open: boolean;
  unread: number;
}

const empty = { callId: null, messages: [], more: false, loading: false, error: null, outgoing: [], open: false, unread: 0 };
export const chat = createStore<ChatState>(empty);

const merge = (a: ChatMessage[], b: ChatMessage[]) => [...new Map([...a, ...b].map((m) => [m.id, m])).values()].sort((x, y) => x.id - y.id);

async function load(before?: number) {
  const { callId, loading } = chat.get();
  if (!callId || loading) return;
  chat.set({ loading: true, error: null });
  try {
    const page = await api<{ messages: ChatMessage[]; more: boolean }>('GET', `/api/calls/${callId}/messages${before ? `?before=${before}` : ''}`);
    if (chat.get().callId !== callId) return;
    chat.set((s) => {
      const gap = !before && s.messages.length > 0 && page.messages.length > 0 && page.messages[0]!.id > s.messages.at(-1)!.id && page.more;
      // Ficou fora tempo demais e há um buraco no meio: recomeça da página mais nova.
      const messages = gap ? page.messages : merge(s.messages, page.messages);
      return { messages, more: before || gap || s.messages.length === 0 ? page.more : s.more };
    });
  } catch (error) {
    if (chat.get().callId === callId) chat.set({ error: errorText(error) });
  } finally {
    if (chat.get().callId === callId) chat.set({ loading: false });
  }
}

// O chat acompanha a chamada em que a pessoa está.
call.subscribe(() => {
  const { phase, call: details } = call.get();
  const callId = phase === 'in' ? details!.id : phase === 'idle' ? null : chat.get().callId;
  if (callId === chat.get().callId) return;
  for (const item of chat.get().outgoing) cancel(item.clientId);
  chat.set({ ...empty, callId, open: chat.get().open });
  if (callId) void load();
});

socket.on('chat:new', (message) => {
  if (message.callId !== chat.get().callId) return;
  const mine = message.author.id === app.get().me?.id;
  chat.set((s) => ({
    messages: merge(s.messages, [message]),
    outgoing: mine ? s.outgoing.filter((o) => o.clientId !== message.clientId) : s.outgoing,
    unread: mine || s.open ? s.unread : s.unread + 1,
  }));
});
socket.on('chat:update', (message) => {
  if (message.callId === chat.get().callId) applyUpdate(message);
});

function applyUpdate(message: ChatMessage) {
  chat.set((s) => ({
    messages: s.messages.map((m) => {
      if (m.id === message.id) return message;
      return m.replyTo?.id === message.id && message.deleted ? { ...m, replyTo: { ...m.replyTo, excerpt: 'mensagem apagada' } } : m;
    }),
  }));
}

socket.on('sync', () => {
  if (chat.get().callId) void load();
  for (const o of chat.get().outgoing) if (o.status === 'offline') void run(o.clientId);
});

// ── Envio ───────────────────────────────────────────────────────────────────

const MAX_PARALLEL = 2;
const running = new Map<string, { xhr?: XMLHttpRequest; uploadId?: string; cancelled: boolean }>();
const find = (id: string) => chat.get().outgoing.find((o) => o.clientId === id);
const patch = (id: string, change: Partial<Outgoing>) =>
  chat.set((s) => ({ outgoing: s.outgoing.map((o) => (o.clientId === id ? { ...o, ...change } : o)) }));

export const sizeText = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / 1024 / 1024;
  return mb < 1024 ? `${mb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${(mb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} GB`;
};

function add(item: Pick<Outgoing, 'text' | 'replyTo' | 'file'>) {
  const { callId } = chat.get();
  if (!callId) return;
  const clientId = crypto.randomUUID();
  chat.set((s) => ({ outgoing: [...s.outgoing, { ...item, clientId, callId, sent: 0, status: 'queued' }] }));
  if (item.file) pump();
  else void run(clientId);
}

function pump() {
  const files = chat.get().outgoing.filter((o) => o.file);
  const free = MAX_PARALLEL - files.filter((o) => o.status === 'sending' || o.status === 'offline').length;
  for (const o of files.filter((f) => f.status === 'queued').slice(0, Math.max(0, free))) void run(o.clientId);
}

async function run(clientId: string) {
  const item = find(clientId);
  if (!item || running.has(clientId)) return;
  const job: { xhr?: XMLHttpRequest; uploadId?: string; cancelled: boolean } = { cancelled: false };
  running.set(clientId, job);
  patch(clientId, { status: 'sending', error: undefined });
  try {
    const fileId = item.file && (await uploadFile(item, job));
    if (job.cancelled) return;
    const message = await untilOnline(clientId, job, () => api<ChatMessage>('POST', `/api/calls/${item.callId}/messages`, {
      clientId, text: item.text, replyTo: item.replyTo, fileId: fileId || undefined,
    }));
    if (!message) return;
    chat.set((s) => ({
      messages: s.callId === item.callId ? merge(s.messages, [message]) : s.messages,
      outgoing: s.outgoing.filter((o) => o.clientId !== clientId),
    }));
  } catch (error) {
    if (!job.cancelled) patch(clientId, { status: 'failed', error: errorText(error) });
  } finally {
    running.delete(clientId);
    pump();
  }
}

/** Repete enquanto o problema for só falta de conexão. Outros erros sobem. */
async function untilOnline<T>(clientId: string, job: { cancelled: boolean }, task: () => Promise<T>): Promise<T | undefined> {
  for (let wait = 1000; !job.cancelled; wait = Math.min(wait * 1.6, 6000)) {
    try {
      const result = await task();
      patch(clientId, { status: 'sending' });
      return result;
    } catch (error) {
      if (!(error instanceof ApiError) || (error.status !== 0 && error.status < 502)) throw error;
      if (job.cancelled) return undefined;
      patch(clientId, { status: 'offline' });
      await new Promise<void>((resolve) => {
        const go = () => (clearTimeout(timer), removeEventListener('online', go), resolve());
        const timer = setTimeout(go, wait);
        addEventListener('online', go);
      });
    }
  }
  return undefined;
}

async function uploadFile(item: Outgoing, job: { xhr?: XMLHttpRequest; uploadId?: string; cancelled: boolean }): Promise<string | undefined> {
  const file = item.file!;
  const created = await untilOnline(item.clientId, job, () =>
    api<UploadStatus>('POST', `/api/calls/${item.callId}/uploads`, { name: file.name || 'arquivo', size: file.size }));
  if (!created) return undefined;
  job.uploadId = created.id;
  if (job.cancelled) return void discard(created.id);
  let status = created;
  while (!status.done && !job.cancelled) {
    let known = true;
    const next = await untilOnline(item.clientId, job, async () => {
      // Depois de uma queda, pergunta ao servidor quanto chegou e continua dali.
      if (!known) status = await api<UploadStatus>('GET', `/api/uploads/${created.id}`);
      if (status.done) return status;
      known = false;
      return sendChunk(status, file, job, (sent) => patch(item.clientId, { sent, status: 'sending' }));
    });
    if (!next) return undefined;
    status = next;
    patch(item.clientId, { sent: status.received });
  }
  return job.cancelled ? undefined : created.id;
}

function sendChunk(status: UploadStatus, file: File, job: { xhr?: XMLHttpRequest }, onSent: (bytes: number) => void): Promise<UploadStatus> {
  return new Promise((resolve, reject) => {
    // fetch não informa o progresso do envio; XMLHttpRequest informa.
    const xhr = new XMLHttpRequest();
    job.xhr = xhr;
    xhr.open('PUT', `/api/uploads/${status.id}?offset=${status.received}`);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.responseType = 'json';
    let lastMove = Date.now();
    const stalled = setInterval(() => Date.now() - lastMove > 20_000 && xhr.abort(), 2000);
    xhr.upload.onprogress = (e) => {
      lastMove = Date.now();
      onSent(status.received + e.loaded);
    };
    const offline = () => reject(new ApiError(0, 'Sem conexão com o servidor.'));
    xhr.onerror = xhr.onabort = offline;
    xhr.onloadend = () => clearInterval(stalled);
    xhr.onload = () => {
      const body = xhr.response as (UploadStatus & { error?: string }) | null;
      if (xhr.status === 200 && body) resolve(body);
      else if (xhr.status === 409 || xhr.status === 499) offline(); // Confere quanto chegou e segue.
      else reject(new ApiError(xhr.status, body?.error ?? 'O servidor não aceitou o arquivo.'));
    };
    xhr.send(file.slice(status.received, status.received + CHUNK_BYTES));
  });
}

const discard = (uploadId: string) => {
  // Se falhar, o servidor limpa sozinho os envios abandonados.
  api('DELETE', `/api/uploads/${uploadId}`).catch(() => {});
};

export function cancel(clientId: string) {
  const job = running.get(clientId);
  if (job) {
    job.cancelled = true;
    job.xhr?.abort();
    if (job.uploadId) discard(job.uploadId);
  }
  chat.set((s) => ({ outgoing: s.outgoing.filter((o) => o.clientId !== clientId) }));
}

export const chatActions = {
  sendText: (text: string, replyTo?: number) => add({ text, replyTo }),
  sendFiles(files: Iterable<File>, replyTo?: number) {
    const limit = app.get().config.maxUploadMb;
    for (const file of files) {
      if (file.size > limit * 1024 * 1024) toast(`Esse arquivo passa de ${limit} MB.`);
      else if (file.size === 0) toast(`"${file.name}" está vazio ou é uma pasta.`);
      else add({ text: '', file, replyTo });
    }
  },
  retry: (clientId: string) => void run(clientId),
  loadOlder: () => void load(chat.get().messages[0]?.id),
  reload: () => void load(),
  setOpen: (open: boolean) => chat.set({ open, ...(open ? { unread: 0 } : {}) }),
  async react(message: ChatMessage, emoji: string) {
    const mine = message.reactions.find((r) => r.emoji === emoji)?.users.includes(app.get().me!.id) ?? false;
    applyUpdate(await api<ChatMessage>('PUT', `/api/messages/${message.id}/reactions`, { emoji, on: !mine }));
  },
  remove: (message: ChatMessage) => api('DELETE', `/api/messages/${message.id}`),
};
