import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { buildApp } from '../../server/app.ts';
import type { Config } from '../../server/config.ts';
import type { ClientEvents, ServerEvents } from '../../shared/types.ts';

export type Client = Awaited<ReturnType<Site['person']>>;

export class Site {
  app!: FastifyInstance;
  url = '';
  readonly dataDir = mkdtempSync(path.join(tmpdir(), 'glcord-'));
  private readonly sockets: Socket[] = [];

  constructor(private readonly overrides: Partial<Config> = {}) {}

  async start() {
    this.app = await buildApp({
      host: '127.0.0.1', port: 0, dataDir: this.dataDir, webDir: path.resolve('dist/none'), signupCode: '',
      maxUploadBytes: 20 * 1024 * 1024, stunUrls: [], turnUrls: [], turnSecret: '', relay: null, youtubeKey: '', reconnectGraceMs: 400, ...this.overrides,
    });
    await this.app.listen({ port: 0, host: '127.0.0.1' });
    this.url = `http://127.0.0.1:${(this.app.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(wipe = true) {
    for (const s of this.sockets.splice(0)) s.disconnect();
    await this.app.close();
    if (wipe) rmSync(this.dataDir, { recursive: true, force: true });
  }

  async person(name: string, password = 'senha-boa-123', route: 'signup' | 'login' = 'signup') {
    const res = await fetch(`${this.url}/api/auth/${route}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password }),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const { user } = (await res.json()) as { user: { id: string; name: string } };
    const raw = (url: string, init: RequestInit = {}) => fetch(this.url + url, { ...init, headers: { cookie, ...(init.headers as object) } });
    const api = async (method: string, url: string, body?: unknown) => {
      const r = await raw(url, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as any };
    };
    const socket = () => {
      const s: Socket<ServerEvents, ClientEvents> = io(this.url, { extraHeaders: { cookie }, transports: ['websocket'], forceNew: true, reconnection: false });
      this.sockets.push(s as unknown as Socket);
      return s;
    };
    return { ...user, cookie, raw, api, socket };
  }
}

export const once = <T>(socket: Socket<any, any>, event: string, test: (data: T) => boolean = () => true, ms = 3000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`não chegou: ${event}`)), ms);
    const listen = (data: T) => {
      if (!test(data)) return;
      clearTimeout(timer);
      socket.off(event, listen);
      resolve(data);
    };
    socket.on(event, listen);
  });

export const silent = async (socket: Socket<any, any>, event: string, ms = 300) => {
  let got = false;
  socket.on(event, () => (got = true));
  await new Promise((r) => setTimeout(r, ms));
  return !got;
};
