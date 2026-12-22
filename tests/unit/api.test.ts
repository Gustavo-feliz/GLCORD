import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { FriendsState, Invite, PeerInfo } from '../../shared/types.ts';
import { once, silent, Site, type Client } from './helpers.ts';

const site = new Site();
let ana: Client, bia: Client, caio: Client;

beforeAll(async () => {
  await site.start();
  [ana, bia, caio] = await Promise.all([site.person('Ana'), site.person('Bia'), site.person('Caio')]);
});
afterAll(() => site.stop());

const state = { mic: true, deaf: false, cam: false, screen: null, speaking: false, watching: null };
const newCall = async (who: Client) => (await who.api('POST', '/api/calls', {})).body as { id: string; code: string };

async function upload(who: Client, callId: string, name: string, data: Buffer, part = data.length) {
  const start = await who.api('POST', `/api/calls/${callId}/uploads`, { name, size: data.length });
  expect(start.status).toBe(200);
  let last: any = start.body;
  for (let at = 0; at < data.length; at += part) {
    const r = await who.raw(`/api/uploads/${start.body.id}?offset=${at}`, {
      method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(data.subarray(at, at + part)),
    });
    expect(r.status).toBe(200);
    last = await r.json();
  }
  return last as { id: string; done: boolean };
}
let n = 0;
const send = (who: Client, callId: string, body: object) => who.api('POST', `/api/calls/${callId}/messages`, { clientId: `c${n++}`, ...body });

test('conta: cookie protegido, nome único, senha errada', async () => {
  const signup = (body: object, headers = {}) => fetch(`${site.url}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const https = await signup({ name: 'Dani', password: 'senha-boa-123' }, { 'x-forwarded-proto': 'https' });
  expect(https.headers.get('set-cookie')).toMatch(/HttpOnly/i);
  expect(https.headers.get('set-cookie')).toMatch(/Secure/i);
  expect(https.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);
  expect(https.headers.get('set-cookie')).toMatch(/Max-Age=7776000/i);
  expect((await signup({ name: 'dâni', password: 'senha-boa-123' })).status).toBe(409);
  expect((await signup({ name: 'Edu', password: 'curta' })).status).toBe(400);
  await expect(site.person('Ana', 'errada-errada', 'login')).rejects.toThrow(/401/);
  await expect(site.person('Ninguem', 'errada-errada', 'login')).rejects.toThrow(/401/);
  expect((await site.person('ANA', 'senha-boa-123', 'login')).id).toBe(ana.id);
});

test('login trava depois de muitas senhas erradas', async () => {
  await site.person('Alvo');
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push(await site.person('Alvo', `errada-${i}-xx`, 'login').catch((e: Error) => e.message.slice(0, 3)));
  expect(codes.slice(0, 10).every((c) => c === '401')).toBe(true);
  expect(codes[11]).toBe('429');
});

test('pedido de outro site é recusado', async () => {
  const r = await ana.raw('/api/calls', { method: 'POST', headers: { origin: 'https://mal.example' } });
  expect(r.status).toBe(403);
});

test('sem login nada responde', async () => {
  for (const url of ['/api/me', '/api/calls/x', '/api/calls/x/messages', '/api/files/x', '/api/uploads/x']) expect((await fetch(site.url + url)).status, url).toBe(401);
});

test('amigos: pedido, aceite na hora, presença, remover e bloquear', async () => {
  const a = ana.socket(), b = bia.socket();
  await Promise.all([once(a, 'sync'), once(b, 'sync')]);
  const asked = once<FriendsState>(b, 'friends', (f) => f.incoming.some((u) => u.id === ana.id));
  expect((await ana.api('POST', '/api/friends', { name: 'bia' })).body.relation).toBe('outgoing');
  await asked;
  const accepted = once<FriendsState>(a, 'friends', (f) => f.friends.some((u) => u.id === bia.id && u.presence === 'online'));
  expect((await bia.api('POST', '/api/friends', { userId: ana.id })).body.relation).toBe('friends');
  await accepted;

  expect((await ana.api('POST', '/api/friends', { name: 'Bi' })).body.error).toBe('Não achei ninguém com esse nome.');
  expect((await ana.api('POST', '/api/friends', { userId: caio.id })).status).toBe(404);

  expect((await bia.api('PUT', `/api/blocks/${ana.id}`)).status).toBe(200);
  expect((await ana.api('POST', '/api/friends', { name: 'Bia' })).status).toBe(404);
  await bia.api('DELETE', `/api/blocks/${ana.id}`);
  await ana.api('POST', '/api/friends', { name: 'Bia' });
  await bia.api('POST', '/api/friends', { name: 'Ana' });
  a.disconnect(); b.disconnect();
});

test('convite: na hora para quem está online, espera quem está offline, leva pedido de amizade', async () => {
  const call = await newCall(ana);
  const b = bia.socket();
  await once(b, 'sync');
  const ring = once<Invite[]>(b, 'invites', (l) => l.some((i) => i.callId === call.id));
  expect((await ana.api('POST', `/api/calls/${call.id}/invites`, { userId: bia.id })).status).toBe(200);
  const invite = (await ring).find((i) => i.callId === call.id)!;
  expect((await caio.api('POST', `/api/invites/${invite.id}/accept`)).status).toBe(404);
  expect((await bia.api('POST', `/api/invites/${invite.id}/accept`)).body.code).toBe(call.code);
  expect((await bia.api('GET', `/api/calls/${call.id}`)).status).toBe(200);

  expect((await ana.api('POST', `/api/calls/${call.id}/invites`, { name: 'Caio' })).body.friendRequested).toBe(true);
  const c = caio.socket();
  const sync = await once<{ invites: Invite[]; friends: FriendsState }>(c, 'sync');
  expect(sync.invites.map((i) => i.callId)).toContain(call.id);
  expect(sync.friends.incoming.map((u) => u.id)).toContain(ana.id);
  const no = ana.socket();
  await once(no, 'sync');
  const declined = once<{ id: string }>(no, 'invite:declined');
  await caio.api('POST', `/api/invites/${sync.invites[0]!.id}/decline`);
  expect((await declined).id).toBe(caio.id);
  expect((await caio.api('GET', `/api/calls/${call.id}`)).status).toBe(404);
});

test('só quem entrou vê o chat, os arquivos e os eventos', async () => {
  const call = await newCall(ana);
  const file = await upload(ana, call.id, 'segredo.txt', Buffer.from('só para a gente aqui'));
  const message = (await send(ana, call.id, { text: 'oi', fileId: file.id })).body;
  for (const [method, url, body] of [
    ['GET', `/api/calls/${call.id}/messages`], ['POST', `/api/calls/${call.id}/messages`, { text: 'x', clientId: 'x' }],
    ['GET', `/api/files/${file.id}`], ['DELETE', `/api/messages/${message.id}`], ['PUT', `/api/messages/${message.id}/reactions`, { emoji: '🔥', on: true }],
    ['POST', `/api/calls/${call.id}/uploads`, { name: 'a', size: 1 }], ['GET', `/api/uploads/${file.id}`], ['POST', `/api/calls/${call.id}/invites`, { name: 'Bia' }],
    ['POST', `/api/calls/${call.id}/code`], ['DELETE', `/api/calls/${call.id}`],
  ] as const) expect((await bia.api(method, url, body)).status, `${method} ${url}`).toBe(404);

  const b = bia.socket();
  await once(b, 'sync');
  expect((await b.emitWithAck('call:subscribe', { callId: call.id })).ok).toBe(false);
  expect((await b.emitWithAck('call:join', { callId: call.id, peerId: 'p', state })).ok).toBe(false);
  const quiet = silent(b, 'chat:new');
  await send(ana, call.id, { text: 'ninguém de fora lê' });
  expect(await quiet).toBe(true);

  await bia.api('POST', '/api/calls/enter', { code: call.code.toLowerCase().replaceAll('-', '') });
  expect((await bia.api('GET', `/api/calls/${call.id}/messages`)).body.messages).toHaveLength(2);
  expect(await (await bia.raw(`/api/files/${file.id}`)).text()).toBe('só para a gente aqui');
  expect((await bia.api('DELETE', `/api/messages/${message.id}`)).status).toBe(403);
});

test('dono: código novo, remover alguém e apagar', async () => {
  const call = await newCall(ana);
  await bia.api('POST', '/api/calls/enter', { code: call.code });
  expect((await bia.api('POST', `/api/calls/${call.id}/code`)).status).toBe(403);
  const { code } = (await ana.api('POST', `/api/calls/${call.id}/code`)).body;
  expect((await caio.api('POST', '/api/calls/enter', { code: call.code })).status).toBe(404);
  expect((await caio.api('POST', '/api/calls/enter', { code })).status).toBe(200);

  const b = bia.socket();
  await once(b, 'sync');
  await b.emitWithAck('call:join', { callId: call.id, peerId: 'pb', state });
  const out = once<{ reason: string }>(b, 'call:out');
  await ana.api('DELETE', `/api/calls/${call.id}/members/${bia.id}`);
  expect((await out).reason).toBe('removed');
  expect((await bia.api('GET', `/api/calls/${call.id}/messages`)).status).toBe(404);
  expect((await bia.api('POST', '/api/calls/enter', { code })).status).toBe(403);
  await ana.api('DELETE', `/api/calls/${call.id}`);
  expect((await caio.api('GET', `/api/calls/${call.id}`)).status).toBe(404);
});

test('chute de código é limitado', async () => {
  const eva = await site.person('Eva');
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await eva.api('POST', '/api/calls/enter', { code: `GL-2222-${'23456789ABCDEFGHJKMNPQRSTUVWXYZ'[i]}2` })).status;
  expect(last).toBe(429);
});

test('chamada: presença na sala, sinal só entre quem está nela, volta depois de cair', async () => {
  const call = await newCall(ana);
  await bia.api('POST', '/api/calls/enter', { code: call.code });
  const a = ana.socket(), b = bia.socket(), c = caio.socket();
  await Promise.all([once(a, 'sync'), once(b, 'sync'), once(c, 'sync')]);
  await a.emitWithAck('call:join', { callId: call.id, peerId: 'pa', state });
  const both = once<{ peers: PeerInfo[] }>(a, 'call:roster', (r) => r.peers.length === 2);
  await b.emitWithAck('call:join', { callId: call.id, peerId: 'pb', state });
  await both;
  const got = once<{ from: string; signal: { sid: string } }>(b, 'signal');
  c.emit('signal', { to: 'pb', signal: { sid: 'intruso', rsid: null } });
  a.emit('signal', { to: 'pb', signal: { sid: 's1', rsid: null } });
  expect(await got).toMatchObject({ from: 'pa', signal: { sid: 's1' } });

  const dropped = once<{ peers: PeerInfo[] }>(a, 'call:roster', (r) => r.peers.some((p) => p.peerId === 'pb' && p.reconnecting));
  b.io.engine.close();
  await dropped;
  const b2 = bia.socket();
  await once(b2, 'sync');
  const back = once<{ peers: PeerInfo[] }>(a, 'call:roster', (r) => r.peers.length === 2 && r.peers.every((p) => !p.reconnecting));
  await b2.emitWithAck('call:join', { callId: call.id, peerId: 'pb', state });
  await back;
  const gone = once<{ peers: PeerInfo[] }>(a, 'call:roster', (r) => r.peers.length === 1);
  b2.io.engine.close();
  await gone;
});

test('cabem 8 pessoas', async () => {
  const call = await newCall(ana);
  const replies = [];
  for (let i = 0; i < 9; i++) {
    const p = await site.person(`Lote${i}`);
    await p.api('POST', '/api/calls/enter', { code: call.code });
    const s = p.socket();
    await once(s, 'sync');
    replies.push((await s.emitWithAck('call:join', { callId: call.id, peerId: `l${i}`, state })).ok);
  }
  expect(replies).toEqual([...Array(8).fill(true), false]);
});

test('upload: em partes, retoma, confere ordem e tamanho', async () => {
  const call = await newCall(ana);
  const mp4 = Buffer.concat([Buffer.from('\0\0\0\x20ftypisom'), randomBytes(3_000_000)]);
  const { body: up } = await ana.api('POST', `/api/calls/${call.id}/uploads`, { name: '../../vídeo "1".mp4', size: mp4.length });
  const put = (offset: number, data: Buffer) => ana.raw(`/api/uploads/${up.id}?offset=${offset}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(data) });
  expect((await put(0, mp4.subarray(0, 1_000_000))).status).toBe(200);
  const wrong = await put(500_000, mp4.subarray(500_000, 1_500_000));
  expect(wrong.status).toBe(409);
  expect(((await wrong.json()) as any).received).toBe(1_000_000);
  expect((await ana.api('GET', `/api/uploads/${up.id}`)).body.received).toBe(1_000_000);
  expect((await put(1_000_000, Buffer.concat([mp4.subarray(1_000_000), Buffer.from('x')]))).status).toBe(400);
  expect((await send(ana, call.id, { fileId: up.id })).status).toBe(400);
  expect(((await (await put(1_000_000, mp4.subarray(1_000_000))).json()) as any).done).toBe(true);
  const message = (await send(ana, call.id, { fileId: up.id })).body;
  expect(message.file).toMatchObject({ kind: 'video', name: '....vídeo "1".mp4' });

  const part = await ana.raw(`/api/files/${up.id}`, { headers: { range: 'bytes=2000000-2000099' } });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-range')).toBe(`bytes 2000000-2000099/${mp4.length}`);
  expect(part.headers.get('content-type')).toBe('video/mp4');
  expect(Buffer.from(await part.arrayBuffer()).equals(mp4.subarray(2_000_000, 2_000_100))).toBe(true);

  const big = await ana.api('POST', `/api/calls/${call.id}/uploads`, { name: 'x', size: 21 * 1024 * 1024 });
  expect(big).toMatchObject({ status: 413, body: { error: 'Esse arquivo passa de 20 MB.' } });

  await ana.api('DELETE', `/api/messages/${message.id}`);
  expect((await ana.api('GET', `/api/files/${up.id}`)).status).toBe(404);
});

test('SVG e HTML só baixam, nunca abrem', async () => {
  const call = await newCall(ana);
  for (const [name, text] of [['a.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'], ['a.png', '<!doctype html><script>alert(1)</script>']] as const) {
    const file = await upload(ana, call.id, name, Buffer.from(text));
    const r = await ana.raw(`/api/files/${file.id}`);
    expect(r.headers.get('content-type')).toBe('application/octet-stream');
    expect(r.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  }
});

test('chat: reenvio não duplica, responder, reagir e apagar', async () => {
  const call = await newCall(ana);
  const first = (await ana.api('POST', `/api/calls/${call.id}/messages`, { text: 'primeira', clientId: 'igual' })).body;
  const again = (await ana.api('POST', `/api/calls/${call.id}/messages`, { text: 'primeira', clientId: 'igual' })).body;
  expect(again.id).toBe(first.id);
  const reply = (await send(ana, call.id, { text: 'resposta', replyTo: first.id })).body;
  expect(reply.replyTo).toMatchObject({ id: first.id, author: 'Ana', excerpt: 'primeira' });
  expect((await ana.api('PUT', `/api/messages/${first.id}/reactions`, { emoji: '🔥', on: true })).body.reactions).toEqual([{ emoji: '🔥', users: [ana.id] }]);
  expect((await ana.api('PUT', `/api/messages/${first.id}/reactions`, { emoji: 'ab', on: true })).status).toBe(400);
  await ana.api('DELETE', `/api/messages/${first.id}`);
  const list = (await ana.api('GET', `/api/calls/${call.id}/messages`)).body.messages;
  expect(list[0]).toMatchObject({ deleted: true, text: '', reactions: [] });
  expect(list[1].replyTo.excerpt).toBe('mensagem apagada');
});

test('SIGNUP_CODE fecha o cadastro', async () => {
  const closed = await new Site({ signupCode: 'abre-te' }).start();
  const post = (signupCode?: string) => fetch(`${closed.url}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Zoe', password: 'senha-boa-123', signupCode }) });
  expect((await post()).status).toBe(403);
  expect((await post('errado')).status).toBe(403);
  expect((await post('abre-te')).status).toBe(200);
  await closed.stop();
});

test('reiniciar o servidor não apaga nada', async () => {
  const s = await new Site().start();
  let x = await s.person('Xande');
  const y = await s.person('Yuri');
  await x.api('POST', '/api/friends', { name: 'Yuri' });
  await y.api('POST', '/api/friends', { name: 'Xande' });
  const call = await newCall(x);
  const file = await upload(x, call.id, 'nota.txt', Buffer.from('fica'));
  await send(x, call.id, { text: 'ainda estou aqui', fileId: file.id });
  await s.stop(false);

  await s.start();
  expect((await fetch(`${s.url}/api/me`, { headers: { cookie: x.cookie } })).status).toBe(200);
  x = await s.person('Xande', 'senha-boa-123', 'login');
  const sock = x.socket();
  const sync = await once<{ friends: FriendsState; recents: { code: string }[] }>(sock, 'sync');
  expect(sync.friends.friends.map((f) => f.name)).toEqual(['Yuri']);
  expect(sync.recents[0]!.code).toBe(call.code);
  expect((await x.api('GET', `/api/calls/${call.id}/messages`)).body.messages[0].text).toBe('ainda estou aqui');
  expect(await (await x.raw(`/api/files/${file.id}`)).text()).toBe('fica');
  await s.stop();
});
