import { randomInt, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { CODE_ALPHABET, normalizeCode } from '../shared/constants.ts';
import type { CallDetails, CallSummary, Invite, PublicUser, RoomKind } from '../shared/types.ts';
import { param, parse, toUser, type Ctx, type Routes, type UserRow } from './context.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { MINUTE } from './limiter.ts';
import { memberCall, memberIds, startReading, type RoomRow } from './rooms.ts';
import { findByName, isBlocked, relation, requestFriend } from './people.ts';

const NO_CALL = 'Não achei nenhuma chamada com esse código.';

export function generateCode(): string {
  const chars = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `GL-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

function freshCode(db: Db): string {
  for (;;) {
    const code = generateCode();
    if (!db.get('SELECT 1 FROM calls WHERE code = ?', code)) return code;
  }
}

function ownedCall(db: Db, callId: string, userId: string): RoomRow {
  const call = memberCall(db, callId, userId);
  if (call.kind !== 'call') throw new HttpError(400, 'Isso só vale para chamadas por código.');
  if (call.owner_id !== userId) throw new HttpError(403, 'Só quem criou a chamada pode fazer isso.');
  return call;
}

export function addMember(db: Db, callId: string, userId: string) {
  db.run(
    `INSERT INTO call_members (call_id, user_id, last_used_at) VALUES (?, ?, ?)
     ON CONFLICT (call_id, user_id) DO UPDATE SET last_used_at = excluded.last_used_at, hidden = 0, removed = 0`,
    callId, userId, Date.now(),
  );
  startReading(db, callId, userId);
}

export function touchCall(db: Db, callId: string, userId: string) {
  db.run('UPDATE call_members SET last_used_at = ?, hidden = 0 WHERE call_id = ? AND user_id = ?', Date.now(), callId, userId);
}

export function recentCalls(ctx: Ctx, userId: string): CallSummary[] {
  return ctx.db.all<{ id: string; code: string; owner_id: string; nickname: string | null; last_used_at: number }>(
    `SELECT c.id, c.code, c.owner_id, m.nickname, m.last_used_at
     FROM call_members m JOIN calls c ON c.id = m.call_id
     WHERE m.user_id = ? AND c.kind = 'call' AND m.hidden = 0 AND m.removed = 0 ORDER BY m.last_used_at DESC LIMIT 20`, userId,
  ).map((r) => ({
    id: r.id, code: r.code, nickname: r.nickname, isOwner: r.owner_id === userId,
    lastUsedAt: r.last_used_at, online: ctx.hub.countIn(r.id),
  }));
}

export function pendingInvites(ctx: Ctx, userId: string): Invite[] {
  return ctx.db.all<UserRow & { invite_id: string; call_id: string; code: string; kind: RoomKind; nickname: string | null; created_at: number }>(
    `SELECT i.id AS invite_id, i.call_id, c.code, c.kind, m.nickname, i.created_at, u.id, u.name, u.avatar, u.color, u.status_text
     FROM invites i JOIN calls c ON c.id = i.call_id JOIN users u ON u.id = i.from_id
     LEFT JOIN call_members m ON m.call_id = i.call_id AND m.user_id = i.from_id
     WHERE i.to_id = ? ORDER BY i.created_at DESC LIMIT 20`, userId,
  ).map((r) => ({ id: r.invite_id, callId: r.call_id, kind: r.kind, code: r.kind === 'call' ? r.code : '', label: r.nickname, createdAt: r.created_at, from: toUser(r) }));
}

export function details(db: Db, call: RoomRow, userId: string): CallDetails {
  const members = db.all<UserRow>(
    `SELECT u.id, u.name, u.avatar, u.color, u.status_text FROM call_members m JOIN users u ON u.id = m.user_id
     WHERE m.call_id = ? AND m.removed = 0 ORDER BY u.name_key`, call.id,
  ).map(toUser);
  return {
    id: call.id, kind: call.kind, serverId: call.server_id, code: call.kind === 'call' ? call.code : '',
    name: call.kind === 'dm' ? (members.find((m) => m.id !== userId)?.name ?? '') : call.name,
    nickname: call.nickname, isOwner: call.kind === 'call' && call.owner_id === userId, members,
  };
}

const memberKind = (db: Db, id: string) => db.get<{ kind: RoomKind }>('SELECT kind FROM calls WHERE id = ?', id)?.kind;

function createCall(db: Db, ownerId: string): string {
  const id = randomUUID();
  db.tx(() => {
    db.run('INSERT INTO calls (id, code, owner_id, created_at) VALUES (?, ?, ?, ?)', id, freshCode(db), ownerId, Date.now());
    addMember(db, id, ownerId);
  });
  return id;
}

export function invite(ctx: Ctx, call: RoomRow, from: PublicUser, to: PublicUser) {
  const { db, hub } = ctx;
  if (call.server_id) throw new HttpError(400, 'Para chamar alguém para cá, convide para o servidor.');
  if (call.kind === 'dm' && !memberIds(db, call.id).includes(to.id)) throw new HttpError(400, 'Essa conversa é só de vocês dois. Crie uma chamada para juntar mais gente.');
  if (isBlocked(db, to.id, from.id)) throw new HttpError(404, 'Não achei ninguém com esse nome.');
  if (hub.isIn(call.id, to.id)) throw new HttpError(409, `${to.name} já está na chamada.`);
  const removed = db.get<{ removed: number }>('SELECT removed FROM call_members WHERE call_id = ? AND user_id = ?', call.id, to.id)?.removed;
  if (removed && call.owner_id !== from.id) throw new HttpError(403, `${to.name} foi removido por quem criou a chamada.`);
  db.run(
    `INSERT INTO invites (id, call_id, from_id, to_id, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (call_id, to_id) DO UPDATE SET id = excluded.id, from_id = excluded.from_id, created_at = excluded.created_at`,
    randomUUID(), call.id, from.id, to.id, Date.now(),
  );
  hub.pushInvites(to.id);
}

const inviteSchema = z.union([z.object({ name: z.string().min(1).max(80) }), z.object({ userId: z.string().max(64) })]);

export const callRoutes: Routes = (app, ctx) => {
  const { db, hub, limiter } = ctx;

  const inviteFriend = (call: RoomRow, from: PublicUser, userId: string) => {
    if (call.kind !== 'dm' && relation(db, from.id, userId) !== 'friends') throw new HttpError(403, 'Vocês ainda não são amigos. Convide pelo nome.');
    const row = db.get<UserRow>('SELECT id, name, avatar, color, status_text FROM users WHERE id = ?', userId);
    if (!row) throw new HttpError(404, 'Essa pessoa não existe mais.');
    invite(ctx, call, from, toUser(row));
  };

  app.post('/api/calls', (request) => {
    limiter.hit(`create:${request.user.id}`, 30, 10 * MINUTE);
    const { inviteUserId } = parse(z.object({ inviteUserId: z.string().max(64).optional() }), request.body ?? {});
    if (inviteUserId && relation(db, request.user.id, inviteUserId) !== 'friends') throw new HttpError(403, 'Vocês não são amigos.');
    const call = memberCall(db, createCall(db, request.user.id), request.user.id);
    if (inviteUserId) inviteFriend(call, request.user, inviteUserId);
    hub.pushRecents(request.user.id);
    return details(db, call, request.user.id);
  });

  app.post('/api/calls/enter', (request) => {
    const me = request.user;
    const byUser = `code:${me.id}`;
    const byIp = `code:${request.ip}`;
    limiter.check(byUser, 20, 10 * MINUTE);
    limiter.check(byIp, 60, 10 * MINUTE);
    const code = normalizeCode(parse(z.object({ code: z.string().max(300) }), request.body).code);
    const row = code ? db.get<{ id: string }>("SELECT id FROM calls WHERE code = ? AND kind = 'call'", code) : undefined;
    if (!row) {
      limiter.add(byUser, 10 * MINUTE);
      limiter.add(byIp, 10 * MINUTE);
      throw new HttpError(404, code ? NO_CALL : 'Esse código não está completo. Ele é assim: GL-7K4M-Q2.');
    }
    const removed = db.get<{ removed: number }>('SELECT removed FROM call_members WHERE call_id = ? AND user_id = ?', row.id, me.id)?.removed;
    if (removed) throw new HttpError(403, 'Você foi removido desta chamada. Só quem criou pode te convidar de novo.');
    addMember(db, row.id, me.id);
    db.run('DELETE FROM invites WHERE call_id = ? AND to_id = ?', row.id, me.id);
    hub.pushRecents(me.id);
    hub.pushInvites(me.id);
    return details(db, memberCall(db, row.id, me.id), me.id);
  });

  app.get('/api/calls/:id', (request) => details(db, memberCall(db, param(request, 'id'), request.user.id), request.user.id));

  app.patch('/api/calls/:id', (request) => {
    const call = memberCall(db, param(request, 'id'), request.user.id);
    const { nickname } = parse(z.object({ nickname: z.string().trim().max(40, 'Use até 40 letras.') }), request.body);
    db.run('UPDATE call_members SET nickname = ? WHERE call_id = ? AND user_id = ?', nickname || null, call.id, request.user.id);
    hub.pushRecents(request.user.id);
    return { nickname: nickname || null };
  });

  app.delete('/api/calls/:id/recent', (request) => {
    const call = memberCall(db, param(request, 'id'), request.user.id);
    db.run('UPDATE call_members SET hidden = 1 WHERE call_id = ? AND user_id = ?', call.id, request.user.id);
    hub.pushRecents(request.user.id);
    return { ok: true };
  });

  app.post('/api/calls/:id/invites', (request) => {
    const me = request.user;
    limiter.hit(`invite:${me.id}`, 60, 10 * MINUTE);
    const call = memberCall(db, param(request, 'id'), me.id);
    const input = parse(inviteSchema, request.body);
    if ('userId' in input) {
      inviteFriend(call, me, input.userId);
      return { friendRequested: false };
    }
    const user = findByName(ctx, me, input.name);
    const isFriend = relation(db, me.id, user.id) === 'friends';
    invite(ctx, call, me, user);
    if (isFriend) return { friendRequested: false, user };
    try {
      requestFriend(ctx, me.id, user.id);
      return { friendRequested: true, user };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return { friendRequested: false, user }; // Não aceita pedidos de amizade: o convite vai assim mesmo.
    }
  });

  const takeInvite = (id: string, userId: string) => {
    const row = db.get<{ call_id: string; from_id: string }>('SELECT call_id, from_id FROM invites WHERE id = ? AND to_id = ?', id, userId);
    if (!row) throw new HttpError(404, 'Esse convite não vale mais.');
    db.run('DELETE FROM invites WHERE id = ?', id);
    return row;
  };

  app.post('/api/invites/:id/accept', (request) => {
    const me = request.user.id;
    const { call_id } = takeInvite(param(request, 'id'), me);
    if (memberKind(db, call_id) === 'call') addMember(db, call_id, me);
    hub.pushInvites(me);
    hub.pushRecents(me);
    return details(db, memberCall(db, call_id, me), me);
  });

  app.post('/api/invites/:id/decline', (request) => {
    const { from_id } = takeInvite(param(request, 'id'), request.user.id);
    hub.pushInvites(request.user.id);
    hub.inviteDeclined(from_id, request.user);
    return { ok: true };
  });

  app.post('/api/calls/:id/code', (request) => {
    const call = ownedCall(db, param(request, 'id'), request.user.id);
    const code = freshCode(db);
    db.run('UPDATE calls SET code = ? WHERE id = ?', code, call.id);
    hub.codeChanged(call.id, code);
    return { code };
  });

  app.delete('/api/calls/:id/members/:userId', (request) => {
    const call = ownedCall(db, param(request, 'id'), request.user.id);
    const userId = param(request, 'userId');
    if (userId === request.user.id) throw new HttpError(400, 'Você criou esta chamada. Para sair de vez, apague a chamada.');
    db.run('UPDATE call_members SET removed = 1 WHERE call_id = ? AND user_id = ?', call.id, userId);
    db.run('DELETE FROM invites WHERE call_id = ? AND to_id = ?', call.id, userId);
    hub.expel(call.id, [userId], 'removed');
    hub.pushInvites(userId);
    return { ok: true };
  });

  app.delete('/api/calls/:id', async (request) => {
    const call = ownedCall(db, param(request, 'id'), request.user.id);
    const members = memberIds(db, call.id);
    const invited = db.all<{ to_id: string }>('SELECT to_id FROM invites WHERE call_id = ?', call.id).map((r) => r.to_id);
    const files = db.all<{ stored_name: string; done: number }>('SELECT stored_name, done FROM files WHERE call_id = ?', call.id);
    db.run('DELETE FROM calls WHERE id = ?', call.id);
    hub.expel(call.id, members, 'deleted');
    hub.pushInvites(...invited);
    await Promise.all(files.map((f) => rm(path.join(f.done ? ctx.dirs.uploads : ctx.dirs.partial, f.stored_name), { force: true })));
    return { ok: true };
  });
};
