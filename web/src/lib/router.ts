import { useSyncExternalStore } from 'react';
import type { CallDetails } from '../../../shared/types.ts';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
addEventListener('popstate', notify);

export function navigate(path: string, replace = false) {
  if (path === location.pathname) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  notify();
}

export const usePath = () =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => location.pathname);
export const currentPath = () => location.pathname;

export const callPath = (code: string) => `/c/${code}`;
export const callLink = (code: string) => `${location.origin}/c/${code}`;
export const serverLink = (code: string) => `${location.origin}/convite/${code}`;
export const roomPath = (room: Pick<CallDetails, 'id' | 'kind' | 'code' | 'serverId'>) =>
  room.kind === 'call' ? callPath(room.code) : room.kind === 'dm' ? `/dm/${room.id}` : `/s/${room.serverId}/${room.id}`;

export type Route =
  | { page: 'home' }
  | { page: 'call'; code: string }
  | { page: 'dm'; id: string }
  | { page: 'server'; id: string; channel: string | null }
  | { page: 'invite'; code: string }
  | { page: 'unknown' };

export function parseRoute(path: string): Route {
  const [, a, b, c] = path.split('/').map(decodeURIComponent);
  if (!a) return { page: 'home' };
  if (a === 'c' && b) return { page: 'call', code: b };
  if (a === 'dm' && b) return { page: 'dm', id: b };
  if (a === 's' && b) return { page: 'server', id: b, channel: c || null };
  if (a === 'convite' && b) return { page: 'invite', code: b };
  return { page: 'unknown' };
}
