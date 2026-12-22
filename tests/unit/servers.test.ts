import { afterAll, beforeAll, expect, test } from 'vitest';
import { PERMS } from '../../shared/constants.ts';
import type { Activity, DirectRoom, ServerInfo, ServerMember, SyncState } from '../../shared/types.ts';
import { once, Site, type Client } from './helpers.ts';

const site = new Site();
let ana: Client, bia: Client, caio: Client;
beforeAll(async () => {
  await site.start();
  [ana, bia, caio] = await Promise.all([site.person('Ana'), site.person('Bia'), site.person('Caio')]);
});
afterAll(() => site.stop());

const state = { mic: true, deaf: false, cam: false, screen: null, speaking: false, watching: null };
const sync = async (who: Client) => {
  const socket = who.socket();
  return { socket, state: await once<SyncState>(socket, 'sync') };
};
let n = 0;
const say = (who: Client, room: string, text: string, extra = {}) => who.api('POST', `/api/calls/${room}/messages`, { text, clientId: `s${n++}`, ...extra });
async function makeServer(owner: Client, ...members: Client[]) {
  const { id } = (await owner.api('POST', '/api/servers', { name: 'Os de sempre', color: '#4fb39a', template: 'amigos' })).body;
  const { state: s, socket } = await sync(owner);
  socket.disconnect();
  const info = s.servers.find((x) => x.id === id)!;
  for (const m of members) expect((await m.api('POST', '/api/servers/enter', { code: info.code })).status).toBe(200);
  return { ...info, text: info.channels.find((c) => c.kind === 'text')!, voice0: info.channels.find((c) => c.kind === 'voice')! };
}

test('criar com modelo, ver convite antes de entrar e entrar pelo link', async () => {
  const s = await makeServer(ana);
  expect(s.code).toMatch(/^SV-/);
  expect(s.channels.map((c) => c.name)).toEqual(['geral', 'vídeos', 'Sala', 'Cinema']);
  const seen = (await bia.api('POST', '/api/servers/preview', { code: `https://x/convite/${s.code}` })).body;
  expect(seen).toMatchObject({ name: 'Os de sempre', members: 1, joined: false });
  expect((await bia.api('GET', `/api/calls/${s.text.id}/messages`)).status).toBe(404);
  await bia.api('POST', '/api/servers/enter', { code: s.code });
  expect((await bia.api('GET', `/api/calls/${s.text.id}/messages`)).status).toBe(200);
  expect((await bia.api('POST', '/api/calls/enter', { code: s.code })).status).toBe(404);
});

test('quem está fora não lê, não ouve e não mexe em nada do servidor', async () => {
  const s = await makeServer(ana);
  for (const [method, url, body] of [
    ['GET', `/api/calls/${s.text.id}/messages`], ['GET', `/api/calls/${s.text.id}/pins`], ['GET', `/api/calls/${s.text.id}/search?q=oi`],
    ['PATCH', `/api/servers/${s.id}`, { name: 'Meu' }], ['DELETE', `/api/servers/${s.id}`], ['POST', `/api/servers/${s.id}/channels`, { kind: 'text', name: 'x', section: '' }],
    ['PATCH', `/api/channels/${s.text.id}`, { name: 'x' }], ['DELETE', `/api/channels/${s.text.id}`], ['POST', `/api/servers/${s.id}/invites`, { name: 'Caio' }],
    ['POST', `/api/servers/${s.id}/roles`, { name: 'x', color: '#ffffff', perms: 31 }], ['GET', `/api/servers/${s.id}/bans`], ['POST', `/api/servers/${s.id}/transfer`, { userId: bia.id }],
  ] as const) expect((await bia.api(method, url, body)).status, `${method} ${url}`).toBe(404);
  const { socket } = await sync(bia);
  expect((await socket.emitWithAck('server:open', { serverId: s.id })).ok).toBe(false);
  expect((await socket.emitWithAck('call:join', { callId: s.voice0.id, peerId: 'p', state })).ok).toBe(false);
  expect((await socket.emitWithAck('call:subscribe', { callId: s.text.id })).ok).toBe(false);
});

test('cargos: só o dono entrega, e cada permissão vale só para o que diz', async () => {
  const s = await makeServer(ana, bia, caio);
  const channel = () => bia.api('POST', `/api/servers/${s.id}/channels`, { kind: 'text', name: 'Novo Canal', section: 'Extra' });
  expect((await channel()).status).toBe(403);
  const { id: role } = (await ana.api('POST', `/api/servers/${s.id}/roles`, { name: 'Moderação', color: '#5aa9d6', perms: PERMS.channels | PERMS.messages })).body;
  expect((await bia.api('PUT', `/api/servers/${s.id}/members/${bia.id}/roles`, { roleIds: [role] })).status).toBe(403);
  expect((await bia.api('PATCH', `/api/roles/${role}`, { perms: 31 })).status).toBe(403);
  await ana.api('PUT', `/api/servers/${s.id}/members/${bia.id}/roles`, { roleIds: [role] });
  expect((await channel()).status).toBe(200);
  expect((await bia.api('DELETE', `/api/servers/${s.id}/members/${caio.id}`)).status).toBe(403);
  expect((await bia.api('PATCH', `/api/servers/${s.id}`, { name: 'Tomei' })).status).toBe(403);
  const m = (await say(caio, s.text.id, 'spam')).body;
  expect((await bia.api('PUT', `/api/messages/${m.id}/pin`, { on: true })).body.pinned).toBe(true);
  expect((await caio.api('PUT', `/api/messages/${m.id}/pin`, { on: false })).status).toBe(403);
  expect((await bia.api('DELETE', `/api/messages/${m.id}`)).status).toBe(200);
  const { state: view } = await sync(bia);
  expect(view.servers.find((x) => x.id === s.id)!.channels.some((c) => c.name === 'novo-canal' && c.section === 'Extra')).toBe(true);
});

test('expulsar, banir, passar o servidor e sair', async () => {
  const s = await makeServer(ana, bia, caio);
  const { socket } = await sync(bia);
  await socket.emitWithAck('call:join', { callId: s.voice0.id, peerId: 'pb', state });
  const out = once<{ reason: string }>(socket, 'call:out');
  expect((await ana.api('DELETE', `/api/servers/${s.id}/members/${bia.id}?banir`)).status).toBe(200);
  expect((await out).reason).toBe('removed');
  expect((await bia.api('POST', '/api/servers/enter', { code: s.code })).status).toBe(403);
  expect((await ana.api('GET', `/api/servers/${s.id}/bans`)).body.users.map((u: { name: string }) => u.name)).toEqual(['Bia']);
  await ana.api('DELETE', `/api/servers/${s.id}/bans/${bia.id}`);
  expect((await bia.api('POST', '/api/servers/enter', { code: s.code })).status).toBe(200);
  expect((await ana.api('POST', `/api/servers/${s.id}/leave`)).status).toBe(400);
  await ana.api('POST', `/api/servers/${s.id}/transfer`, { userId: caio.id });
  expect((await ana.api('DELETE', `/api/servers/${s.id}`)).status).toBe(403);
  expect((await ana.api('POST', `/api/servers/${s.id}/leave`)).status).toBe(200);
  expect((await caio.api('DELETE', `/api/servers/${s.id}`)).status).toBe(200);
  expect((await sync(bia)).state.servers.some((x) => x.id === s.id)).toBe(false);
});

test('voz do canal aparece na hora para todo o servidor', async () => {
  const s = await makeServer(ana, bia);
  const a = await sync(ana), b = await sync(bia);
  const seen = once<{ serverId: string; voice: ServerInfo['voice'] }>(a.socket, 'server:voice', (v) => v.voice[s.voice0.id]?.length === 1);
  await b.socket.emitWithAck('call:join', { callId: s.voice0.id, peerId: 'pb', state });
  expect((await seen).voice[s.voice0.id]![0]!.user.name).toBe('Bia');
  expect((await b.socket.emitWithAck('call:join', { callId: s.text.id, peerId: 'pb', state })).ok).toBe(false);
  const empty = once<{ voice: ServerInfo['voice'] }>(a.socket, 'server:voice', (v) => !v.voice[s.voice0.id]);
  b.socket.emit('call:leave');
  await empty;
});

test('não lidas, menções e leitura', async () => {
  const s = await makeServer(ana, bia, caio);
  await say(ana, s.text.id, 'antes');
  const b = await sync(bia);
  expect(b.state.unread[s.text.id]).toEqual({ count: 1, mentions: 0 });
  const act = once<Activity>(b.socket, 'activity', (x) => x.mention);
  const last = (await say(ana, s.text.id, 'oi @bía, tudo certo?')).body;
  expect((await act).room).toMatchObject({ kind: 'text', serverId: s.id, title: 'geral, em Os de sempre' });
  await say(ana, s.text.id, '@biaaa não é ela');
  expect((await sync(bia)).state.unread[s.text.id]).toEqual({ count: 3, mentions: 1 });
  expect((await sync(caio)).state.unread[s.text.id]).toEqual({ count: 3, mentions: 0 });
  const read = once<{ unread: unknown }>(b.socket, 'read');
  b.socket.emit('read', { callId: s.text.id, id: last.id });
  expect((await read).unread).toEqual({ count: 1, mentions: 0 });
  await say(ana, s.text.id, 'atenção @todos');
  expect((await sync(caio)).state.unread[s.text.id]!.mentions).toBe(1);
});

test('conversa direta: privacidade, bloqueio e a outra pessoa só vê quando chega algo', async () => {
  const [x, y] = [await site.person('Xis'), await site.person('Yuki')];
  expect((await x.api('POST', '/api/dms', { userId: y.id })).status).toBe(403);
  await makeServer(ana, x, y);
  const room = (await x.api('POST', '/api/dms', { userId: y.id })).body;
  expect(room).toMatchObject({ kind: 'dm', name: 'Yuki' });
  const yy = await sync(y);
  expect(yy.state.dms).toEqual([]);
  const arrives = once<DirectRoom[]>(yy.socket, 'dms', (l) => l.length === 1);
  expect((await say(x, room.id, 'oi')).status).toBe(200);
  expect((await arrives)[0]!.user.name).toBe('Xis');
  expect((await ana.api('GET', `/api/calls/${room.id}/messages`)).status).toBe(404);
  await y.api('PATCH', '/api/me', { privacyDm: 'friends' });
  expect((await say(x, room.id, 'oi?')).status).toBe(403);
  await y.api('PATCH', '/api/me', { privacyDm: 'servers' });
  await y.api('PUT', `/api/blocks/${x.id}`);
  expect((await say(x, room.id, 'oi??')).status).toBe(403);
});

test('perfil, nome novo, status invisível e pedidos fechados', async () => {
  await makeServer(ana, bia);
  const a = await sync(ana);
  const me = (await bia.api('PATCH', '/api/me', { bio: 'jogo de noite', statusText: 'no trabalho', color: '#8a8ff0' })).body.user;
  expect(me).toMatchObject({ bio: 'jogo de noite', statusText: 'no trabalho', color: '#8a8ff0' });
  expect((await bia.api('PATCH', '/api/me', { name: 'ANA' })).status).toBe(409);
  expect((await bia.api('PATCH', '/api/me', { color: 'red;' })).status).toBe(400);
  expect((await ana.api('GET', `/api/users/${bia.id}`)).body).toMatchObject({ bio: 'jogo de noite', relation: 'none' });
  const stranger = await site.person('Estranho');
  expect((await stranger.api('GET', `/api/users/${bia.id}`)).status).toBe(404);

  const b = await sync(bia);
  const open = await a.socket.emitWithAck('server:open', { serverId: a.state.servers.at(-1)!.id });
  const find = (m: ServerMember[]) => m.find((x) => x.user.id === bia.id)!.presence;
  expect(open.ok && find(open.members)).toBe('online');
  const hidden = once<{ members: ServerMember[] }>(a.socket, 'server:members', (d) => find(d.members) === 'offline');
  await bia.api('PATCH', '/api/me', { status: 'invisible', privacyRequests: 'none' });
  await hidden;
  expect((await stranger.api('POST', '/api/friends', { name: 'Bia' })).status).toBe(403);
  await bia.api('PATCH', '/api/me', { status: 'online', privacyRequests: 'all' });
  b.socket.disconnect();
});

test('editar, buscar e fixar', async () => {
  const s = await makeServer(ana, bia);
  const m = (await say(ana, s.text.id, 'reuniao amanha')).body;
  expect((await bia.api('PATCH', `/api/messages/${m.id}`, { text: 'x' })).status).toBe(403);
  expect((await ana.api('PATCH', `/api/messages/${m.id}`, { text: 'Reunião amanhã às 20h' })).body).toMatchObject({ text: 'Reunião amanhã às 20h', editedAt: expect.any(Number) });
  expect((await bia.api('GET', `/api/calls/${s.text.id}/search?q=AMANHA`)).body.messages).toHaveLength(1);
  expect((await bia.api('GET', `/api/calls/${s.text.id}/search?q=nada`)).body.messages).toHaveLength(0);
  await ana.api('PUT', `/api/messages/${m.id}/pin`, { on: true });
  expect((await bia.api('GET', `/api/calls/${s.text.id}/pins`)).body.messages).toHaveLength(1);
});

test('conta: trocar senha encerra os outros aparelhos, configurações ficam salvas, apagar conta', async () => {
  const z = await site.person('Zeca');
  const phone = await site.person('Zeca', 'senha-boa-123', 'login');
  await z.api('PUT', '/api/me/settings', { tema: 'papel' });
  expect((await sync(phone)).state.settings).toEqual({ tema: 'papel' });
  expect((await z.api('GET', '/api/me/sessions')).body.sessions).toHaveLength(2);
  expect((await z.api('POST', '/api/me/password', { current: 'errada', next: 'outra-senha-1' })).status).toBe(403);
  expect((await z.api('POST', '/api/me/password', { current: 'senha-boa-123', next: 'outra-senha-1' })).status).toBe(200);
  expect((await phone.api('GET', '/api/me')).status).toBe(401);
  expect((await z.api('GET', '/api/me')).status).toBe(200);
  const { id } = (await z.api('POST', '/api/servers', { name: 'Do Zeca', color: '#ffffff', template: 'vazio' })).body;
  expect((await z.api('POST', '/api/me/delete', { password: 'outra-senha-1' })).status).toBe(409);
  await z.api('DELETE', `/api/servers/${id}`);
  expect((await z.api('POST', '/api/me/delete', { password: 'outra-senha-1' })).status).toBe(200);
  await expect(site.person('Zeca', 'outra-senha-1', 'login')).rejects.toThrow(/401/);
});
