import { createHash } from 'node:crypto';
import net from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build, parse, readXorAddress, Relay, relayPassword, xorAddress } from '../../server/relay.ts';

const relay = new Relay('segredo');
let port = 0;
beforeAll(async () => void (port = await relay.listen(0, '127.0.0.1')));
afterAll(() => relay.close());

const later = (seconds: number, user: string) => `${Math.floor(Date.now() / 1000) + seconds}:${user}`;
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

/** Um cliente TURN mínimo, para falar com o repetidor sem navegador. */
async function connect(username: string, password = relayPassword('segredo', username)) {
  const socket = net.connect(port, '127.0.0.1');
  await new Promise((r) => socket.once('connect', r));
  let buffer = Buffer.alloc(0);
  const inbox: Buffer[] = [];
  let wake = () => {};
  socket.on('error', () => {});
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (buffer.length < 4) break;
      const size = buffer.readUInt16BE(2);
      const total = buffer[0]! >> 6 === 1 ? 4 + size + ((4 - (size % 4)) % 4) : 20 + size;
      if (buffer.length < total) break;
      inbox.push(buffer.subarray(0, total));
      buffer = buffer.subarray(total);
    }
    wake();
  });
  const next = async (ms = 1000) => {
    const until = Date.now() + ms;
    while (!inbox.length && Date.now() < until) await Promise.race([new Promise<void>((r) => (wake = r)), new Promise((r) => setTimeout(r, 20))]);
    return inbox.shift() ?? null;
  };
  let key: Buffer | undefined;
  let nonce = '';
  const ask = async (type: number, attrs: [number, Buffer][] = []) => {
    const signed: [number, Buffer][] = key ? [[6, Buffer.from(username)], [0x14, Buffer.from('glcord')], [0x15, Buffer.from(nonce)], ...attrs] : attrs;
    socket.write(build(type, Buffer.alloc(12, 7), signed, key));
    const raw = (await next())!;
    const message = parse(raw)!;
    const error = message.attrs.get(9);
    return { attrs: message.attrs, code: error ? error[2]! * 100 + error[3]! : 0 };
  };
  const allocate = async () => {
    const first = await ask(3, [[0x19, Buffer.from([17, 0, 0, 0])]]);
    expect(first.code).toBe(401);
    nonce = first.attrs.get(0x15)!.toString();
    key = createHash('md5').update(`${username}:glcord:${password}`).digest();
    return ask(3, [[0x19, Buffer.from([17, 0, 0, 0])]]);
  };
  return { socket, next, ask, allocate };
}

test('dois clientes trocam pacotes, só depois de um autorizar o outro', async () => {
  const [a, b] = [await connect(later(60, 'ana')), await connect(later(60, 'bia'))];
  const [ra, rb] = [await a.allocate(), await b.allocate()];
  expect([ra.code, rb.code]).toEqual([0, 0]);
  const [ipA, ipB] = [readXorAddress(ra.attrs.get(0x16))!, readXorAddress(rb.attrs.get(0x16))!];
  expect(ipA.ip).toMatch(/^198\.1[89]\./);
  expect(ipA.ip).not.toBe(ipB.ip);

  const send = (to: typeof ipA, text: string) => build(0x0016, Buffer.alloc(12, 1), [[0x12, xorAddress(to)], [0x13, Buffer.from(text)]]);
  expect((await a.ask(8, [[0x12, xorAddress(ipB)]])).code).toBe(0);
  a.socket.write(send(ipB, 'cedo demais'));
  expect(await b.next(150)).toBeNull(); // Bia ainda não aceitou a Ana.
  expect((await b.ask(8, [[0x12, xorAddress(ipA)]])).code).toBe(0);
  a.socket.write(send(ipB, 'oi, bia'));
  const got = parse((await b.next())!)!;
  expect(got.attrs.get(0x13)!.toString()).toBe('oi, bia');
  expect(readXorAddress(got.attrs.get(0x12))).toEqual(ipA);

  const channel = Buffer.from([0x40, 0x01, 0, 0]);
  expect((await b.ask(9, [[0x0c, channel], [0x12, xorAddress(ipA)]])).code).toBe(0);
  a.socket.write(send(ipB, 'canal'));
  const framed = (await b.next())!;
  expect(framed.readUInt16BE(0)).toBe(0x4001);
  expect(framed.subarray(4, 4 + framed.readUInt16BE(2)).toString()).toBe('canal');
  // Pacote partido em dois pedaços pelo TCP.
  const out = Buffer.from([0x40, 0x01, 0, 5, ...Buffer.from('volta'), 0, 0, 0]);
  b.socket.write(out.subarray(0, 3));
  await new Promise((r) => setTimeout(r, 30));
  b.socket.write(out.subarray(3));
  expect(parse((await a.next())!)!.attrs.get(0x13)!.toString()).toBe('volta');

  expect((await a.ask(4, [[0x0d, u32(0)]])).code).toBe(0);
  b.socket.write(out);
  expect(await a.next(150)).toBeNull();
  a.socket.destroy();
  b.socket.destroy();
});

test('recusa senha errada, credencial vencida e qualquer endereço de fora', async () => {
  const wrong = await connect(later(60, 'x'), 'chute');
  expect((await wrong.allocate()).code).toBe(401);
  const old = await connect(later(-5, 'x'));
  expect((await old.allocate()).code).toBe(401);
  const ok = await connect(later(60, 'x'));
  expect((await ok.allocate()).code).toBe(0);
  for (const ip of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '8.8.8.8']) {
    expect((await ok.ask(8, [[0x12, xorAddress({ ip, port: 80 })]])).code).toBe(403);
  }
  const http = net.connect(port, '127.0.0.1');
  http.on('error', () => {});
  http.write(Buffer.from([0x90, 1, 2, 3, 4]));
  await new Promise((r) => http.once('close', r));
  for (const c of [wrong, old, ok]) c.socket.destroy();
  await new Promise((r) => setTimeout(r, 50));
  expect(relay.size).toBe(0);
});
