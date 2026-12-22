import { useSyncExternalStore } from 'react';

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

export const callPath = (code: string) => `/c/${code}`;
export const callLink = (code: string) => `${location.origin}/c/${code}`;
