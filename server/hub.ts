import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { MAX_PEERS } from '../shared/constants.ts';
import type { ClientEvents, LeaveReason, PeerInfo, PeerState, Presence, PublicUser, ServerEvents } from '../shared/types.ts';
import { COOKIE, readSession } from './auth.ts';
import { memberCall, memberIds, pendingInvites, recentCalls, touchCall } from './calls.ts';
import { findUser, type Ctx } from './context.ts';
import { HttpError } from './errors.ts';
import { iceServers } from './ice.ts';
import { friendIds, friendsState } from './people.ts';

interface SocketData {
  user: PublicUser;
  sessionHash: string;
}
type Io = Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>;
type AppSocket = Socket<ClientEvents, ServerEvents, Record<string, never>, SocketData>;

interface Peer extends PeerInfo {
  callId: string;
  socketId: string;
  timer?: NodeJS.Timeout;
}

const idSchema = z.string().min(1).max(64);
const stateShape = {
  mic: z.boolean(),
  cam: z.boolean(),
  screen: z.enum(['text', 'motion']).nullable(),
  speaking: z.boolean(),
  watching: idSchema.nullable(),
};
const stateSchema = z.object(stateShape);
const partialStateSchema = z.object(stateShape).partial();
const joinSchema = z.object({ callId: idSchema, peerId: idSchema, state: stateSchema });
const signalSchema = z.object({ to: idSchema, signal: z.object({ sid: idSchema, rsid: idSchema.nullable() }).loose() });

const userRoom = (id: string) => `user:${id}`;
const callRoom = (id: string) => `call:${id}`;
const PRESENCE_GRACE_MS = 4000;

/** Tudo o que é ao vivo: quem está online, quem está em qual chamada e os avisos na hora. */
export class Hub {
  private io!: Io;
  private ctx!: Ctx;
  private readonly online = new Map<string, Set<string>>();
  private readonly offlineTimers = new Map<string, NodeJS.Timeout>();
  /** Uma pessoa está em no máximo uma chamada, por um aparelho só. */
  private readonly peers = new Map<string, Peer>();

  attach(ctx: Ctx, server: HttpServer) {
    this.ctx = ctx;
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
    for (const timer of this.offlineTimers.values()) clearTimeout(timer);
    await this.io.close();
  }

  // ── Consultas ────────────────────────────────────────────────────────────

  presenceOf(userId: string): Presence {
    if (this.peers.has(userId)) return 'in-call';
    return this.online.has(userId) ? 'online' : 'offline';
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
    return this.inCall(callId).map(({ peerId, user, mic, cam, screen, speaking, watching, reconnecting }) => ({
      peerId, user, mic, cam, screen, speaking, watching, reconnecting,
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
    this.pushFriends(...friendIds(this.ctx.db, userId));
  }

  private pushRoster(callId: string) {
    this.toCall(callId).emit('call:roster', { callId, peers: this.roster(callId) });
  }

  private pushPresence(userId: string) {
    this.pushFriends(...friendIds(this.ctx.db, userId));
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
    for (const other of this.inCall(peer.callId)) if (other.watching === peer.peerId) other.watching = null;
    this.pushRoster(peer.callId);
    this.pushPresence(peer.user.id);
    this.pushRecents(...memberIds(this.ctx.db, peer.callId));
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
    socket.emit('sync', {
      me: user,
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

    socket.on('call:join', guard(joinSchema, ({ callId, peerId, state }) => {
      memberCall(ctx.db, callId, user.id);
      const current = this.peers.get(user.id);
      const resumed = current?.peerId === peerId && current.callId === callId;
      if (current && !resumed) {
        if (current.socketId !== socket.id) {
          this.io.to(current.socketId).emit('call:out', { callId: current.callId, reason: 'replaced' });
        }
        this.removePeer(current);
      }
      if (!resumed && this.countIn(callId) >= MAX_PEERS) throw new HttpError(409, `A chamada está cheia. Cabem ${MAX_PEERS} pessoas.`);
      clearTimeout(current?.timer);
      this.peers.set(user.id, { ...state, callId, peerId, user: socket.data.user, socketId: socket.id, reconnecting: false });
      void socket.join(callRoom(callId));
      touchCall(ctx.db, callId, user.id);
      ctx.db.run('DELETE FROM invites WHERE call_id = ? AND to_id = ?', callId, user.id);
      this.pushRoster(callId);
      this.pushPresence(user.id);
      this.pushInvites(user.id);
      this.pushRecents(...memberIds(ctx.db, callId));
      return { peers: this.roster(callId), ice: iceServers(ctx.config, user.id) };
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
