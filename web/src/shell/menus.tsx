import type { Channel, PublicUser, ServerInfo } from '../../../shared/types.ts';
import { call } from '../call/engine.ts';
import { api, errorText } from '../lib/api.ts';
import { app, askText, confirmAction, openDm, openPanel, socket, toast } from '../lib/app.ts';
import { can, isOwner, ringPerson } from '../lib/rooms.ts';
import { navigate, serverLink } from '../lib/router.ts';
import { setSettings, settings } from '../lib/settings.ts';
import { Volume } from '../screens/PersonDialog.tsx';
import type { MenuEntry } from '../ui/ContextMenu.tsx';
import { AddPerson, Bell, BellOff, Chat, Check, Clock, Copy, Crown, Gear, Hangup, Leave, Pencil, Phone, Plus, Trash, User, Wave } from '../ui/icons.tsx';

const attempt = (task: Promise<unknown>) => void task.catch((e: unknown) => toast(errorText(e)));
export const copyText = (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => toast(done), () => toast('O navegador não deixou copiar.'));
const idEntry = (id: string): MenuEntry => settings.get().developer && { label: 'Copiar ID', icon: <Copy />, run: () => copyText(id, 'ID copiado.') };

export const TIMEOUTS: [number, string][] = [[1, '1 minuto'], [5, '5 minutos'], [10, '10 minutos'], [60, '1 hora'], [1440, '1 dia'], [10080, '1 semana']];
const patchMember = (server: ServerInfo, userId: string, patch: object) => api('PATCH', `/api/servers/${server.id}/members/${userId}`, patch);

export async function changeNickname(server: ServerInfo, user: PublicUser) {
  const mine = user.id === app.get().me!.id;
  const now = app.get().members[server.id]?.find((m) => m.user.id === user.id)?.nickname ?? '';
  const nickname = await askText(mine ? 'Seu apelido aqui' : `Apelido de ${user.name}`, `Só vale em ${server.name}. Deixe vazio para usar o nome.`, now, 24);
  if (nickname !== null && nickname !== now) attempt(patchMember(server, user.id, { nickname }));
}
export async function removeMember(server: ServerInfo, user: PublicUser, ban: boolean) {
  const text = ban ? `${user.name} sai de ${server.name} e não consegue voltar, nem com convite.` : `${user.name} sai de ${server.name}. Pode voltar com um convite.`;
  if (await confirmAction(text, ban ? 'Banir' : 'Expulsar')) await api('DELETE', `/api/servers/${server.id}/members/${user.id}${ban ? '?banir' : ''}`);
}

/** Botão direito em uma pessoa, em qualquer lugar. */
export function personMenu(user: PublicUser, server?: ServerInfo): MenuEntry[] {
  const { me, friends, members } = app.get();
  const mine = user.id === me!.id;
  const has = (list: { id: string }[]) => list.some((u) => u.id === user.id);
  const member = server && members[server.id]?.find((m) => m.user.id === user.id);
  const voice = server && Object.entries(server.voice).find(([, list]) => list.some((p) => p.user.id === user.id))?.[0];
  const above = server && !mine && can(server, 'members') && user.id !== server.ownerId;
  const near = !mine && call.get().peers.some((p) => p.user.id === user.id);
  const go = async () => navigate(await openDm(user.id));
  return [
    { label: 'Ver perfil', icon: <User />, run: () => openPanel({ name: 'profile', userId: user.id }) },
    !mine && { label: 'Mandar mensagem', icon: <Chat />, run: () => attempt(go()) },
    has(friends.friends) && { label: 'Ligar', icon: <Phone />, run: () => attempt(ringPerson(user.id)) },
    near && '-',
    near && <div className="px-2.5 pt-1"><Volume id={user.id} label="Volume da voz" /></div>,
    '-',
    server && member && (mine || above) && { label: mine ? 'Mudar meu apelido aqui' : 'Mudar apelido', icon: <Pencil />, run: () => void changeNickname(server, user) },
    server && member && isOwner(server) && server.roles.length > 0 && {
      label: 'Cargos', icon: <Crown />, items: server.roles.map((r) => {
        const on = member.roleIds.includes(r.id);
        return { label: r.name, checked: on, run: () => attempt(api('PUT', `/api/servers/${server.id}/members/${user.id}/roles`, { roleIds: on ? member.roleIds.filter((x) => x !== r.id) : [...member.roleIds, r.id] })) };
      }),
    },
    above && voice && {
      label: 'Levar para outro canal', icon: <Wave />,
      items: server.channels.filter((c) => c.kind === 'voice' && c.id !== voice).map((c) => ({ label: c.name, run: () => attempt(api('POST', `/api/servers/${server.id}/voice/${user.id}`, { to: c.id })) })),
    },
    above && voice && { label: 'Tirar da voz', icon: <Hangup />, danger: true, run: () => attempt(api('POST', `/api/servers/${server.id}/voice/${user.id}`, { to: null })) },
    above && member && (member.timeoutUntil
      ? { label: 'Tirar do castigo', icon: <Clock />, run: () => attempt(patchMember(server, user.id, { timeoutMinutes: 0 })) }
      : { label: 'Colocar de castigo', icon: <Clock />, items: TIMEOUTS.map(([minutes, label]) => ({ label, about: minutes === 1 ? 'Não escreve nem entra na voz' : undefined, run: () => attempt(patchMember(server, user.id, { timeoutMinutes: minutes })) })) }),
    above && { label: `Expulsar ${user.name}`, icon: <Leave />, danger: true, run: () => attempt(removeMember(server, user, false)) },
    above && { label: `Banir ${user.name}`, icon: <Trash />, danger: true, run: () => attempt(removeMember(server, user, true)) },
    '-',
    !mine && !has(friends.friends) && !has(friends.outgoing) && { label: has(friends.incoming) ? 'Aceitar amizade' : 'Adicionar amigo', icon: <AddPerson />, run: () => attempt(api('POST', '/api/friends', { userId: user.id })) },
    has(friends.friends) && { label: 'Remover amigo', danger: true, run: async () => (await confirmAction(`${user.name} sai da sua lista de amigos.`, 'Remover')) && attempt(api('DELETE', `/api/friends/${user.id}`)) },
    !mine && (has(friends.blocked)
      ? { label: 'Desbloquear', run: () => attempt(api('DELETE', `/api/blocks/${user.id}`)) }
      : { label: 'Bloquear', danger: true, run: async () => (await confirmAction(`${user.name} não vai mais te achar, te chamar nem ver se você está online.`, 'Bloquear')) && attempt(api('PUT', `/api/blocks/${user.id}`)) }),
    idEntry(user.id),
  ];
}

const markRead = (ids: string[]) => {
  for (const id of ids) if (app.get().unread[id]) socket.emit('read', { callId: id, id: Number.MAX_SAFE_INTEGER }); // O servidor para na última mensagem.
};

export async function leaveServer(server: ServerInfo) {
  if (!(await confirmAction(`Você sai de ${server.name}. Para voltar vai precisar de um convite.`, 'Sair do servidor'))) return;
  await api('POST', `/api/servers/${server.id}/leave`).then(() => navigate('/'), (e: unknown) => toast(errorText(e)));
}

export function serverMenu(server: ServerInfo): MenuEntry[] {
  const go = (page: string) => () => openPanel({ name: 'server', id: server.id, page });
  const rooms = server.channels.map((c) => c.id);
  const level = (id: ServerInfo['notify'], label: string) => ({ label, checked: server.notify === id, run: () => attempt(api('PUT', `/api/servers/${server.id}/notify`, { level: id })) });
  const me = app.get().me!;
  return [
    rooms.some((id) => app.get().unread[id]) && { label: 'Marcar como lido', icon: <Check />, run: () => markRead(rooms) },
    '-',
    can(server, 'invite') && { label: 'Convidar pessoas', icon: <AddPerson />, run: go('convites') },
    can(server, 'invite') && { label: 'Copiar link do convite', icon: <Copy />, run: () => copyText(serverLink(server.code), 'Link copiado.') },
    '-',
    { label: 'Avisos', icon: <Bell />, items: [level('all', 'Todas as mensagens'), level('mentions', 'Só quando me citarem'), level('none', 'Nada')] },
    { label: 'Mudar meu apelido aqui', icon: <Pencil />, run: () => void changeNickname(server, me) },
    '-',
    can(server, 'channels') && { label: 'Criar canal', icon: <Plus />, run: go('canais') },
    { label: can(server, 'server') ? 'Configurações do servidor' : 'Sobre o servidor', icon: <Gear />, run: go('geral') },
    '-',
    !isOwner(server) && { label: 'Sair do servidor', icon: <Leave />, danger: true, run: () => void leaveServer(server) },
    idEntry(server.id),
  ];
}

export const toggleMuted = (id: string) => {
  const { mutedRooms } = settings.get();
  setSettings({ mutedRooms: mutedRooms.includes(id) ? mutedRooms.filter((x) => x !== id) : [...mutedRooms, id] });
};

export function channelMenu(server: ServerInfo, channel: Channel): MenuEntry[] {
  const muted = settings.get().mutedRooms.includes(channel.id);
  return [
    app.get().unread[channel.id] && { label: 'Marcar como lido', icon: <Check />, run: () => markRead([channel.id]) },
    channel.kind === 'text' && { label: muted ? 'Voltar a avisar' : 'Silenciar canal', icon: muted ? <Bell /> : <BellOff />, run: () => toggleMuted(channel.id) },
    { label: 'Copiar link', icon: <Copy />, run: () => copyText(`${location.origin}/s/${server.id}/${channel.id}`, 'Link copiado.') },
    '-',
    can(server, 'channels') && { label: 'Editar canal', icon: <Gear />, run: () => openPanel({ name: 'server', id: server.id, page: `canais:${channel.id}` }) },
    can(server, 'channels') && { label: 'Apagar canal', icon: <Trash />, danger: true, run: async () => (await confirmAction(`O canal ${channel.name} some com todas as mensagens e arquivos.`, 'Apagar canal')) && attempt(api('DELETE', `/api/channels/${channel.id}`)) },
    idEntry(channel.id),
  ];
}
