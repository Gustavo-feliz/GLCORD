import { existsSync, readFileSync } from 'node:fs';
import type { Server as HttpServer } from 'node:http';
import path from 'node:path';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { BOARD, MAX_PEERS, PERMS } from '../shared/constants.ts';
import type { ChatMessage, ClientEvents, LeaveReason, PeerInfo, PeerState, Presence, PublicUser, ServerEvents, ServerInfo, Status } from '../shared/types.ts';
import { COOKIE, fullMe, readSession, readSettings } from './auth.ts';
import { pendingInvites, recentCalls, touchCall } from './calls.ts';
import { findUser, type Ctx } from './context.ts';
import { HttpError } from './errors.ts';
import { iceServers } from './ice.ts';
import { Jukebox, musicAction } from './music.ts';
import { directRooms } from './dms.ts';
import { friendIds, friendsState } from './people.ts';
import { markRead, memberCall, memberIds, needFree, permsOf, roomPath, serverMemberIds, unreadOf, type RoomRow } from './rooms.ts';
import { membersOf, serverInvitesOf, serversOf } from './servers.ts';

interface SocketData {
  user: PublicUser;
  sessionHash: string;
}
type Io = Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>;
type AppSocket = Socket<ClientEvents, ServerEvents, Record<string, never>, SocketData>;

interface Peer extends PeerInfo {
  callId: string;
  serverId: string | null;
  socketId: string;
  timer?: NodeJS.Timeout;
}

const idSchema = z.string().min(1).max(64);
const stateShape = {
  mic: z.boolean(),
  deaf: z.boolean(),
  cam: z.boolean(),
  screen: z.enum(['text', 'motion']).nullable(),
  speaking: z.boolean(),
  watching: idSchema.nullable(),
};
const stateSchema = z.object(stateShape);
const partialStateSchema = z.object(stateShape).partial();
const joinSchema = z.object({ callId: idSchema, peerId: idSchema, state: stateSchema });
const signalSchema = z.object({ to: idSchema, signal: z.object({ sid: idSchema, rsid: idSchema.nullable() }).loose() });

const funSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sound'), value: z.enum(BOARD) }),
  z.object({ kind: z.literal('emoji'), value: z.string().max(24).regex(/^(?:\p{RGI_Emoji})$/v) }),
]);

const userRoom = (id: string) => `user:${id}`;
const callRoom = (id: string) => `call:${id}`;
const serverRoom = (id: string) => `server:${id}`;
const PRESENCE_GRACE_MS = 4000;

/** Tudo o que é ao vivo: quem está online, quem está em qual chamada e os avisos na hora. */
export class Hub {
  private io!: Io;
  private ctx!: Ctx;
  private readonly online = new Map<string, Set<string>>();
  private readonly offlineTimers = new Map<string, NodeJS.Timeout>();
  /** Uma pessoa está em no máximo uma chamada, por um aparelho só. */
  private readonly peers = new Map<string, Peer>();
  private readonly memberTimers = new Map<string, NodeJS.Timeout>();

  readonly music = new Jukebox((callId, state) => this.toCall(callId).emit('music', { callId, state }));

  /** Muda a cada publicação: quem está com a página antiga aberta fica sabendo. */
  private version = '';

  attach(ctx: Ctx, server: HttpServer) {
    this.ctx = ctx;
    const page = path.join(ctx.config.webDir, 'index.html');
    this.version = existsSync(page) ? (/\/assets\/index-[\w-]+\.js/.exec(readFileSync(page, 'utf8'))?.[0] ?? '') : '';
    this.io = new Server(server, {
      serveClient: false,
      maxHttpBufferSize: 256 * 1024,
      pingInterval: 5000,
      pingTimeout: 7000,
      allowRequest: (req, done) => done(null, sameOrigin(req.headers)),
    });
    this.io.use((socket, next) => {
      const token = parseCookie(socket.handshake.headers.cookie)[COOKIE];
      const session = readSession(ctx.db, token);
      if (!session) return next(new Error('unauthorized'));
      socket.data = { user: session.user, sessionHash: session.tokenHash };
      next();
    });
    this.io.on('connection', (socket) => this.onConnection(socket));
  }

  async close() {
    for (const peer of this.peers.values()) clearTimeout(peer.timer);
    for (const timer of [...this.offlineTimers.values(), ...this.memberTimers.values()]) clearTimeout(timer);
    await this.io.close();
  }

  // ── Consultas ────────────────────────────────────────────────────────────

  presenceOf(userId: string): { presence: Presence; inCall: boolean } {
    const status = this.online.has(userId) ? this.ctx.db.get<{ status: Status }>('SELECT status FROM users WHERE id = ?', userId)?.status : undefined;
    if (!status || status === 'invisible') return { presence: 'offline', inCall: false };
    return { presence: status, inCall: this.peers.has(userId) };
  }

  /** Quem está em cada canal de voz do servidor. */
  voiceOf(serverId: string, viewer: string): ServerInfo['voice'] {
    const voice: ServerInfo['voice'] = {};
    const seen = new Map<string, boolean>();
    for (const p of this.peers.values()) {
      if (p.serverId !== serverId) continue;
      if (!seen.has(p.callId)) seen.set(p.callId, this.canSee(p.callId, viewer));
      if (seen.get(p.callId)) (voice[p.callId] ??= []).push({ user: p.user, mic: p.mic, deaf: p.deaf, cam: p.cam, screen: p.screen !== null });
    }
    return voice;
  }

  private canSee(callId: string, userId: string) {
    return this.ctx.db.get('SELECT 1 FROM room_people WHERE call_id = ? AND user_id = ?', callId, userId) !== undefined;
  }

  /** Amigos, conversas e servidores: quem precisa saber quando algo desta pessoa muda. */
  contactsOf(userId: string): string[] {
    const talking = this.ctx.db.all<{ id: string }>(
      `SELECT o.user_id AS id FROM call_members m JOIN calls c ON c.id = m.call_id AND c.kind = 'dm'
       JOIN call_members o ON o.call_id = c.id AND o.user_id <> m.user_id WHERE m.user_id = ?`, userId,
    ).map((r) => r.id);
    return [...new Set([...friendIds(this.ctx.db, userId), ...talking])];
  }

  callOf(userId: string): string | undefined {
    return this.peers.get(userId)?.callId;
  }

  isIn(callId: string, userId: string) {
    return this.peers.get(userId)?.callId === callId;
  }

  inSameCall(a: string, b: string) {
    const callId = this.peers.get(a)?.callId;
    return callId !== undefined && this.isIn(callId, b);
  }

  private inCall(callId: string) {
    return [...this.peers.values()].filter((p) => p.callId === callId);
  }

  countIn(callId: string) {
    return this.inCall(callId).length;
  }

  private roster(callId: string): PeerInfo[] {
    return this.inCall(callId).map(({ peerId, user, mic, deaf, cam, screen, speaking, watching, reconnecting }) => ({
      peerId, user, mic, deaf, cam, screen, speaking, watching, reconnecting,
    }));
  }

  // ── Avisos ───────────────────────────────────────────────────────────────

  toCall(callId: string) {
    return this.io.to(callRoom(callId));
  }

  private isOnline(userId: string) {
    return this.online.has(userId);
  }

  pushFriends(...userIds: string[]) {
    for (const id of userIds) if (this.isOnline(id)) this.io.to(userRoom(id)).emit('friends', friendsState(this.ctx, id));
  }

  pushInvites(...userIds: string[]) {
    for (const id of userIds) if (this.isOnline(id)) this.io.to(userRoom(id)).emit('invites', pendingInvites(this.ctx, id));
  }

  pushRecents(...userIds: string[]) {
    for (const id of userIds) if (this.isOnline(id)) this.io.to(userRoom(id)).emit('recents', recentCalls(this.ctx, id));
  }

  pushServers(...userIds: string[]) {
    for (const id of userIds) if (this.isOnline(id)) this.io.to(userRoom(id)).emit('servers', serversOf(this.ctx, id));
  }

  pushServerInvites(...userIds: string[]) {
    for (const id of userIds) if (this.isOnline(id)) this.io.to(userRoom(id)).emit('serverInvites', serverInvitesOf(this.ctx, id));
  }

  pushDms(...userIds: string[]) {
    for (const id of userIds) if (this.isOnline(id)) this.io.to(userRoom(id)).emit('dms', directRooms(this.ctx, id));
  }

  /** Junta mudanças próximas em um aviso só. */
  pushMembers(serverId: string) {
    if (this.memberTimers.has(serverId)) return;
    this.memberTimers.set(serverId, setTimeout(() => {
      this.memberTimers.delete(serverId);
      this.io.to(serverRoom(serverId)).emit('server:members', { serverId, members: membersOf(this.ctx, serverId) });
    }, 150));
  }

  private pushVoice(serverId: string | null) {
    if (!serverId) return;
    for (const id of serverMemberIds(this.ctx.db, serverId)) {
      if (this.isOnline(id)) this.io.to(userRoom(id)).emit('server:voice', { serverId, voice: this.voiceOf(serverId, id) });
    }
  }

  /** Um canal ficou privado ou um cargo mudou: quem perdeu o acesso sai na hora. */
  checkAccess(serverId: string) {
    const locked = this.ctx.db.all<{ id: string }>('SELECT id FROM calls WHERE server_id = ? AND locked = 1', serverId);
    for (const { id } of locked) {
      const allowed = new Set(memberIds(this.ctx.db, id));
      const out = new Set<string>();
      for (const socket of this.io.sockets.sockets.values()) {
        if (socket.rooms.has(callRoom(id)) && !allowed.has(socket.data.user.id)) out.add(socket.data.user.id);
      }
      if (out.size) this.expel(id, [...out], 'removed');
    }
  }

  pullFromVoice(serverId: string, userId: string): boolean {
    const peer = this.peers.get(userId);
    if (peer?.serverId !== serverId) return false;
    this.io.to(peer.socketId).emit('call:out', { callId: peer.callId, reason: 'removed' });
    this.removePeer(peer);
    return true;
  }

  moveVoice(serverId: string, userId: string, to: string): boolean {
    const peer = this.peers.get(userId);
    if (peer?.serverId !== serverId) return false;
    this.io.to(peer.socketId).emit('call:move', { callId: to });
    return true;
  }

  enterServer(serverId: string, userId: string) {
    for (const socket of this.socketsOf(userId)) void socket.join(serverRoom(serverId));
  }

  leaveServer(serverId: string, userId: string, channelIds: string[]) {
    for (const socket of this.socketsOf(userId)) {
      void socket.leave(serverRoom(serverId));
      for (const id of channelIds) void socket.leave(callRoom(id));
    }
    const peer = this.peers.get(userId);
    if (peer && channelIds.includes(peer.callId)) {
      this.io.to(peer.socketId).emit('call:out', { callId: peer.callId, reason: 'removed' });
      this.removePeer(peer);
    }
    this.pushServers(userId);
  }

  /** Avisa todo mundo da sala que chegou mensagem, mesmo quem está olhando outra coisa. */
  announce(room: RoomRow, message: ChatMessage, userIds: string[], cited: Set<string>) {
    const server = room.server_id ? this.ctx.db.get<{ name: string }>('SELECT name FROM servers WHERE id = ?', room.server_id) : undefined;
    const excerpt = (message.text || (message.file ? `enviou ${message.file.name}` : '')).slice(0, 140);
    for (const id of userIds) {
      if (!this.isOnline(id)) continue;
      const title = room.kind === 'dm' ? message.author.name : server ? `${room.name}, em ${server.name}` : (memberCall(this.ctx.db, room.id, id).nickname ?? room.code);
      this.io.to(userRoom(id)).emit('activity', {
        room: { id: room.id, kind: room.kind, serverId: room.server_id, title, path: roomPath(room) },
        message: { id: message.id, author: message.author, excerpt }, mention: cited.has(id),
      });
    }
    if (room.kind === 'dm') this.pushDms(message.author.id, ...userIds);
  }

  inviteDeclined(inviterId: string, by: PublicUser) {
    this.io.to(userRoom(inviterId)).emit('invite:declined', by);
  }

  codeChanged(callId: string, code: string) {
    this.toCall(callId).emit('call:code', { callId, code });
    const { db } = this.ctx;
    this.pushRecents(...memberIds(db, callId));
    this.pushInvites(...db.all<{ to_id: string }>('SELECT to_id FROM invites WHERE call_id = ?', callId).map((r) => r.to_id));
  }

  userChanged(userId: string) {
    const user = findUser(this.ctx.db, userId);
    if (!user) return;
    for (const socket of this.socketsOf(userId)) socket.data.user = user;
    const peer = this.peers.get(userId);
    if (peer) {
      peer.user = user;
      this.pushRoster(peer.callId);
    }
    this.io.to(userRoom(userId)).emit('me', fullMe(this.ctx.db, userId));
    this.pushPresence(userId);
  }

  private pushRoster(callId: string) {
    this.toCall(callId).emit('call:roster', { callId, peers: this.roster(callId) });
    const serverId = this.inCall(callId)[0]?.serverId;
    if (serverId) this.pushVoice(serverId);
  }

  private pushPresence(userId: string) {
    const contacts = this.contactsOf(userId);
    this.pushFriends(...contacts);
    this.pushDms(...contacts);
    for (const { server_id } of this.ctx.db.all<{ server_id: string }>('SELECT server_id FROM server_members WHERE user_id = ? AND banned = 0', userId)) {
      this.pushMembers(server_id);
    }
  }

  private socketsOf(userId: string): AppSocket[] {
    return [...(this.online.get(userId) ?? [])].flatMap((id) => this.io.sockets.sockets.get(id) ?? []);
  }

  dropSession(sessionHash: string) {
    for (const socket of this.io.sockets.sockets.values()) {
      if (socket.data.sessionHash !== sessionHash) continue;
      const peer = this.peerOf(socket);
      if (peer) this.removePeer(peer);
      socket.disconnect(true);
    }
  }

  expel(callId: string, userIds: string[], reason: LeaveReason) {
    for (const id of userIds) {
      for (const socket of this.socketsOf(id)) {
        if (socket.rooms.has(callRoom(callId))) socket.emit('call:out', { callId, reason });
        void socket.leave(callRoom(callId));
      }
      const peer = this.peers.get(id);
      if (peer?.callId === callId) this.removePeer(peer);
    }
    this.pushRecents(...userIds);
  }

  // ── Conexões ─────────────────────────────────────────────────────────────

  private peerOf(socket: AppSocket): Peer | undefined {
    const peer = this.peers.get(socket.data.user.id);
    return peer?.socketId === socket.id ? peer : undefined;
  }

  private removePeer(peer: Peer) {
    clearTimeout(peer.timer);
    if (this.peers.get(peer.user.id) !== peer) return;
    this.peers.delete(peer.user.id);
    if (this.countIn(peer.callId) === 0) this.music.clear(peer.callId);
    for (const other of this.inCall(peer.callId)) if (other.watching === peer.peerId) other.watching = null;
    this.pushRoster(peer.callId);
    this.pushVoice(peer.serverId);
    this.pushPresence(peer.user.id);
    if (!peer.serverId) this.pushRecents(...memberIds(this.ctx.db, peer.callId));
  }

  private onConnection(socket: AppSocket) {
    const { ctx } = this;
    const { user } = socket.data;
    const first = !this.online.has(user.id);
    const sockets = this.online.get(user.id) ?? new Set<string>();
    sockets.add(socket.id);
    this.online.set(user.id, sockets);
    clearTimeout(this.offlineTimers.get(user.id));
    this.offlineTimers.delete(user.id);
    void socket.join(userRoom(user.id));
    for (const { server_id } of ctx.db.all<{ server_id: string }>('SELECT server_id FROM server_members WHERE user_id = ? AND banned = 0', user.id)) {
      void socket.join(serverRoom(server_id));
    }
    socket.emit('sync', {
      version: this.version,
      me: fullMe(ctx.db, user.id),
      settings: readSettings(ctx.db, user.id),
      servers: serversOf(ctx, user.id),
      serverInvites: serverInvitesOf(ctx, user.id),
      dms: directRooms(ctx, user.id),
      unread: unreadOf(ctx.db, user.id),
      friends: friendsState(ctx, user.id),
      invites: pendingInvites(ctx, user.id),
      recents: recentCalls(ctx, user.id),
    });
    if (first) this.pushPresence(user.id);

    /** Valida a entrada e transforma erro em resposta. */
    const guard = <T extends z.ZodType>(schema: T, run: (data: z.infer<T>) => object | void) => (raw: unknown, ack?: unknown) => {
      const answer = typeof ack === 'function' ? (ack as (reply: object) => void) : () => {};
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return answer({ ok: false, error: 'Pedido inválido.' });
      try {
        answer({ ok: true, ...run(parsed.data) });
      } catch (error) {
        if (!(error instanceof HttpError)) ctx.log.error(error);
        answer({ ok: false, error: error instanceof HttpError ? error.message : 'Algo deu errado no servidor.' });
      }
    };

    socket.on('call:subscribe', guard(z.object({ callId: idSchema }), ({ callId }) => {
      memberCall(ctx.db, callId, user.id);
      void socket.join(callRoom(callId));
      return { peers: this.roster(callId) };
    }));

    socket.on('call:unsubscribe', guard(z.object({ callId: idSchema }), ({ callId }) => {
      if (this.peerOf(socket)?.callId !== callId) void socket.leave(callRoom(callId));
    }));

    socket.on('server:open', guard(z.object({ serverId: idSchema }), ({ serverId }) => {
      if (!serverMemberIds(ctx.db, serverId).includes(user.id)) throw new HttpError(404, 'Esse servidor não existe mais.');
      return { members: membersOf(ctx, serverId) };
    }));

    socket.on('read', guard(z.object({ callId: idSchema, id: z.number().int().min(0) }), ({ callId, id }) => {
      memberCall(ctx.db, callId, user.id);
      markRead(ctx.db, callId, user.id, id);
      this.io.to(userRoom(user.id)).emit('read', { callId, unread: unreadOf(ctx.db, user.id, callId)[callId] ?? null });
    }));

    let lastTyping = 0;
    socket.on('typing', guard(z.object({ callId: idSchema }), ({ callId }) => {
      if (Date.now() - lastTyping < 1500 || !socket.rooms.has(callRoom(callId))) return;
      lastTyping = Date.now();
      socket.to(callRoom(callId)).volatile.emit('typing', { callId, user: socket.data.user });
    }));

    socket.on('call:join', guard(joinSchema, ({ callId, peerId, state }) => {
      const room = memberCall(ctx.db, callId, user.id);
      if (room.kind === 'text') throw new HttpError(400, 'Esse canal é só de texto.');
      needFree(ctx.db, room.server_id, user.id);
      const current = this.peers.get(user.id);
      const resumed = current?.peerId === peerId && current.callId === callId;
      if (current && !resumed) {
        if (current.socketId !== socket.id) {
          this.io.to(current.socketId).emit('call:out', { callId: current.callId, reason: 'replaced' });
        }
        this.removePeer(current);
      }
      if (!resumed && this.countIn(callId) >= MAX_PEERS) throw new HttpError(409, `A chamada está cheia. Cabem ${MAX_PEERS} pessoas.`);
      if (!resumed && room.user_limit && this.countIn(callId) >= room.user_limit && !(permsOf(ctx.db, room.server_id!, user.id) & PERMS.channels)) {
        throw new HttpError(409, `Esse canal está cheio. Cabem ${room.user_limit}.`);
      }
      clearTimeout(current?.timer);
      this.peers.set(user.id, { ...state, callId, serverId: room.server_id, peerId, user: socket.data.user, socketId: socket.id, reconnecting: false });
      void socket.join(callRoom(callId));
      if (room.kind === 'call') touchCall(ctx.db, callId, user.id);
      ctx.db.run('DELETE FROM invites WHERE call_id = ? AND to_id = ?', callId, user.id);
      this.pushRoster(callId);
      this.pushPresence(user.id);
      this.pushInvites(user.id);
      if (room.kind === 'call') this.pushRecents(...memberIds(ctx.db, callId));
      return { peers: this.roster(callId), ice: iceServers(ctx.config, user.id), music: this.music.state(callId) };
    }));

    socket.on('call:leave', () => {
      const peer = this.peerOf(socket);
      if (peer) this.removePeer(peer);
    });

    socket.on('call:state', guard(partialStateSchema, (state: Partial<PeerState>) => {
      const peer = this.peerOf(socket);
      if (!peer) return;
      Object.assign(peer, state);
      const keys = Object.keys(state);
      if (keys.length === 1 && keys[0] === 'speaking') {
        this.toCall(peer.callId).volatile.emit('call:speaking', { callId: peer.callId, peerId: peer.peerId, speaking: peer.speaking });
      } else {
        this.pushRoster(peer.callId);
      }
    }));

    socket.on('music', guard(musicAction, (action) => {
      const peer = this.peerOf(socket);
      if (!peer) return;
      ctx.limiter.hit(`music-act:${user.id}`, 60, 10_000);
      if (action.do === 'stuck') return console.warn(`Música não tocou para uma pessoa: ${action.why.replace(/[^\p{L}\p{N} ,/.-]/gu, '')} | ${String(socket.handshake.headers['user-agent']).slice(0, 200)}`);
      this.music.act(peer.callId, user.id, action, this.countIn(peer.callId));
    }));

    const lastFun = { sound: 0, emoji: 0 };
    socket.on('call:fun', guard(funSchema, ({ kind, value }) => {
      const peer = this.peerOf(socket);
      if (!peer || Date.now() - lastFun[kind] < (kind === 'sound' ? 1200 : 250)) return;
      lastFun[kind] = Date.now();
      this.toCall(peer.callId).volatile.emit('call:fun', { callId: peer.callId, peerId: peer.peerId, kind, value });
    }));

    socket.on('signal', guard(signalSchema, ({ to, signal }) => {
      const me = this.peerOf(socket);
      const target = me && this.inCall(me.callId).find((p) => p.peerId === to);
      if (me && target) this.io.to(target.socketId).emit('signal', { from: me.peerId, signal: signal as never });
    }));

    socket.on('disconnect', () => {
      const peer = this.peerOf(socket);
      if (peer) {
        peer.reconnecting = true;
        peer.speaking = false;
        peer.timer = setTimeout(() => this.removePeer(peer), ctx.config.reconnectGraceMs);
        this.pushRoster(peer.callId);
      }
      sockets.delete(socket.id);
      if (sockets.size > 0) return;
      this.offlineTimers.set(user.id, setTimeout(() => {
        this.offlineTimers.delete(user.id);
        if (sockets.size > 0) return;
        this.online.delete(user.id);
        this.pushPresence(user.id);
      }, PRESENCE_GRACE_MS));
    });
  }
}

type Headers = Record<string, string | string[] | undefined>;

/** Recusa pedidos vindos de outro site. Sem Origin (curl, apps) não há cookie de navegador em jogo. */
export function sameOrigin(headers: Headers): boolean {
  const { origin } = headers;
  if (typeof origin !== 'string') return true;
  const hosts = [headers.host, headers['x-forwarded-host']].flatMap((h) => (typeof h === 'string' ? h.split(',').map((s) => s.trim()) : []));
  try {
    return hosts.includes(new URL(origin).host);
  } catch {
    return false;
  }
}

function parseCookie(header: string | undefined): Record<string, string> {
  return Object.fromEntries((header ?? '').split(';').flatMap((part) => {
    const at = part.indexOf('=');
    return at > 0 ? [[part.slice(0, at).trim(), decodeURIComponent(part.slice(at + 1).trim())]] : [];
  }));
}
