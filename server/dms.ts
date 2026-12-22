import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DirectRoom } from '../shared/types.ts';
import { addMember, details } from './calls.ts';
import { param, parse, toUser, type Ctx, type Routes, type UserRow } from './context.ts';
import { HttpError } from './errors.ts';
import { isBlocked, relation, shareServer } from './people.ts';
import { memberCall } from './rooms.ts';

/** Pode conversar: amigos sempre; quem só divide um servidor, se a outra pessoa permitir. */
function allowed(ctx: Ctx, from: string, to: string) {
  const { db } = ctx;
  if (isBlocked(db, to, from)) return 'Você não pode mandar mensagem para essa pessoa.';
  if (isBlocked(db, from, to)) return 'Você bloqueou essa pessoa. Desbloqueie para conversar.';
  if (relation(db, from, to) === 'friends') return null;
  const privacy = db.get<{ privacy_dm: string }>('SELECT privacy_dm FROM users WHERE id = ?', to)?.privacy_dm;
  return privacy === 'servers' && shareServer(db, from, to) ? null : 'Essa pessoa só recebe mensagens de amigos.';
}

export function canTalk(ctx: Ctx, callId: string, from: string) {
  const other = ctx.db.get<{ user_id: string }>('SELECT user_id FROM call_members WHERE call_id = ? AND user_id <> ?', callId, from);
  const problem = other ? allowed(ctx, from, other.user_id) : 'Essa pessoa não está mais no GLCORD.';
  if (problem) throw new HttpError(403, problem);
}

export function directRooms(ctx: Ctx, me: string): DirectRoom[] {
  return ctx.db.all<UserRow & { room: string; last_used_at: number }>(
    `SELECT c.id AS room, m.last_used_at, u.id, u.name, u.avatar, u.color, u.status_text
     FROM call_members m JOIN calls c ON c.id = m.call_id AND c.kind = 'dm'
     JOIN call_members o ON o.call_id = c.id AND o.user_id <> m.user_id JOIN users u ON u.id = o.user_id
     WHERE m.user_id = ? AND m.hidden = 0 ORDER BY m.last_used_at DESC LIMIT 100`, me,
  ).map((r) => ({ id: r.room, lastAt: r.last_used_at, user: { ...toUser(r), ...ctx.hub.presenceOf(r.id) } }));
}

export const dmRoutes: Routes = (app, ctx) => {
  const { db, hub } = ctx;

  app.post('/api/dms', (request) => {
    const me = request.user.id;
    const { userId } = parse(z.object({ userId: z.string().max(64) }), request.body);
    if (userId === me) throw new HttpError(400, 'Não dá para conversar com você mesmo.');
    const code = `dm:${[me, userId].sort().join(':')}`;
    let id = db.get<{ id: string }>('SELECT id FROM calls WHERE code = ?', code)?.id;
    if (!id) {
      if (!db.get('SELECT 1 FROM users WHERE id = ?', userId)) throw new HttpError(404, 'Essa pessoa não existe mais.');
      const problem = allowed(ctx, me, userId);
      if (problem) throw new HttpError(403, problem);
      const room = randomUUID();
      db.tx(() => {
        db.run("INSERT INTO calls (id, code, owner_id, created_at, kind) VALUES (?, ?, ?, ?, 'dm')", room, code, me, Date.now());
        addMember(db, room, me);
        addMember(db, room, userId);
        // Só aparece para a outra pessoa quando chegar a primeira mensagem ou ligação.
        db.run('UPDATE call_members SET hidden = 1 WHERE call_id = ? AND user_id = ?', room, userId);
      });
      id = room;
    } else db.run('UPDATE call_members SET hidden = 0 WHERE call_id = ? AND user_id = ?', id, me);
    hub.pushDms(me);
    return details(db, memberCall(db, id, me), me);
  });

  /** Tira a conversa da lista. O histórico fica. */
  app.delete('/api/dms/:id', (request) => {
    const room = memberCall(db, param(request, 'id'), request.user.id);
    db.run('UPDATE call_members SET hidden = 1 WHERE call_id = ? AND user_id = ?', room.id, request.user.id);
    hub.pushDms(request.user.id);
    return { ok: true };
  });
};
