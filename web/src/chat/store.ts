import { CHUNK_BYTES } from '../../../shared/constants.ts';
import type { ChatMessage, UploadStatus } from '../../../shared/types.ts';
import { call } from '../call/engine.ts';
import { api, ApiError, errorText } from '../lib/api.ts';
import { app, beforeSignOut, socket, toast } from '../lib/app.ts';
import { isViewing, setViewedRoom } from '../lib/notify.ts';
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

export interface Room {
  messages: ChatMessage[];
  more: boolean;
  loading: boolean;
  error: string | null;
  loaded: boolean;
}

interface ChatState {
  rooms: Record<string, Room>;
  outgoing: Outgoing[];
  /** Painel do chat ao lado da chamada. */
  open: boolean;
  replyTo: ChatMessage | null;
  editing: number | null;
}

const emptyRoom: Room = { messages: [], more: false, loading: false, error: null, loaded: false };
export const chat = createStore<ChatState>({ rooms: {}, outgoing: [], open: false, replyTo: null, editing: null });
export const roomOf = (id: string, state = chat.get()) => state.rooms[id] ?? emptyRoom;
const setRoom = (id: string, change: Partial<Room> | ((room: Room) => Partial<Room>)) =>
  chat.set((s) => {
    const room = roomOf(id, s);
    return { rooms: { ...s.rooms, [id]: { ...room, ...(typeof change === 'function' ? change(room) : change) } } };
  });

const merge = (a: ChatMessage[], b: ChatMessage[]) => [...new Map([...a, ...b].map((m) => [m.id, m])).values()].sort((x, y) => x.id - y.id);

async function load(id: string, before?: number) {
  if (roomOf(id).loading) return;
  setRoom(id, { loading: true, error: null });
  try {
    const page = await api<{ messages: ChatMessage[]; more: boolean }>('GET', `/api/calls/${id}/messages${before ? `?before=${before}` : ''}`);
    setRoom(id, (r) => {
      // Ficou fora tempo demais e há um buraco no meio: recomeça da página mais nova.
      const gap = !before && r.messages.length > 0 && page.messages.length > 0 && page.messages[0]!.id > r.messages.at(-1)!.id && page.more;
      return { messages: gap ? page.messages : merge(r.messages, page.messages), more: before || gap || r.messages.length === 0 ? page.more : r.more, loaded: true };
    });
  } catch (error) {
    setRoom(id, { error: errorText(error) });
  } finally {
    setRoom(id, { loading: false });
  }
}

/** Salas abertas na tela agora. Só elas recebem mensagem por mensagem. */
const opened = new Map<string, number>();
const subscribe = (id: string) => socket.emit('call:subscribe', { callId: id }, (reply) => {
  if (reply.ok) void load(id);
  else setRoom(id, { error: reply.error });
});

export function openRoom(id: string): () => void {
  opened.set(id, (opened.get(id) ?? 0) + 1);
  if (opened.get(id) === 1 && socket.connected) subscribe(id);
  setViewedRoom(id);
  return () => {
    const left = opened.get(id)! - 1;
    if (left > 0) return void opened.set(id, left);
    opened.delete(id);
    setViewedRoom([...opened.keys()].at(-1) ?? null);
    if (call.get().call?.id !== id) socket.emit('call:unsubscribe', { callId: id });
  };
}

/** Marca como lido o que está na frente da pessoa. */
export function readRoom(id: string) {
  const last = roomOf(id).messages.at(-1)?.id;
  if (last && app.get().unread[id] && isViewing(id)) socket.emit('read', { callId: id, id: last });
}

socket.on('chat:new', (message) => {
  const mine = message.author.id === app.get().me?.id;
  // Mandou a mensagem: parou de escrever.
  app.set((s) => ({ typing: { ...s.typing, [message.callId]: (s.typing[message.callId] ?? []).filter((t) => t.user.id !== message.author.id) } }));
  if (chat.get().rooms[message.callId]) setRoom(message.callId, (r) => ({ messages: merge(r.messages, [message]) }));
  if (mine) chat.set((s) => ({ outgoing: s.outgoing.filter((o) => o.clientId !== message.clientId) }));
});
socket.on('chat:update', applyUpdate);

function applyUpdate(message: ChatMessage) {
  if (!chat.get().rooms[message.callId]) return;
  setRoom(message.callId, (r) => ({
    messages: r.messages.map((m) => {
      if (m.id === message.id) return message;
      return m.replyTo?.id === message.id && message.deleted ? { ...m, replyTo: { ...m.replyTo, excerpt: 'mensagem apagada' } } : m;
    }),
  }));
}

socket.on('sync', () => {
  for (const id of opened.keys()) subscribe(id);
  for (const o of chat.get().outgoing) if (o.status === 'offline') void run(o.clientId);
});
beforeSignOut(() => {
  for (const item of chat.get().outgoing) cancel(item.clientId);
  opened.clear();
  chat.set({ rooms: {}, outgoing: [], open: false, replyTo: null, editing: null });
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

function add(item: Pick<Outgoing, 'callId' | 'text' | 'replyTo' | 'file'>) {
  const clientId = crypto.randomUUID();
  chat.set((s) => ({ outgoing: [...s.outgoing, { ...item, clientId, sent: 0, status: 'queued' }] }));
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
    if (chat.get().rooms[item.callId]) setRoom(item.callId, (r) => ({ messages: merge(r.messages, [message]) }));
    chat.set((s) => ({ outgoing: s.outgoing.filter((o) => o.clientId !== clientId) }));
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
  sendText: (callId: string, text: string, replyTo?: number) => add({ callId, text, replyTo }),
  sendFiles(callId: string, files: Iterable<File>, replyTo?: number) {
    const limit = app.get().config.maxUploadMb;
    for (const file of files) {
      if (file.size > limit * 1024 * 1024) toast(`Esse arquivo passa de ${limit} MB.`);
      else if (file.size === 0) toast(`"${file.name}" está vazio ou é uma pasta.`);
      else add({ callId, text: '', file, replyTo });
    }
  },
  retry: (clientId: string) => void run(clientId),
  loadOlder: (callId: string) => void load(callId, roomOf(callId).messages[0]?.id),
  reload: (callId: string) => void load(callId),
  setOpen: (open: boolean) => chat.set({ open }),
  async react(message: ChatMessage, emoji: string) {
    const mine = message.reactions.find((r) => r.emoji === emoji)?.users.includes(app.get().me!.id) ?? false;
    applyUpdate(await api<ChatMessage>('PUT', `/api/messages/${message.id}/reactions`, { emoji, on: !mine }));
  },
  edit: async (id: number, text: string) => applyUpdate(await api<ChatMessage>('PATCH', `/api/messages/${id}`, { text })),
  pin: async (message: ChatMessage, on: boolean) => applyUpdate(await api<ChatMessage>('PUT', `/api/messages/${message.id}/pin`, { on })),
  remove: (message: ChatMessage) => api('DELETE', `/api/messages/${message.id}`),
};
