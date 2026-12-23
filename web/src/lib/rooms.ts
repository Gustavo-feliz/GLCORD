import type { CallDetails, ServerInfo } from '../../../shared/types.ts';
import { PERMS } from '../../../shared/constants.ts';
import { call, engine } from '../call/engine.ts';
import { devices } from '../call/media.ts';
import { api, errorText } from './api.ts';
import { app, openDm, socket, toast } from './app.ts';
import { navigate, roomPath } from './router.ts';
import { audioContext } from './sound.ts';

/** Entra direto na voz de um canal ou conversa, sem passar pela tela de teste. */
export async function enterVoice(roomId: string): Promise<boolean> {
  if (call.get().phase !== 'idle' && call.get().call?.id === roomId) return true;
  audioContext();
  try {
    const details = await api<CallDetails>('GET', `/api/calls/${roomId}`);
    devices.prepare();
    navigate(roomPath(details));
    return await new Promise((resolve) => engine.join(details, (error) => {
      if (error) {
        toast(error);
        devices.stopAll();
      }
      resolve(!error);
    }));
  } catch (error) {
    toast(errorText(error));
    return false;
  }
}

/** Liga para alguém dentro da conversa de vocês. */
export async function ringPerson(userId: string) {
  const path = await openDm(userId);
  const id = path.slice(4);
  if (await enterVoice(id)) await api('POST', `/api/calls/${id}/invites`, { userId });
}

socket.on('call:move', ({ callId }) => {
  toast('Quem cuida do servidor te levou para outro canal.');
  void enterVoice(callId);
});

export const can = (server: ServerInfo, perm: keyof typeof PERMS) => (server.perms & PERMS[perm]) !== 0;
export const isOwner = (server: ServerInfo) => server.ownerId === app.get().me?.id;

/** Apelido da pessoa neste servidor, ou o nome dela. */
export const nameIn = (serverId: string | null | undefined, user: { id: string; name: string }) =>
  (serverId && app.get().members[serverId]?.find((m) => m.user.id === user.id)?.nickname) || user.name;

/** Cor do nome: a do primeiro cargo da pessoa. */
export const tintIn = (server: ServerInfo) => (userId: string): string | undefined => {
  const mine = app.get().members[server.id]?.find((m) => m.user.id === userId)?.roleIds;
  return server.roles.find((r) => mine?.includes(r.id))?.color;
};

/** Canais agrupados por seção, na ordem em que as seções aparecem. */
export function sectionsOf(server: ServerInfo) {
  const groups = new Map<string, ServerInfo['channels']>();
  for (const c of server.channels) groups.set(c.section, [...(groups.get(c.section) ?? []), c]);
  return [...groups];
}
