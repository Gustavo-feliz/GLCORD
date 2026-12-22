import { io, type Socket } from 'socket.io-client';
import type { CallSummary, ClientEvents, FriendsState, Invite, PublicUser, ServerEvents, SiteConfig } from '../../../shared/types.ts';
import { api, ApiError, whenSignedOut } from './api.ts';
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
  me: PublicUser | null;
  synced: boolean;
  connected: boolean;
  friends: FriendsState;
  invites: Invite[];
  recents: CallSummary[];
  /** Pedidos que chegaram com a página aberta e ainda não foram respondidos. */
  freshRequests: string[];
  toasts: Toast[];
  confirm: { text: string; action: string; done: (yes: boolean) => void } | null;
}

const empty = {
  me: null, synced: false, connected: false, invites: [], recents: [], freshRequests: [],
  friends: { friends: [], incoming: [], outgoing: [], blocked: [] },
};

export const app = createStore<AppState>({
  status: 'loading', config: { signupCodeRequired: false, maxUploadMb: 500 }, toasts: [], confirm: null, ...empty,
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
  new Promise<boolean>((resolve) => app.set({ confirm: { text, action, done: (yes) => (app.set({ confirm: null }), resolve(yes)) } }));

export async function start() {
  app.set({ status: 'loading' });
  try {
    app.set({ config: await api<SiteConfig>('GET', '/api/config') });
    signedIn((await api<{ user: PublicUser }>('GET', '/api/me')).user);
  } catch (error) {
    app.set({ status: error instanceof ApiError && error.status === 401 ? 'out' : 'offline' });
  }
}

export function signedIn(user: PublicUser) {
  app.set({ status: 'in', me: user });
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

socket.on('sync', ({ me, friends, invites, recents }) => {
  const hadInvites = app.get().synced ? app.get().invites.map((i) => i.id) : invites.map((i) => i.id);
  app.set({ me, friends, invites, recents, synced: true });
  if (invites.some((i) => !hadInvites.includes(i.id))) ring.start();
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
socket.on('recents', (recents) => app.set({ recents }));
socket.on('invite:declined', (user) => toast(`${user.name} não pode agora.`));

// Título da aba avisa do convite mesmo com o site em segundo plano.
app.subscribe(() => {
  const first = app.get().invites[0];
  const title = first ? `${first.from.name} te chamou` : 'GLCORD';
  if (document.title !== title) document.title = title;
});
