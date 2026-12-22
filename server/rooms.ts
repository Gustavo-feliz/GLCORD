import { ALL_PERMS, DEFAULT_PERMS, nameKey, PERMS } from '../shared/constants.ts';
import type { RoomKind, Unread } from '../shared/types.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

/** Sala = chamada por código, conversa direta, canal de texto ou canal de voz. */
export interface RoomRow {
  id: string;
  code: string;
  owner_id: string;
  kind: RoomKind;
  server_id: string | null;
  name: string;
  topic: string;
  nickname: string | null;
}

/** A sala, só se a pessoa faz parte dela. É a porta de entrada de toda rota e todo evento. */
export function memberCall(db: Db, callId: string, userId: string): RoomRow {
  const row = db.get<RoomRow>(
    `SELECT c.id, c.code, c.owner_id, c.kind, c.server_id, c.name, c.topic, m.nickname
     FROM calls c
     LEFT JOIN call_members m ON m.call_id = c.id AND m.user_id = ?2
     LEFT JOIN server_members s ON s.server_id = c.server_id AND s.user_id = ?2
     WHERE c.id = ?1 AND CASE WHEN c.server_id IS NULL THEN m.removed = 0 ELSE s.banned = 0 END`, callId, userId,
  );
  if (!row) throw new HttpError(404, 'Essa sala não existe mais ou você não faz parte dela.');
  return row;
}

export const memberIds = (db: Db, callId: string): string[] =>
  db.all<{ user_id: string }>(
    `SELECT user_id FROM call_members WHERE call_id = ?1 AND removed = 0
     UNION SELECT s.user_id FROM server_members s JOIN calls c ON c.server_id = s.server_id WHERE c.id = ?1 AND s.banned = 0`, callId,
  ).map((r) => r.user_id);

export const serverMemberIds = (db: Db, serverId: string): string[] =>
  db.all<{ user_id: string }>('SELECT user_id FROM server_members WHERE server_id = ? AND banned = 0', serverId).map((r) => r.user_id);

export function permsOf(db: Db, serverId: string, userId: string): number {
  const server = db.get<{ owner_id: string }>('SELECT owner_id FROM servers WHERE id = ?', serverId);
  if (server?.owner_id === userId) return ALL_PERMS;
  return db.all<{ perms: number }>(
    'SELECT r.perms FROM member_roles m JOIN roles r ON r.id = m.role_id WHERE m.server_id = ? AND m.user_id = ?', serverId, userId,
  ).reduce<number>((sum, r) => sum | r.perms, DEFAULT_PERMS);
}

export function need(db: Db, serverId: string, userId: string, perm: keyof typeof PERMS) {
  if (!db.get('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? AND banned = 0', serverId, userId)) {
    throw new HttpError(404, 'Esse servidor não existe mais ou você não faz parte dele.');
  }
  if (!(permsOf(db, serverId, userId) & PERMS[perm])) throw new HttpError(403, 'Você não tem permissão para isso neste servidor.');
}

export const roomPath = (room: Pick<RoomRow, 'id' | 'kind' | 'code' | 'server_id'>) =>
  room.kind === 'call' ? `/c/${room.code}` : room.kind === 'dm' ? `/dm/${room.id}` : `/s/${room.server_id}/${room.id}`;

const lastMessage = (db: Db, callId: string) =>
  db.get<{ id: number | null }>('SELECT MAX(id) AS id FROM messages WHERE call_id = ?', callId)?.id ?? 0;

/** Marca como lido até `id`. Nunca volta atrás. */
export function markRead(db: Db, callId: string, userId: string, id: number) {
  db.run(
    `INSERT INTO reads (call_id, user_id, last_id) VALUES (?, ?, ?)
     ON CONFLICT (call_id, user_id) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`,
    callId, userId, Math.min(id, lastMessage(db, callId)),
  );
}

/** Quem acaba de chegar não vê o histórico inteiro como novidade. */
export function startReading(db: Db, callId: string, userId: string) {
  db.run('INSERT OR IGNORE INTO reads (call_id, user_id, last_id) VALUES (?, ?, ?)', callId, userId, lastMessage(db, callId));
}

export function unreadOf(db: Db, userId: string, callId?: string): Record<string, Unread> {
  const rows = db.all<{ call_id: string; count: number; mentions: number }>(
    `WITH mine AS (
       SELECT call_id FROM call_members WHERE user_id = ?1 AND removed = 0
       UNION SELECT c.id FROM calls c JOIN server_members s ON s.server_id = c.server_id WHERE s.user_id = ?1 AND s.banned = 0
     )
     SELECT m.call_id, COUNT(*) AS count, COUNT(x.user_id) AS mentions
     FROM messages m JOIN mine ON mine.call_id = m.call_id
     LEFT JOIN reads r ON r.call_id = m.call_id AND r.user_id = ?1
     LEFT JOIN mentions x ON x.message_id = m.id AND x.user_id = ?1
     WHERE m.id > COALESCE(r.last_id, 0) AND m.user_id <> ?1 AND m.deleted = 0 AND (?2 IS NULL OR m.call_id = ?2)
     GROUP BY m.call_id`, userId, callId ?? null,
  );
  return Object.fromEntries(rows.map((r) => [r.call_id, { count: r.count, mentions: r.mentions }]));
}

/** Quem foi citado com @Nome ou @todos. Compara sem acento e sem maiúsculas. */
export function mentionedIn(text: string, people: { id: string; name: string }[]): string[] {
  if (!text.includes('@')) return [];
  const flat = nameKey(text);
  const cited = (name: string) => {
    const at = `@${nameKey(name)}`;
    for (let i = flat.indexOf(at); i >= 0; i = flat.indexOf(at, i + 1)) {
      if (!/[\p{L}\p{N}_]/u.test(flat[i + at.length] ?? '')) return true;
    }
    return false;
  };
  if (cited('todos')) return people.map((p) => p.id);
  return people.filter((p) => cited(p.name)).map((p) => p.id);
}
