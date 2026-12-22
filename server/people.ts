import { z } from 'zod';
import { nameKey } from '../shared/constants.ts';
import type { FriendsState, PublicUser } from '../shared/types.ts';
import { param, parse, toUser, type Ctx, type Routes } from './context.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { MINUTE } from './limiter.ts';

const NOT_FOUND = 'Não achei ninguém com esse nome.';
const pair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);

export type Relation = 'none' | 'friends' | 'incoming' | 'outgoing';

export function relation(db: Db, me: string, other: string): Relation {
  const row = db.get<{ requested_by: string; accepted: number }>(
    'SELECT requested_by, accepted FROM friendships WHERE user_a = ? AND user_b = ?', ...pair(me, other),
  );
  if (!row) return 'none';
  if (row.accepted) return 'friends';
  return row.requested_by === me ? 'outgoing' : 'incoming';
}

export const isBlocked = (db: Db, blocker: string, blocked: string) =>
  db.get('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?', blocker, blocked) !== undefined;

export function friendIds(db: Db, me: string): string[] {
  return db.all<{ id: string }>(
    `SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END AS id
     FROM friendships WHERE accepted = 1 AND (user_a = ?1 OR user_b = ?1)`, me,
  ).map((r) => r.id);
}

export function friendsState(ctx: Ctx, me: string): FriendsState {
  const rows = ctx.db.all<{ id: string; name: string; avatar: string | null; requested_by: string; accepted: number }>(
    `SELECT u.id, u.name, u.avatar, f.requested_by, f.accepted
     FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a = ?1 THEN f.user_b ELSE f.user_a END
     WHERE f.user_a = ?1 OR f.user_b = ?1 ORDER BY u.name_key`, me,
  );
  const pick = (test: (r: (typeof rows)[number]) => boolean) => rows.filter(test).map(toUser);
  return {
    friends: pick((r) => r.accepted === 1).map((u) => ({ ...u, presence: ctx.hub.presenceOf(u.id) })),
    incoming: pick((r) => !r.accepted && r.requested_by !== me),
    outgoing: pick((r) => !r.accepted && r.requested_by === me),
    blocked: ctx.db.all<{ id: string; name: string; avatar: string | null }>(
      `SELECT u.id, u.name, u.avatar FROM blocks b JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ? ORDER BY u.name_key`, me,
    ).map(toUser),
  };
}

/** Acha pelo nome exato. Quem me bloqueou aparece como inexistente. */
export function findByName(ctx: Ctx, me: PublicUser, rawName: string): PublicUser {
  ctx.limiter.hit(`find:${me.id}`, 30, 10 * MINUTE);
  const row = ctx.db.get<{ id: string; name: string; avatar: string | null }>(
    'SELECT id, name, avatar FROM users WHERE name_key = ?', nameKey(rawName),
  );
  if (!row || isBlocked(ctx.db, row.id, me.id)) throw new HttpError(404, NOT_FOUND);
  if (row.id === me.id) throw new HttpError(400, 'Esse é o seu próprio nome.');
  return toUser(row);
}

/** Pede amizade. Se a outra pessoa já tinha pedido, vira amizade na hora. */
export function requestFriend(ctx: Ctx, me: string, other: string): Relation {
  const { db, hub } = ctx;
  if (isBlocked(db, other, me)) throw new HttpError(404, NOT_FOUND);
  db.run('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', me, other);
  const current = relation(db, me, other);
  if (current === 'none') {
    db.run(
      'INSERT INTO friendships (user_a, user_b, requested_by, created_at) VALUES (?, ?, ?, ?)',
      ...pair(me, other), me, Date.now(),
    );
  } else if (current === 'incoming') {
    db.run('UPDATE friendships SET accepted = 1 WHERE user_a = ? AND user_b = ?', ...pair(me, other));
  }
  hub.pushFriends(me, other);
  return relation(db, me, other);
}

const addSchema = z.union([z.object({ name: z.string().min(1).max(80) }), z.object({ userId: z.string().max(64) })]);

export const peopleRoutes: Routes = (app, ctx) => {
  const { db, hub } = ctx;

  app.post('/api/friends', (request) => {
    const input = parse(addSchema, request.body);
    const me = request.user;
    if ('name' in input) {
      const user = findByName(ctx, me, input.name);
      return { user, relation: requestFriend(ctx, me.id, user.id) };
    }
    // Pelo id só dá para pedir a quem está na mesma chamada agora, ou responder a um pedido.
    const known = relation(db, me.id, input.userId) !== 'none' || hub.inSameCall(me.id, input.userId);
    if (!known || input.userId === me.id) throw new HttpError(404, NOT_FOUND);
    ctx.limiter.hit(`find:${me.id}`, 30, 10 * MINUTE);
    return { relation: requestFriend(ctx, me.id, input.userId) };
  });

  // Remove a amizade, recusa um pedido recebido ou cancela um enviado.
  app.delete('/api/friends/:id', (request) => {
    const other = param(request, 'id');
    db.run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', ...pair(request.user.id, other));
    hub.pushFriends(request.user.id, other);
    return { ok: true };
  });

  app.put('/api/blocks/:id', (request) => {
    const me = request.user.id;
    const other = param(request, 'id');
    const known = relation(db, me, other) !== 'none' || hub.inSameCall(me, other)
      || db.get('SELECT 1 FROM invites WHERE from_id = ? AND to_id = ?', other, me) !== undefined;
    if (!known || me === other) throw new HttpError(404, NOT_FOUND);
    db.tx(() => {
      db.run('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', me, other);
      db.run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', ...pair(me, other));
      db.run('DELETE FROM invites WHERE (from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1)', me, other);
    });
    hub.pushFriends(me, other);
    hub.pushInvites(me, other);
    return { ok: true };
  });

  app.delete('/api/blocks/:id', (request) => {
    db.run('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', request.user.id, param(request, 'id'));
    hub.pushFriends(request.user.id);
    return { ok: true };
  });
};
