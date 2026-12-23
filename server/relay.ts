import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import net from 'node:net';

/**
 * Repetidor de chamadas: um TURN (RFC 8656) por TCP, para quando a internet de duas pessoas não deixa
 * uma alcançar a outra direto. As duas se conectam aqui e os pacotes passam de uma conexão para a outra.
 *
 * É fechado de propósito: os endereços que ele entrega são fictícios e só existem na memória deste
 * processo. Ele nunca abre conexão para fora, então não serve para alcançar a rede interna nem a
 * internet, só outra pessoa que também tenha uma credencial do GLCORD.
 */

const COOKIE = 0x2112a442;
const REALM = 'glcord';
const MAX_BACKLOG = 384 * 1024;
const MAX_PER_USER = 64;
const PERMISSION_MS = 5 * 60_000 + 10_000;
const CHANNEL_MS = 10 * 60_000 + 10_000;

const ATTR = {
  username: 0x0006, integrity: 0x0008, error: 0x0009, channel: 0x000c, lifetime: 0x000d, xorPeer: 0x0012, data: 0x0013,
  realm: 0x0014, nonce: 0x0015, xorRelayed: 0x0016, transport: 0x0019, xorMapped: 0x0020, fingerprint: 0x8028,
} as const;
const METHOD = { binding: 0x001, allocate: 0x003, refresh: 0x004, send: 0x006, data: 0x007, permission: 0x008, channel: 0x009 } as const;

interface Address { ip: string; port: number }
interface Message { method: number; kind: 'request' | 'indication' | 'other'; id: Buffer; attrs: Map<number, Buffer>; peers: Buffer[]; raw: Buffer; integrityAt: number }

/** A senha de uma credencial temporária, no padrão "use-auth-secret" do coturn. */
export const relayPassword = (secret: string, username: string) => createHmac('sha1', secret).update(username).digest('base64');

function typeOf(method: number, cls: 0 | 1 | 2 | 3): number {
  return (method & 0xf) | ((method & 0x70) << 1) | ((method & 0xf80) << 2) | ((cls & 1) << 4) | ((cls & 2) << 7);
}

export function parse(raw: Buffer): Message | null {
  if (raw.length < 20 || raw.readUInt32BE(4) !== COOKIE) return null;
  const type = raw.readUInt16BE(0);
  const cls = ((type >> 4) & 1) | ((type >> 7) & 2);
  const method = (type & 0xf) | ((type >> 1) & 0x70) | ((type >> 2) & 0xf80);
  const attrs = new Map<number, Buffer>();
  const peers: Buffer[] = [];
  let integrityAt = -1;
  for (let at = 20; at + 4 <= raw.length;) {
    const name = raw.readUInt16BE(at);
    const size = raw.readUInt16BE(at + 2);
    if (at + 4 + size > raw.length) return null;
    const value = raw.subarray(at + 4, at + 4 + size);
    if (name === ATTR.integrity) integrityAt = at;
    // Depois da assinatura só vale a soma de verificação: o resto não está assinado.
    if (integrityAt < 0 || name === ATTR.integrity) {
      if (name === ATTR.xorPeer) peers.push(value);
      if (!attrs.has(name)) attrs.set(name, value);
    }
    at += 4 + size + ((4 - (size % 4)) % 4);
  }
  return { method, kind: cls === 0 ? 'request' : cls === 1 ? 'indication' : 'other', id: raw.subarray(8, 20), attrs, peers, raw, integrityAt };
}

function attribute(name: number, value: Buffer): Buffer {
  const out = Buffer.alloc(4 + value.length + ((4 - (value.length % 4)) % 4));
  out.writeUInt16BE(name, 0);
  out.writeUInt16BE(value.length, 2);
  value.copy(out, 4);
  return out;
}

export function build(type: number, id: Buffer, attrs: [number, Buffer][], key?: Buffer): Buffer {
  const body = attrs.map(([name, value]) => attribute(name, value));
  const size = body.reduce((n, b) => n + b.length, 0) + (key ? 24 : 0);
  const head = Buffer.alloc(20);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(size, 2);
  head.writeUInt32BE(COOKIE, 4);
  id.copy(head, 8);
  const signed = Buffer.concat([head, ...body]);
  return key ? Buffer.concat([signed, attribute(ATTR.integrity, createHmac('sha1', key).update(signed).digest())]) : signed;
}

/** Só IPv4: os endereços daqui são fictícios e quem conecta por IPv6 recebe um no lugar do dele. */
export function xorAddress({ ip, port }: Address): Buffer {
  const out = Buffer.alloc(8);
  out[1] = 1;
  out.writeUInt16BE(port ^ (COOKIE >>> 16), 2);
  const numeric = ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
  out.writeUInt32BE((numeric ^ COOKIE) >>> 0, 4);
  return out;
}

export function readXorAddress(value: Buffer | undefined): Address | null {
  if (!value || value.length !== 8 || value[1] !== 1) return null;
  const numeric = (value.readUInt32BE(4) ^ COOKIE) >>> 0;
  return { ip: [24, 16, 8, 0].map((shift) => (numeric >>> shift) & 255).join('.'), port: value.readUInt16BE(2) ^ (COOKIE >>> 16) };
}

const number32 = (n: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const errorCode = (code: number, reason: string) => Buffer.concat([Buffer.from([0, 0, Math.floor(code / 100), code % 100]), Buffer.from(reason)]);

class Client {
  readonly nonce = randomBytes(12).toString('hex');
  user = '';
  key: Buffer | null = null;
  username = '';
  relayed: Address | null = null;
  expires = 0;
  readonly permissions = new Map<string, number>();
  /** canal → endereço, e o caminho de volta. */
  readonly channels = new Map<number, { ip: string; until: number }>();
  readonly channelOf = new Map<string, number>();
  private pending: Buffer = Buffer.alloc(0);

  constructor(readonly socket: net.Socket, private readonly relay: Relay) {
    socket.setNoDelay(true);
    socket.setTimeout(20_000, () => {
      if (!this.relayed) socket.destroy();
    });
    socket.on('data', (chunk: Buffer) => this.read(chunk));
    socket.on('error', () => socket.destroy());
    socket.on('close', () => relay.forget(this));
  }

  private read(chunk: Buffer) {
    let buffer = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    while (buffer.length >= 4) {
      const first = buffer[0]! >> 6;
      const size = buffer.readUInt16BE(2);
      let total: number;
      if (first === 0) total = 20 + size;
      else if (first === 1) total = 4 + size + ((4 - (size % 4)) % 4);
      else return void this.socket.destroy(); // Não é TURN.
      if (buffer.length < total) break;
      if (first === 1) this.relay.fromChannel(this, buffer.readUInt16BE(0), buffer.subarray(4, 4 + size));
      else this.relay.handle(this, Buffer.from(buffer.subarray(0, total)));
      if (this.socket.destroyed) return;
      buffer = buffer.subarray(total);
    }
    this.pending = buffer.length ? Buffer.from(buffer) : Buffer.alloc(0);
  }

  write(data: Buffer) {
    if (!this.socket.destroyed) this.socket.write(data);
  }

  /** Mídia atrasada não serve: com a fila cheia o pacote é descartado, como aconteceria na internet. */
  deliver(from: Address, payload: Buffer) {
    if (this.socket.destroyed || this.socket.writableLength > MAX_BACKLOG) return;
    const channel = this.channelOf.get(from.ip);
    if (channel !== undefined && this.channels.get(channel)!.until > Date.now()) {
      const pad = (4 - (payload.length % 4)) % 4;
      const out = Buffer.alloc(4 + payload.length + pad);
      out.writeUInt16BE(channel, 0);
      out.writeUInt16BE(payload.length, 2);
      payload.copy(out, 4);
      this.socket.write(out);
    } else {
      this.socket.write(build(typeOf(METHOD.data, 1), randomBytes(12), [[ATTR.xorPeer, xorAddress(from)], [ATTR.data, payload]]));
    }
  }
}

export class Relay {
  private readonly server: net.Server;
  private readonly clients = new Set<Client>();
  private readonly byIp = new Map<string, Client>();
  private next = randomBytes(2).readUInt16BE(0);
  private readonly sweeper: NodeJS.Timeout;
  /** Bytes repassados desde que ligou. */
  bytes = 0;

  constructor(private readonly secret: string) {
    this.server = net.createServer((socket) => {
      if (this.clients.size >= 2000) return void socket.destroy();
      this.clients.add(new Client(socket, this));
    });
    this.sweeper = setInterval(() => {
      for (const client of this.clients) if (client.relayed && client.expires < Date.now()) client.socket.destroy();
    }, 30_000).unref();
  }

  listen(port: number, host: string): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => resolve((this.server.address() as net.AddressInfo).port));
    });
  }

  close(): Promise<void> {
    clearInterval(this.sweeper);
    for (const { socket } of this.clients) socket.destroy();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  get size() {
    return this.byIp.size;
  }

  forget(client: Client) {
    this.clients.delete(client);
    this.free(client);
  }

  private free(client: Client) {
    if (client.relayed) this.byIp.delete(client.relayed.ip);
    client.relayed = null;
  }

  /** 198.18.0.0/15 é reservada para testes: nunca pertence a ninguém na internet. */
  private assign(client: Client): Address {
    let ip: string;
    do {
      this.next = (this.next + 1) % (2 ** 17 - 2);
      const n = this.next + 1;
      ip = `198.${18 + (n >> 16)}.${(n >> 8) & 255}.${n & 255}`;
    } while (this.byIp.has(ip));
    this.byIp.set(ip, client);
    return { ip, port: 50_000 };
  }

  private pass(from: Client, ip: string, payload: Buffer) {
    const to = this.byIp.get(ip);
    if (!from.relayed || !to || (from.permissions.get(ip) ?? 0) < Date.now()) return;
    if ((to.permissions.get(from.relayed.ip) ?? 0) < Date.now()) return;
    this.bytes += payload.length;
    to.deliver(from.relayed, payload);
  }

  fromChannel(client: Client, channel: number, payload: Buffer) {
    const bound = client.channels.get(channel);
    if (bound && bound.until > Date.now()) this.pass(client, bound.ip, payload);
  }

  private authorize(client: Client, message: Message): boolean {
    const reject = (code: number, reason: string) => {
      client.write(build(typeOf(message.method, 3), message.id, [
        [ATTR.error, errorCode(code, reason)], [ATTR.realm, Buffer.from(REALM)], [ATTR.nonce, Buffer.from(client.nonce)],
      ]));
      return false;
    };
    const signature = message.attrs.get(ATTR.integrity);
    const username = message.attrs.get(ATTR.username)?.toString();
    if (!signature || !username) return reject(401, 'Unauthorized');
    if (message.attrs.get(ATTR.nonce)?.toString() !== client.nonce) return reject(438, 'Stale Nonce');
    const [until, user] = [Number(username.split(':')[0]), username.slice(username.indexOf(':') + 1)];
    // A validade só conta para começar: quem já está numa chamada longa não cai no meio dela.
    if (client.username ? client.username !== username : !(until * 1000 > Date.now()) || !user) return reject(401, 'Unauthorized');
    const key = client.key ?? createHash('md5').update(`${username}:${REALM}:${relayPassword(this.secret, username)}`).digest();
    const signed = Buffer.from(message.raw.subarray(0, message.integrityAt));
    signed.writeUInt16BE(message.integrityAt - 20 + 24, 2);
    const expected = createHmac('sha1', key).update(signed).digest();
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return reject(401, 'Unauthorized');
    client.key = key;
    client.username = username;
    client.user = user;
    return true;
  }

  handle(client: Client, raw: Buffer) {
    const message = parse(raw);
    if (!message) return void client.socket.destroy();
    const { method, attrs, id } = message;
    if (message.kind === 'indication') {
      const peer = readXorAddress(message.peers[0]);
      const data = attrs.get(ATTR.data);
      if (method === METHOD.send && peer && data) this.pass(client, peer.ip, data);
      return;
    }
    if (message.kind !== 'request') return;
    const remote = client.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '';
    const mapped: Address = { ip: net.isIPv4(remote) ? remote : '198.51.100.1', port: client.socket.remotePort ?? 9 };
    if (method === METHOD.binding) return client.write(build(typeOf(method, 2), id, [[ATTR.xorMapped, xorAddress(mapped)]]));
    if (!this.authorize(client, message)) return;

    const ok = (list: [number, Buffer][] = []) => client.write(build(typeOf(method, 2), id, list, client.key!));
    const fail = (code: number, reason: string) => client.write(build(typeOf(method, 3), id, [[ATTR.error, errorCode(code, reason)]], client.key!));
    const lifetime = Math.min(3600, Math.max(0, attrs.get(ATTR.lifetime)?.length === 4 ? attrs.get(ATTR.lifetime)!.readUInt32BE(0) : 600));

    if (method === METHOD.allocate) {
      if (client.relayed) return fail(437, 'Allocation Mismatch');
      if (attrs.get(ATTR.transport)?.[0] !== 17) return fail(442, 'Unsupported Transport Protocol');
      if ([...this.clients].filter((c) => c.relayed && c.user === client.user).length >= MAX_PER_USER) return fail(486, 'Allocation Quota Reached');
      const seconds = Math.max(600, lifetime);
      client.relayed = this.assign(client);
      client.expires = Date.now() + seconds * 1000;
      return ok([[ATTR.xorRelayed, xorAddress(client.relayed)], [ATTR.lifetime, number32(seconds)], [ATTR.xorMapped, xorAddress(mapped)]]);
    }
    if (!client.relayed) return fail(437, 'Allocation Mismatch');
    if (method === METHOD.refresh) {
      if (lifetime === 0) this.free(client);
      else client.expires = Date.now() + Math.max(600, lifetime) * 1000;
      return ok([[ATTR.lifetime, number32(lifetime === 0 ? 0 : Math.max(600, lifetime))]]);
    }
    const peers = message.peers.map(readXorAddress);
    if (!peers.length || peers.some((p) => !p)) return fail(400, 'Bad Request');
    // Só dá para falar com quem também está neste repetidor.
    if (peers.some((p) => !/^198\.1[89]\./.test(p!.ip))) return fail(403, 'Forbidden');
    if (method === METHOD.permission) {
      if (client.permissions.size > 200) client.permissions.clear();
      for (const peer of peers) client.permissions.set(peer!.ip, Date.now() + PERMISSION_MS);
      return ok();
    }
    if (method === METHOD.channel) {
      const channel = attrs.get(ATTR.channel)?.length === 4 ? attrs.get(ATTR.channel)!.readUInt16BE(0) : 0;
      const { ip } = peers[0]!;
      const [bound, other] = [client.channels.get(channel), client.channelOf.get(ip)];
      if (channel < 0x4000 || channel > 0x4fff || (bound && bound.ip !== ip) || (other !== undefined && other !== channel)) return fail(400, 'Bad Request');
      client.channels.set(channel, { ip, until: Date.now() + CHANNEL_MS });
      client.channelOf.set(ip, channel);
      client.permissions.set(ip, Date.now() + PERMISSION_MS);
      return ok();
    }
    fail(400, 'Bad Request');
  }
}
