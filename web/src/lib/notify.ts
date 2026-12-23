import type { Activity } from '../../../shared/types.ts';
import { app, socket } from './app.ts';
import { navigate } from './router.ts';
import { settings } from './settings.ts';
import { ring } from './sound.ts';
import { readAloud } from './speech.ts';
import { hushes } from './streamer.ts';

let viewed: string | null = null;
/** A sala que está aberta na frente da pessoa. */
export const setViewedRoom = (id: string | null) => void (viewed = id);
export const isViewing = (id: string) => viewed === id && document.visibilityState === 'visible' && document.hasFocus();

function wanted({ room, mention }: Activity): boolean {
  if (settings.get().mutedRooms.includes(room.id)) return false;
  if (room.kind === 'dm') return true;
  const level = app.get().servers.find((s) => s.id === room.serverId)?.notify ?? 'all';
  return level === 'all' || (level === 'mentions' && mention);
}

socket.on('activity', (activity) => {
  const { room, message, mention } = activity;
  const heard = message.author.id !== app.get().me?.id && app.get().me?.status !== 'dnd' && !hushes('streamerSounds') && !settings.get().mutedRooms.includes(room.id);
  if (heard) readAloud(activity, viewed === room.id);
  if (isViewing(room.id)) return;
  app.set((s) => {
    const now = s.unread[room.id] ?? { count: 0, mentions: 0 };
    return { unread: { ...s.unread, [room.id]: { count: now.count + 1, mentions: now.mentions + (mention ? 1 : 0) } } };
  });
  if (!wanted(activity)) return;
  ring.message();
  const { desktopNotify, notifyPreview } = settings.get();
  if (!desktopNotify || hushes('streamerNotify') || app.get().me?.status === 'dnd' || !('Notification' in window) || Notification.permission !== 'granted' || document.hasFocus()) return;
  try {
    const note = new Notification(room.kind === 'dm' ? message.author.name : `${message.author.name}, ${room.title}`, {
      body: notifyPreview ? message.excerpt : 'Mandou uma mensagem.', tag: room.id, icon: message.author.avatar ?? '/favicon.svg',
    });
    note.onclick = () => {
      window.focus();
      navigate(room.path);
      note.close();
    };
  } catch {
    // Chrome no Android só aceita aviso por service worker. O som e o contador continuam valendo.
  }
});

/** Só o que merece número: conversas diretas e menções. */
export const badgeOf = (roomIds: string[], direct: boolean, unread = app.get().unread) =>
  roomIds.reduce((n, id) => n + (unread[id] ? (direct ? unread[id].count : unread[id].mentions) : 0), 0);
