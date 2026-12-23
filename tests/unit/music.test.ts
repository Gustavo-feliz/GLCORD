import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { youtubeId } from '../../shared/constants.ts';
import type { MusicState } from '../../shared/types.ts';
import { sniff } from '../../server/sniff.ts';
import { once, silent, Site, type Client } from './helpers.ts';

const site = new Site({ youtubeKey: 'chave' });
let ana: Client, bia: Client, caio: Client;
let callId = '';
const asked: string[] = [];
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const state = { mic: true, deaf: false, cam: false, screen: null, speaking: false, watching: null };
type Socket = ReturnType<Client['socket']>;
const enter = (s: Socket, peerId: string) => new Promise<any>((r) => s.emit('call:join', { callId, peerId, state }, r));
const heard = (s: Socket, test: (m: MusicState | null) => boolean = () => true) => once<{ state: MusicState | null }>(s, 'music', (d) => test(d.state)).then((d) => d.state);
const titles = (m: MusicState | null) => m?.queue.map((t) => t.title);
const link = (id: string) => `https://youtu.be/${id}`;

beforeAll(async () => {
  // O YouTube de mentira: só o servidor fala com ele, então basta trocar o fetch.
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    const url = String(input);
    if (!/youtube|googleapis/.test(url)) return realFetch(input, init);
    asked.push(url);
    const id = /v%3D([\w-]{11})/.exec(url)?.[1];
    if (id === 'naodeixa__1') return Promise.resolve(new Response('Unauthorized', { status: 401 }));
    if (id === 'privado___1') return Promise.resolve(new Response('Not Found', { status: 404 }));
    if (id) return Promise.resolve(json({ title: `Vídeo ${id[0]}`, author_name: 'Banda' }));
    return Promise.resolve(json({ items: [{ id: { videoId: 'achado____1' }, snippet: { title: 'Rock &amp; Roll', channelTitle: 'Banda' } }] }));
  });
  await site.start();
  [ana, bia, caio] = [await site.person('Ana'), await site.person('Bia'), await site.person('Caio')];
  const made = (await ana.api('POST', '/api/calls', {})).body;
  callId = made.id;
  for (const p of [bia, caio]) await p.api('POST', '/api/calls/enter', { code: made.code });
});
afterEach(() => void asked.splice(0));
afterAll(async () => {
  vi.unstubAllGlobals();
  await site.stop();
});

test('links do YouTube de todos os jeitos', () => {
  for (const url of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=4s', 'youtu.be/dQw4w9WgXcQ?si=x', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'http://youtube.com/live/dQw4w9WgXcQ']) expect(youtubeId(url), url).toBe('dQw4w9WgXcQ');
  for (const url of ['despacitooo', 'https://exemplo.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.mau.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=curto', 'javascript:alert(1)', '']) expect(youtubeId(url), url).toBeNull();
});

test('reconhece música pelo conteúdo', () => {
  const head = (...parts: (number[] | string)[]) => Buffer.concat([...parts.map((p) => Buffer.from(p as string)), Buffer.alloc(40)]);
  expect(sniff(head('ID3'))?.mime).toBe('audio/mpeg');
  expect(sniff(head([0xff, 0xfb, 0x90, 0x64]))?.mime).toBe('audio/mpeg');
  expect(sniff(head('OggS'))?.mime).toBe('audio/ogg');
  expect(sniff(head('fLaC'))?.mime).toBe('audio/flac');
  expect(sniff(head('RIFF', [1, 2, 3, 4], 'WAVE'))?.mime).toBe('audio/wav');
  expect(sniff(head('\0\0\0\x20ftypM4A '))?.kind).toBe('audio');
  expect(sniff(head([0xff, 0xfe], 'texto em UTF-16'))).toBeNull();
});

test('fora da chamada não toca nada', async () => {
  expect((await ana.api('POST', '/api/music', { text: link('primeira__1') })).status).toBe(409);
  expect(asked).toEqual([]);
});

test('fila, controles e quem entra no meio', async () => {
  const [a, b] = [ana.socket(), bia.socket()];
  await Promise.all([once(a, 'sync'), once(b, 'sync')]);
  expect((await enter(a, 'pa')).music).toBeNull();
  await enter(b, 'pb');
  let next = heard(b);
  expect((await ana.api('POST', '/api/music', { text: link('primeira__1') })).body.added).toBe('Vídeo p');
  expect(await next).toMatchObject({ playing: true, loop: 'off', queue: [{ title: 'Vídeo p', author: 'Banda', kind: 'youtube', by: { name: 'Ana' } }] });
  await bia.api('POST', '/api/music', { text: link('segunda___1') });
  await bia.api('POST', '/api/music', { text: link('terceira__1') });

  next = heard(a, (m) => m?.playing === false);
  b.emit('music', { do: 'seek', to: 40 });
  b.emit('music', { do: 'pause' });
  const paused = await next;
  expect(paused!.position).toBeGreaterThanOrEqual(40);
  expect(paused!.position).toBeLessThan(41);

  // Quem entra agora recebe a fila e o ponto certo.
  const c = caio.socket();
  await once(c, 'sync');
  const got = (await enter(c, 'pc')).music as MusicState;
  expect(titles(got)).toEqual(['Vídeo p', 'Vídeo s', 'Vídeo t']);
  expect(got.position).toBeCloseTo(paused!.position, 1);
  c.emit('music', { do: 'play' });

  // Três navegadores avisam que acabou: só anda uma vez.
  const first = got.queue[0]!.id;
  next = heard(a, (m) => m?.queue.length === 2);
  for (const s of [a, b, c]) s.emit('music', { do: 'ended', id: first });
  expect(titles(await next)).toEqual(['Vídeo s', 'Vídeo t']);
  expect(await silent(a, 'music')).toBe(true);

  // Erro em um só não tira de todos. Nos três, passa.
  const second = got.queue[1]!.id;
  a.emit('music', { do: 'failed', id: second });
  a.emit('music', { do: 'failed', id: second });
  b.emit('music', { do: 'failed', id: second });
  expect(await silent(a, 'music')).toBe(true);
  next = heard(a);
  c.emit('music', { do: 'failed', id: second });
  expect(titles(await next)).toEqual(['Vídeo t']);

  // Repetindo a fila, a música volta para o fim.
  a.emit('music', { do: 'loop', mode: 'all' });
  next = heard(a, (m) => m?.loop === 'all' && m.queue[0]!.id !== got.queue[2]!.id);
  a.emit('music', { do: 'next' });
  expect(titles(await next)).toEqual(['Vídeo t']);

  // Todos saem: o bot sai junto.
  for (const s of [a, b, c]) s.emit('call:leave');
  await new Promise((r) => setTimeout(r, 60));
  expect((await enter(a, 'pa2')).music).toBeNull();
  a.emit('call:leave');
  for (const s of [a, b, c]) s.disconnect();
});

test('avisos que explicam: vídeo proibido, privado, playlist, Spotify', async () => {
  const s = ana.socket();
  await once(s, 'sync');
  await enter(s, 'px');
  const said = async (text: string) => (await ana.api('POST', '/api/music', { text })).body.error;
  expect(await said(link('naodeixa__1'))).toMatch(/não deixa tocar fora/);
  expect(await said(link('privado___1'))).toMatch(/privado/);
  expect(await said('https://www.youtube.com/playlist?list=PL123')).toMatch(/playlist/);
  expect(await said('https://open.spotify.com/track/1')).toMatch(/não deixa tocar em outro site/);
  asked.splice(0);
  expect(await said('http://169.254.169.254/latest')).toMatch(/Só dá para tocar/);
  expect(asked).toEqual([]);

  // Pelo nome: mostra a lista, e a mesma busca não gasta a cota de novo.
  expect((await ana.api('POST', '/api/music', { text: 'rock' })).body.results).toMatchObject([{ videoId: 'achado____1', title: 'Rock & Roll' }]);
  expect((await ana.api('POST', '/api/music', { text: 'Rock', first: true })).body.added).toBe('Rock & Roll');
  expect(asked).toHaveLength(1);
  s.disconnect();
});

test('arquivo: quem está na chamada ouve, quem está fora não', async () => {
  const [a, b, c] = [ana.socket(), bia.socket(), caio.socket()];
  await Promise.all([a, b, c].map((s) => once(s, 'sync')));
  // A música vem de outra conversa, onde só a Ana está.
  const other = (await ana.api('POST', '/api/calls', {})).body.id;
  const body = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(3000, 7)]);
  const { id } = (await ana.api('POST', `/api/calls/${other}/uploads`, { name: 'demo.mp3', size: body.length })).body;
  await ana.raw(`/api/uploads/${id}?offset=0`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(body) });
  await enter(a, 'a1');
  await enter(b, 'b1');
  expect((await bia.api('POST', '/api/music/file', { fileId: id })).status).toBe(404);
  const next = heard(b, (m) => m!.queue.some((t) => t.kind === 'file'));
  expect((await ana.api('POST', '/api/music/file', { fileId: id })).body.added).toBe('demo');
  const track = (await next)!.queue.find((t) => t.kind === 'file')!;
  expect(JSON.stringify(track)).not.toContain(id);
  const part = await bia.raw(`/api/music/${track.id}`, { headers: { range: 'bytes=0-9' } });
  expect([part.status, part.headers.get('content-type'), (await part.arrayBuffer()).byteLength]).toEqual([206, 'audio/mpeg', 10]);
  expect((await caio.raw(`/api/music/${track.id}`)).status).toBe(404);
  expect((await bia.raw(`/api/files/${id}`)).status).toBe(404);
  // No chat ela aparece como música.
  expect((await ana.api('POST', `/api/calls/${other}/messages`, { clientId: 'm', fileId: id })).body.file.kind).toBe('audio');
});
