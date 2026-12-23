import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ChatMessage, ServerInfo, SyncState } from '../../shared/types.ts';
import { once, silent, Site, type Client } from './helpers.ts';

const site = new Site();
let ana: Client, bia: Client, caio: Client;
let id = '';
const server = async (who: Client) => {
  const s = who.socket();
  const sync = await once<SyncState>(s, 'sync');
  s.disconnect();
  return sync.servers.find((x) => x.id === id) as ServerInfo;
};
const channel = async (who: Client, name: string) => (await server(who)).channels.find((c) => c.name === name)!;
const say = (who: Client, room: string, text: string) => who.api('POST', `/api/calls/${room}/messages`, { text, clientId: crypto.randomUUID() });
const state = { mic: true, deaf: false, cam: false, screen: null, speaking: false, watching: null };

beforeAll(async () => {
  await site.start();
  [ana, bia, caio] = [await site.person('Ana'), await site.person('Bia'), await site.person('Caio')];
  id = (await ana.api('POST', '/api/servers', { name: 'Turma', color: '#fa5442', template: 'amigos' })).body.id;
  const { code } = await server(ana);
  for (const p of [bia, caio]) expect((await p.api('POST', '/api/servers/enter', { code })).status).toBe(200);
});
afterAll(() => site.stop());

test('quem entra aparece no canal de boas-vindas, sem contar como não lida', async () => {
  const geral = await channel(ana, 'geral');
  const { body } = await ana.api('GET', `/api/calls/${geral.id}/messages`);
  expect(body.messages.map((m: ChatMessage) => [m.system, m.author.name])).toEqual([['join', 'Bia'], ['join', 'Caio']]);
  const s = ana.socket();
  expect((await once<SyncState>(s, 'sync')).unread[geral.id]).toBeUndefined();
  s.disconnect();
});

test('canal privado some para quem não tem o cargo, em tudo', async () => {
  const videos = await channel(ana, 'vídeos');
  const role = (await ana.api('POST', `/api/servers/${id}/roles`, { name: 'VIP', color: '#e8c547', perms: 0 })).body.id;
  await ana.api('PUT', `/api/servers/${id}/members/${bia.id}/roles`, { roleIds: [role] });
  const caioSocket = caio.socket();
  await once(caioSocket, 'sync');
  await new Promise((r) => caioSocket.emit('call:subscribe', { callId: videos.id }, r));
  expect((await ana.api('PATCH', `/api/channels/${videos.id}`, { locked: true, roleIds: [role] })).status).toBe(200);

  expect(await channel(bia, 'vídeos')).toMatchObject({ locked: true, roleIds: [role] });
  expect(await channel(caio, 'vídeos')).toBeUndefined();
  const quiet = Promise.all([silent(caioSocket, 'chat:new'), silent(caioSocket, 'activity')]);
  expect((await say(bia, videos.id, 'segredo @todos')).status).toBe(200);
  expect(await quiet).toEqual([true, true]);
  for (const url of [`/api/calls/${videos.id}/messages`, `/api/calls/${videos.id}/pins`, `/api/calls/${videos.id}/search?q=segredo`, `/api/calls/${videos.id}`]) {
    expect((await caio.api('GET', url)).status, url).toBe(404);
  }
  expect((await say(caio, videos.id, 'oi')).status).toBe(404);
  caioSocket.disconnect();

  // Voz privada: nem quem está dentro aparece para quem está fora.
  const sala = await channel(ana, 'Sala');
  await ana.api('PATCH', `/api/channels/${sala.id}`, { locked: true, roleIds: [role] });
  const [b, c] = [bia.socket(), caio.socket()];
  await Promise.all([once(b, 'sync'), once(c, 'sync')]);
  const seen = once<{ voice: object }>(c, 'server:voice');
  expect(await new Promise<any>((r) => b.emit('call:join', { callId: sala.id, peerId: 'pb', state }, r))).toMatchObject({ ok: true });
  expect((await seen).voice).toEqual({});
  expect(await new Promise<any>((r) => c.emit('call:join', { callId: sala.id, peerId: 'pc', state }, r))).toMatchObject({ ok: false });
  // Perdeu o cargo: sai da voz na hora.
  const out = once<{ reason: string }>(b, 'call:out');
  await ana.api('PUT', `/api/servers/${id}/members/${bia.id}/roles`, { roleIds: [] });
  expect((await out).reason).toBe('removed');
  await ana.api('PATCH', `/api/channels/${sala.id}`, { locked: false });
  b.disconnect();
  c.disconnect();
});

test('modo lento, castigo, apelido e registro', async () => {
  const geral = await channel(ana, 'geral');
  await ana.api('PATCH', `/api/channels/${geral.id}`, { slowmode: 30 });
  expect((await say(bia, geral.id, 'um')).status).toBe(200);
  const second = await say(bia, geral.id, 'dois');
  expect(second.status).toBe(429);
  expect(second.body.error).toMatch(/Modo lento: espere mais \d+ s/);
  expect((await say(ana, geral.id, 'a')).status).toBe(200);
  expect((await say(ana, geral.id, 'b')).status).toBe(200);
  await ana.api('PATCH', `/api/channels/${geral.id}`, { slowmode: 0 });

  expect((await bia.api('PATCH', `/api/servers/${id}/members/${caio.id}`, { timeoutMinutes: 5 })).status).toBe(403);
  expect((await bia.api('PATCH', `/api/servers/${id}/members/${caio.id}`, { nickname: 'x' })).status).toBe(403);
  expect((await bia.api('PATCH', `/api/servers/${id}/members/${bia.id}`, { nickname: 'Bibi' })).status).toBe(200);
  expect((await ana.api('PATCH', `/api/servers/${id}/members/${caio.id}`, { timeoutMinutes: 5 })).status).toBe(200);
  expect((await say(caio, geral.id, 'me solta')).body.error).toMatch(/de castigo/);
  await ana.api('PATCH', `/api/servers/${id}/members/${caio.id}`, { timeoutMinutes: 0 });
  expect((await say(caio, geral.id, 'livre')).status).toBe(200);

  const s = bia.socket();
  await once(s, 'sync');
  const cited = once<{ mention: boolean }>(s, 'activity');
  await say(ana, geral.id, 'oi @Bibi');
  expect((await cited).mention).toBe(true);
  s.disconnect();

  expect((await bia.api('GET', `/api/servers/${id}/audit`)).status).toBe(403);
  const texts = (await ana.api('GET', `/api/servers/${id}/audit`)).body.entries.map((e: { text: string }) => e.text);
  expect(texts).toEqual(expect.arrayContaining(['colocou Caio de castigo', 'tirou Caio do castigo', 'criou o cargo VIP', 'deixou o canal vídeos privado']));
});

test('limite de pessoas, levar e tirar da voz, sons', async () => {
  const [sala, cinema] = [await channel(ana, 'Sala'), await channel(ana, 'Cinema')];
  await ana.api('PATCH', `/api/channels/${sala.id}`, { userLimit: 1 });
  const [b, c] = [bia.socket(), caio.socket()];
  await Promise.all([once(b, 'sync'), once(c, 'sync')]);
  const enter = (s: typeof b, callId: string, peerId: string) => new Promise<any>((r) => s.emit('call:join', { callId, peerId, state }, r));
  expect(await enter(b, sala.id, 'pb')).toMatchObject({ ok: true });
  expect((await enter(c, sala.id, 'pc')).error).toMatch(/cheio/);
  expect((await caio.api('POST', `/api/servers/${id}/voice/${bia.id}`, { to: null })).status).toBe(403);
  const move = once<{ callId: string }>(b, 'call:move');
  expect((await ana.api('POST', `/api/servers/${id}/voice/${bia.id}`, { to: cinema.id })).status).toBe(200);
  expect((await move).callId).toBe(cinema.id);
  await enter(b, cinema.id, 'pb2');
  await enter(c, cinema.id, 'pc');
  const heard = once<object>(c, 'call:fun');
  b.emit('call:fun', { kind: 'sound', value: 'palmas' });
  expect(await heard).toMatchObject({ kind: 'sound', value: 'palmas', peerId: 'pb2' });
  const none = silent(c, 'call:fun');
  b.emit('call:fun', { kind: 'sound', value: 'invalido' as never });
  expect(await none).toBe(true);
  const out = once(b, 'call:out');
  await ana.api('POST', `/api/servers/${id}/voice/${bia.id}`, { to: null });
  await out;
  b.disconnect();
  c.disconnect();
});

test('emoji próprio: só quem cuida do servidor cria, e é imagem de verdade', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const put = (who: Client, name: string, body: Buffer) => who.raw(`/api/servers/${id}/emojis/${name}`, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: new Uint8Array(body) });
  expect((await put(bia, 'gato', png)).status).toBe(403);
  expect((await put(ana, 'gato', Buffer.from('<svg/>'))).status).toBe(400);
  expect((await put(ana, 'Não vale', png)).status).toBe(400);
  expect((await put(ana, 'gato', png)).status).toBe(200);
  expect((await put(ana, 'gato', png)).status).toBe(409);
  const [emoji] = (await server(bia)).emojis;
  expect(emoji!.name).toBe('gato');
  expect((await bia.raw(emoji!.url)).status).toBe(200);
  expect((await bia.api('DELETE', `/api/emojis/${emoji!.id}`)).status).toBe(403);
  expect((await ana.api('DELETE', `/api/emojis/${emoji!.id}`)).status).toBe(200);
  expect((await server(bia)).emojis).toEqual([]);
});
