import { io, type Socket } from 'socket.io-client';
import type { CallSummary, ClientEvents, DirectRoom, FriendsState, Invite, Me, PublicUser, ServerEvents, ServerInfo, ServerInvite, ServerMember, SiteConfig, Unread } from '../../../shared/types.ts';
import { api, ApiError, whenSignedOut } from './api.ts';
import { loadSettings, settings } from './settings.ts';
import { ring } from './sound.ts';
import { createStore } from './store.ts';

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

interface AppState {
  status: 'loading' | 'offline' | 'out' | 'in';
  config: SiteConfig;
  me: Me | null;
  synced: boolean;
  connected: boolean;
  friends: FriendsState;
  invites: Invite[];
  recents: CallSummary[];
  servers: ServerInfo[];
  serverInvites: ServerInvite[];
  members: Record<string, ServerMember[]>;
  dms: DirectRoom[];
  unread: Record<string, Unread>;
  typing: Record<string, { user: PublicUser; until: number }[]>;
  /** Janelas abertas por cima de tudo. */
  panel: Panel | null;
  /** Há uma versão mais nova do site do que a desta aba. */
  outdated: string | null;
  /** Pedidos que chegaram com a página aberta e ainda não foram respondidos. */
  freshRequests: string[];
  toasts: Toast[];
  confirm: { text: string; action: string; danger: boolean; done: (yes: boolean) => void } | null;
  ask: { title: string; label: string; value: string; max: number; done: (text: string | null) => void } | null;
}

export type Panel =
  | { name: 'settings'; page?: string }
  | { name: 'server'; id: string; page?: string }
  | { name: 'new-server' }
  | { name: 'search' }
  | { name: 'music' }
  | { name: 'profile'; userId: string };
export const openPanel = (panel: Panel | null) => app.set({ panel });

const empty = {
  me: null, synced: false, connected: false, invites: [], recents: [], freshRequests: [],
  servers: [], serverInvites: [], members: {}, dms: [], unread: {}, typing: {}, panel: null,
  friends: { friends: [], incoming: [], outgoing: [], blocked: [] },
};

export const app = createStore<AppState>({
  status: 'loading', config: { signupCodeRequired: false, maxUploadMb: 500, musicSearch: false }, outdated: null, toasts: [], confirm: null, ask: null, ...empty,
});

export const socket: Socket<ServerEvents, ClientEvents> = io({
  autoConnect: false, transports: ['websocket', 'polling'], reconnectionDelay: 500, reconnectionDelayMax: 3000, timeout: 8000,
});

let toastId = 0;
export function toast(text: string, action?: Toast['action']) {
  const id = ++toastId;
  app.set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text).slice(-2), { id, text, action }] }));
  setTimeout(() => dismissToast(id), action ? 9000 : 5000);
}
export const dismissToast = (id: number) => app.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

export const confirmAction = (text: string, action: string) =>
  new Promise<boolean>((resolve) => app.set({ confirm: { text, action, danger: !/^(Gerar|Passar|Voltar)/.test(action), done: (yes) => (app.set({ confirm: null }), resolve(yes)) } }));
/** Pergunta um texto curto. null = cancelou. */
export const askText = (title: string, label: string, value: string, max: number) =>
  new Promise<string | null>((resolve) => app.set({ ask: { title, label, value, max, done: (text) => (app.set({ ask: null }), resolve(text)) } }));

export async function start() {
  app.set({ status: 'loading' });
  try {
    app.set({ config: await api<SiteConfig>('GET', '/api/config') });
    signedIn((await api<{ user: Me }>('GET', '/api/me')).user);
  } catch (error) {
    app.set({ status: error instanceof ApiError && error.status === 401 ? 'out' : 'offline' });
  }
}

export function signedIn(user: PublicUser) {
  app.set({ status: 'in', me: user as Me });
  socket.connect();
}

const signOutHooks = new Set<() => void>();
export const beforeSignOut = (fn: () => void) => void signOutHooks.add(fn);

export function signedOut() {
  signOutHooks.forEach((fn) => fn());
  socket.disconnect();
  app.set({ status: 'out', ...empty });
}
whenSignedOut(signedOut);

socket.on('connect', () => app.set({ connected: true }));
socket.on('disconnect', (reason) => {
  app.set({ connected: false });
  // O servidor encerrou esta sessão (saiu em outra aba, por exemplo).
  if (reason === 'io server disconnect') void start();
});
socket.on('connect_error', (error) => {
  app.set({ connected: false });
  if (error.message === 'unauthorized') signedOut();
});
addEventListener('online', () => {
  if (app.get().status === 'in' && !socket.connected) socket.disconnect().connect();
});

socket.on('sync', ({ settings: saved, version, ...state }) => {
  const mine = document.querySelector<HTMLScriptElement>('script[type=module][src]');
  if (import.meta.env.PROD && version && mine && !mine.src.endsWith(version)) app.set({ outdated: version });
  const first = !app.get().synced;
  const hadInvites = first ? state.invites.map((i) => i.id) : app.get().invites.map((i) => i.id);
  app.set({ ...state, synced: true });
  if (first) loadSettings(saved);
  if (state.invites.some((i) => !hadInvites.includes(i.id))) ring.start();
});
socket.on('friends', (friends) => {
  const before = app.get().friends;
  const known = new Set([...before.incoming, ...before.friends].map((u) => u.id));
  const waiting = friends.incoming.map((u) => u.id);
  const fresh = waiting.filter((id) => !known.has(id));
  for (const user of friends.friends) if (before.outgoing.some((u) => u.id === user.id)) toast(`${user.name} aceitou seu pedido.`);
  app.set((s) => ({ friends, freshRequests: [...s.freshRequests.filter((id) => waiting.includes(id)), ...fresh] }));
  if (fresh.length) ring.once();
});
socket.on('invites', (invites) => {
  const before = app.get().invites.map((i) => i.id);
  app.set({ invites });
  if (invites.some((i) => !before.includes(i.id))) ring.start();
  if (invites.length === 0) ring.stop();
});
socket.on('me', (me) => app.set({ me }));
socket.on('servers', (servers) => app.set({ servers }));
socket.on('serverInvites', (serverInvites) => {
  const before = app.get().serverInvites.map((i) => i.id);
  app.set({ serverInvites });
  if (serverInvites.some((i) => !before.includes(i.id))) ring.once();
});
socket.on('server:voice', ({ serverId, voice }) => app.set((s) => ({ servers: s.servers.map((x) => (x.id === serverId ? { ...x, voice } : x)) })));
socket.on('server:members', ({ serverId, members }) => app.set((s) => ({ members: { ...s.members, [serverId]: members } })));
socket.on('dms', (dms) => app.set({ dms }));
socket.on('read', ({ callId, unread }) => app.set((s) => {
  const { [callId]: _, ...rest } = s.unread;
  return { unread: unread ? { ...rest, [callId]: unread } : rest };
}));
socket.on('typing', ({ callId, user }) => {
  const until = Date.now() + 4000;
  const alive = (list: { user: PublicUser; until: number }[] = []) => list.filter((t) => t.until > Date.now());
  app.set((s) => ({ typing: { ...s.typing, [callId]: [...alive(s.typing[callId]).filter((t) => t.user.id !== user.id), { user, until }] } }));
  setTimeout(() => app.set((s) => ({ typing: { ...s.typing, [callId]: alive(s.typing[callId]) } })), 4100);
});

export function loadMembers(serverId: string) {
  socket.emit('server:open', { serverId }, (reply) => reply.ok && app.set((s) => ({ members: { ...s.members, [serverId]: reply.members } })));
}
/** Abre a conversa com alguém. Devolve o caminho dela. */
export async function openDm(userId: string): Promise<string> {
  return `/dm/${(await api<{ id: string }>('POST', '/api/dms', { userId })).id}`;
}

socket.on('recents', (recents) => app.set({ recents }));
socket.on('invite:declined', (user) => toast(`${user.name} não pode agora.`));

// Título da aba avisa do convite mesmo com o site em segundo plano.
app.subscribe(() => {
  const { invites, unread, dms } = app.get();
  const first = invites[0];
  const direct = new Set(dms.map((d) => d.id));
  const news = Object.entries(unread).reduce((n, [id, u]) => n + (direct.has(id) ? u.count : u.mentions), 0);
  const title = first ? `${first.from.name} te chamou` : news && settings.get().titleBadge ? `(${news}) GLCORD` : 'GLCORD';
  if (document.title !== title) document.title = title;
});
