import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ALL_PERMS, COLOR_PATTERN, normalizeServerCode } from '../shared/constants.ts';
import type { Channel, NotifyLevel, PublicUser, Role, ServerInfo, ServerInvite, ServerMember } from '../shared/types.ts';
import { generateCode } from './calls.ts';
import { imageUrl, param, parse, toUser, type Ctx, type Routes, type UserRow } from './context.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { dropImage, saveImage } from './images.ts';
import { MINUTE } from './limiter.ts';
import { findByName, isBlocked, relation, requestFriend } from './people.ts';
import { need, permsOf, serverMemberIds, startReading } from './rooms.ts';

const MAX_CHANNELS = 60;
const MAX_ROLES = 20;

interface ServerRow {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string | null;
  banner: string | null;
  code: string;
  owner_id: string;
}

const channelsOf = (db: Db, serverId: string) =>
  db.all<Channel>('SELECT id, kind, name, topic, section FROM calls WHERE server_id = ? ORDER BY position, created_at', serverId);
const rolesOf = (db: Db, serverId: string) =>
  db.all<Role>('SELECT id, name, color, perms FROM roles WHERE server_id = ? ORDER BY created_at', serverId);

export function serversOf(ctx: Ctx, me: string): ServerInfo[] {
  return ctx.db.all<ServerRow & { notify: NotifyLevel }>(
    `SELECT s.id, s.name, s.description, s.color, s.icon, s.banner, s.code, s.owner_id, m.notify
     FROM server_members m JOIN servers s ON s.id = m.server_id WHERE m.user_id = ? AND m.banned = 0 ORDER BY m.joined_at`, me,
  ).map((s) => ({
    id: s.id, name: s.name, description: s.description, color: s.color, icon: imageUrl(s.icon), banner: imageUrl(s.banner), code: s.code,
    ownerId: s.owner_id, perms: permsOf(ctx.db, s.id, me), notify: s.notify,
    channels: channelsOf(ctx.db, s.id), roles: rolesOf(ctx.db, s.id), voice: ctx.hub.voiceOf(s.id),
  }));
}

export function membersOf(ctx: Ctx, serverId: string): ServerMember[] {
  const roles = new Map<string, string[]>();
  for (const r of ctx.db.all<{ user_id: string; role_id: string }>('SELECT user_id, role_id FROM member_roles WHERE server_id = ?', serverId)) {
    roles.set(r.user_id, [...(roles.get(r.user_id) ?? []), r.role_id]);
  }
  return ctx.db.all<UserRow & { joined_at: number }>(
    `SELECT u.id, u.name, u.avatar, u.color, u.status_text, m.joined_at FROM server_members m JOIN users u ON u.id = m.user_id
     WHERE m.server_id = ? AND m.banned = 0 ORDER BY u.name_key`, serverId,
  ).map((r) => ({ user: toUser(r), ...ctx.hub.presenceOf(r.id), roleIds: roles.get(r.id) ?? [], joinedAt: r.joined_at }));
}

export function serverInvitesOf(ctx: Ctx, me: string): ServerInvite[] {
  return ctx.db.all<UserRow & { invite: string; sid: string; sname: string; scolor: string; icon: string | null; members: number }>(
    `SELECT i.id AS invite, s.id AS sid, s.name AS sname, s.color AS scolor, s.icon, u.id, u.name, u.avatar, u.color, u.status_text,
            (SELECT COUNT(*) FROM server_members WHERE server_id = s.id AND banned = 0) AS members
     FROM server_invites i JOIN servers s ON s.id = i.server_id JOIN users u ON u.id = i.from_id
     WHERE i.to_id = ? ORDER BY i.created_at DESC LIMIT 20`, me,
  ).map((r) => ({ id: r.invite, from: toUser(r), server: { id: r.sid, name: r.sname, color: r.scolor, icon: imageUrl(r.icon), members: r.members } }));
}

const TEMPLATES = {
  amigos: [['text', 'geral', 'Conversas'], ['text', 'vídeos', 'Conversas'], ['voice', 'Sala', 'Voz'], ['voice', 'Cinema', 'Voz']],
  jogos: [['text', 'geral', 'Conversas'], ['text', 'clipes', 'Conversas'], ['text', 'marcar-partida', 'Conversas'], ['voice', 'Lobby', 'Voz'], ['voice', 'Time 1', 'Voz'], ['voice', 'Time 2', 'Voz']],
  estudo: [['text', 'geral', 'Conversas'], ['text', 'materiais', 'Estudo'], ['text', 'dúvidas', 'Estudo'], ['voice', 'Sala de estudo', 'Voz'], ['voice', 'Intervalo', 'Voz']],
  vazio: [['text', 'geral', 'Conversas'], ['voice', 'Sala', 'Voz']],
} as const;

const serverName = z.string().trim().min(2, 'O nome precisa de pelo menos 2 letras.').max(40, 'Use até 40 letras no nome.');
const color = z.string().regex(COLOR_PATTERN);
const section = z.string().trim().max(30, 'Use até 30 letras na seção.');
const channelName = (kind: 'text' | 'voice') => z.string().trim().min(1, 'Dê um nome ao canal.').max(40, 'Use até 40 letras no nome.')
  .transform((n) => (kind === 'text' ? n.toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-') : n)).refine((n) => n.length > 0, 'Dê um nome ao canal.');

export const serverRoutes: Routes = (app, ctx) => {
  const { db, hub, limiter } = ctx;

  const freshCode = () => {
    for (;;) {
      const code = generateCode().replace('GL', 'SV');
      if (!db.get('SELECT 1 FROM servers WHERE code = ?', code)) return code;
    }
  };
  const tell = (serverId: string) => {
    hub.pushServers(...serverMemberIds(db, serverId));
    hub.pushMembers(serverId);
  };
  const owned = (serverId: string, userId: string) => {
    const row = db.get<ServerRow>('SELECT * FROM servers WHERE id = ?', serverId);
    if (!row || !db.get('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? AND banned = 0', serverId, userId)) throw new HttpError(404, 'Esse servidor não existe mais.');
    if (row.owner_id !== userId) throw new HttpError(403, 'Só o dono do servidor pode fazer isso.');
    return row;
  };
  const isMember = (serverId: string, userId: string) => {
    if (!db.get('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? AND banned = 0', serverId, userId)) throw new HttpError(404, 'Essa pessoa não está no servidor.');
  };
  const join = (serverId: string, userId: string) => {
    const before = db.get<{ banned: number }>('SELECT banned FROM server_members WHERE server_id = ? AND user_id = ?', serverId, userId);
    if (before?.banned) throw new HttpError(403, 'Você foi banido deste servidor.');
    if (!before) {
      db.run('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)', serverId, userId, Date.now());
      for (const c of channelsOf(db, serverId)) startReading(db, c.id, userId);
    }
    db.run('DELETE FROM server_invites WHERE server_id = ? AND to_id = ?', serverId, userId);
    hub.enterServer(serverId, userId);
    tell(serverId);
    hub.pushServerInvites(userId);
    return { id: serverId };
  };
  const addChannel = (serverId: string, ownerId: string, kind: 'text' | 'voice', name: string, where: string) => {
    const { count, last } = db.get<{ count: number; last: number }>('SELECT COUNT(*) AS count, COALESCE(MAX(position), 0) AS last FROM calls WHERE server_id = ?', serverId)!;
    if (count >= MAX_CHANNELS) throw new HttpError(400, `Um servidor tem no máximo ${MAX_CHANNELS} canais.`);
    const id = randomUUID();
    db.run(
      'INSERT INTO calls (id, code, owner_id, created_at, kind, server_id, name, section, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, `ch:${id}`, ownerId, Date.now(), kind, serverId, name, where, last + 1,
    );
    return id;
  };

  app.post('/api/servers', (request) => {
    const me = request.user.id;
    limiter.hit(`create-server:${me}`, 10, 60 * MINUTE);
    const input = parse(z.object({ name: serverName, color, template: z.enum(['amigos', 'jogos', 'estudo', 'vazio']) }), request.body);
    const id = randomUUID();
    db.tx(() => {
      db.run('INSERT INTO servers (id, name, color, code, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, input.name, input.color, freshCode(), me, Date.now());
      db.run('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)', id, me, Date.now());
      for (const [kind, name, where] of TEMPLATES[input.template]) addChannel(id, me, kind, name, where);
    });
    hub.enterServer(id, me);
    hub.pushServers(me);
    return { id };
  });

  const byCode = (request: { user: PublicUser; ip: string }, raw: string) => {
    const keys = [`code:${request.user.id}`, `code:${request.ip}`] as const;
    limiter.check(keys[0], 20, 10 * MINUTE);
    limiter.check(keys[1], 60, 10 * MINUTE);
    const code = normalizeServerCode(raw);
    const row = code ? db.get<ServerRow>('SELECT * FROM servers WHERE code = ?', code) : undefined;
    if (row) return row;
    for (const key of keys) limiter.add(key, 10 * MINUTE);
    throw new HttpError(404, code ? 'Esse convite não vale mais. Peça um novo.' : 'Esse convite não está completo. Ele é assim: SV-7K4M-Q2.');
  };
  const codeBody = z.object({ code: z.string().max(300) });

  /** Mostra o servidor antes de a pessoa decidir entrar. */
  app.post('/api/servers/preview', (request) => {
    const row = byCode(request, parse(codeBody, request.body).code);
    const ids = serverMemberIds(db, row.id);
    return {
      id: row.id, name: row.name, description: row.description, color: row.color, icon: imageUrl(row.icon), banner: imageUrl(row.banner),
      members: ids.length, online: ids.filter((id) => hub.presenceOf(id).presence !== 'offline').length, joined: ids.includes(request.user.id),
    };
  });
  app.post('/api/servers/enter', (request) => join(byCode(request, parse(codeBody, request.body).code).id, request.user.id));

  app.patch('/api/servers/:id', (request) => {
    const id = param(request, 'id');
    need(db, id, request.user.id, 'server');
    const input = parse(z.object({ name: serverName, color, description: z.string().trim().max(300, 'Use até 300 letras na descrição.') }).partial(), request.body);
    for (const [key, value] of Object.entries(input)) db.run(`UPDATE servers SET ${key as 'name'} = ? WHERE id = ?`, value, id);
    hub.pushServers(...serverMemberIds(db, id));
    return { ok: true };
  });

  for (const field of ['icon', 'banner'] as const) {
    const replace = async (id: string, next: string | null) => {
      const old = db.get<Record<string, string | null>>(`SELECT ${field} FROM servers WHERE id = ?`, id)?.[field];
      db.run(`UPDATE servers SET ${field} = ? WHERE id = ?`, next, id);
      await dropImage(ctx, old);
      hub.pushServers(...serverMemberIds(db, id));
      return { ok: true };
    };
    app.put(`/api/servers/:id/${field}`, { bodyLimit: 1024 * 1024 }, async (request) => {
      need(db, param(request, 'id'), request.user.id, 'server');
      return replace(param(request, 'id'), await saveImage(ctx, request));
    });
    app.delete(`/api/servers/:id/${field}`, (request) => {
      need(db, param(request, 'id'), request.user.id, 'server');
      return replace(param(request, 'id'), null);
    });
  }

  app.post('/api/servers/:id/code', (request) => {
    const id = param(request, 'id');
    need(db, id, request.user.id, 'server');
    db.run('UPDATE servers SET code = ? WHERE id = ?', freshCode(), id);
    hub.pushServers(...serverMemberIds(db, id));
    return { ok: true };
  });

  app.put('/api/servers/:id/notify', (request) => {
    const { level } = parse(z.object({ level: z.enum(['all', 'mentions', 'none']) }), request.body);
    db.run('UPDATE server_members SET notify = ? WHERE server_id = ? AND user_id = ?', level, param(request, 'id'), request.user.id);
    hub.pushServers(request.user.id);
    return { ok: true };
  });

  const eject = (serverId: string, userId: string, ban: boolean) => {
    db.run('DELETE FROM member_roles WHERE server_id = ? AND user_id = ?', serverId, userId);
    if (ban) db.run('UPDATE server_members SET banned = 1 WHERE server_id = ? AND user_id = ?', serverId, userId);
    else db.run('DELETE FROM server_members WHERE server_id = ? AND user_id = ?', serverId, userId);
    hub.leaveServer(serverId, userId, channelsOf(db, serverId).map((c) => c.id));
    tell(serverId);
  };

  app.post('/api/servers/:id/leave', (request) => {
    const id = param(request, 'id');
    isMember(id, request.user.id);
    if (db.get('SELECT 1 FROM servers WHERE id = ? AND owner_id = ?', id, request.user.id)) {
      throw new HttpError(400, 'Você é o dono. Passe o servidor para alguém ou apague.');
    }
    eject(id, request.user.id, false);
    return { ok: true };
  });

  app.delete('/api/servers/:id/members/:userId', (request) => {
    const id = param(request, 'id');
    const userId = param(request, 'userId');
    need(db, id, request.user.id, 'members');
    isMember(id, userId);
    if (userId === request.user.id) throw new HttpError(400, 'Para sair, use "Sair do servidor".');
    const mine = permsOf(db, id, request.user.id);
    const theirs = permsOf(db, id, userId);
    if (theirs === ALL_PERMS || (mine !== ALL_PERMS && theirs & 4)) throw new HttpError(403, 'Você não pode tirar essa pessoa.');
    eject(id, userId, (request.query as { banir?: string }).banir !== undefined);
    return { ok: true };
  });

  app.get('/api/servers/:id/bans', (request) => {
    need(db, param(request, 'id'), request.user.id, 'members');
    return {
      users: db.all<UserRow>(
        `SELECT u.id, u.name, u.avatar, u.color, u.status_text FROM server_members m JOIN users u ON u.id = m.user_id WHERE m.server_id = ? AND m.banned = 1 ORDER BY u.name_key`, param(request, 'id'),
      ).map(toUser),
    };
  });
  app.delete('/api/servers/:id/bans/:userId', (request) => {
    need(db, param(request, 'id'), request.user.id, 'members');
    db.run('DELETE FROM server_members WHERE server_id = ? AND user_id = ? AND banned = 1', param(request, 'id'), param(request, 'userId'));
    return { ok: true };
  });

  app.post('/api/servers/:id/transfer', (request) => {
    const id = param(request, 'id');
    owned(id, request.user.id);
    const { userId } = parse(z.object({ userId: z.string().max(64) }), request.body);
    isMember(id, userId);
    db.tx(() => {
      db.run('UPDATE servers SET owner_id = ? WHERE id = ?', userId, id);
      db.run('UPDATE calls SET owner_id = ? WHERE server_id = ?', userId, id);
    });
    tell(id);
    return { ok: true };
  });

  const dropFiles = async (rows: { stored_name: string; done: number }[]) => {
    await Promise.all(rows.map((f) => rm(path.join(f.done ? ctx.dirs.uploads : ctx.dirs.partial, f.stored_name), { force: true })));
  };

  app.delete('/api/servers/:id', async (request) => {
    const row = owned(param(request, 'id'), request.user.id);
    const members = serverMemberIds(db, row.id);
    const rooms = channelsOf(db, row.id).map((c) => c.id);
    const invited = db.all<{ to_id: string }>('SELECT to_id FROM server_invites WHERE server_id = ?', row.id).map((r) => r.to_id);
    const files = db.all<{ stored_name: string; done: number }>('SELECT stored_name, done FROM files WHERE call_id IN (SELECT id FROM calls WHERE server_id = ?)', row.id);
    db.run('DELETE FROM servers WHERE id = ?', row.id);
    for (const userId of members) hub.leaveServer(row.id, userId, rooms);
    hub.pushServerInvites(...invited);
    await Promise.all([dropFiles(files), dropImage(ctx, row.icon), dropImage(ctx, row.banner)]);
    return { ok: true };
  });

  // ── Canais ───────────────────────────────────────────────────────────────

  app.post('/api/servers/:id/channels', (request) => {
    const id = param(request, 'id');
    need(db, id, request.user.id, 'channels');
    const { kind } = parse(z.object({ kind: z.enum(['text', 'voice']) }), request.body);
    const input = parse(z.object({ name: channelName(kind), section }), request.body);
    const owner = db.get<{ owner_id: string }>('SELECT owner_id FROM servers WHERE id = ?', id)!.owner_id;
    const channel = addChannel(id, owner, kind, input.name, input.section);
    hub.pushServers(...serverMemberIds(db, id));
    return { id: channel };
  });

  const channel = (id: string, userId: string) => {
    const row = db.get<{ id: string; server_id: string; kind: 'text' | 'voice' }>('SELECT id, server_id, kind FROM calls WHERE id = ? AND server_id IS NOT NULL', id);
    if (!row) throw new HttpError(404, 'Esse canal não existe mais.');
    need(db, row.server_id, userId, 'channels');
    return row;
  };

  app.patch('/api/channels/:id', (request) => {
    const row = channel(param(request, 'id'), request.user.id);
    const input = parse(z.object({ name: channelName(row.kind), section, topic: z.string().trim().max(200, 'Use até 200 letras no assunto.') }).partial(), request.body);
    for (const [key, value] of Object.entries(input)) db.run(`UPDATE calls SET ${key as 'name'} = ? WHERE id = ?`, value, row.id);
    hub.pushServers(...serverMemberIds(db, row.server_id));
    return { ok: true };
  });

  app.delete('/api/channels/:id', async (request) => {
    const row = channel(param(request, 'id'), request.user.id);
    const files = db.all<{ stored_name: string; done: number }>('SELECT stored_name, done FROM files WHERE call_id = ?', row.id);
    const members = serverMemberIds(db, row.server_id);
    db.run('DELETE FROM calls WHERE id = ?', row.id);
    hub.expel(row.id, members, 'deleted');
    hub.pushServers(...members);
    await dropFiles(files);
    return { ok: true };
  });

  app.put('/api/servers/:id/channels/order', (request) => {
    const id = param(request, 'id');
    need(db, id, request.user.id, 'channels');
    const { ids } = parse(z.object({ ids: z.array(z.string().max(64)).max(MAX_CHANNELS) }), request.body);
    db.tx(() => ids.forEach((channelId, i) => db.run('UPDATE calls SET position = ? WHERE id = ? AND server_id = ?', i + 1, channelId, id)));
    hub.pushServers(...serverMemberIds(db, id));
    return { ok: true };
  });

  // ── Cargos: só o dono cria, edita e entrega. Assim ninguém se dá poder sozinho. ──

  const roleSchema = z.object({ name: z.string().trim().min(1, 'Dê um nome ao cargo.').max(30, 'Use até 30 letras no cargo.'), color, perms: z.number().int().min(0).max(ALL_PERMS) });

  app.post('/api/servers/:id/roles', (request) => {
    const { id } = owned(param(request, 'id'), request.user.id);
    if (rolesOf(db, id).length >= MAX_ROLES) throw new HttpError(400, `Um servidor tem no máximo ${MAX_ROLES} cargos.`);
    const input = parse(roleSchema, request.body);
    const role = randomUUID();
    db.run('INSERT INTO roles (id, server_id, name, color, perms, created_at) VALUES (?, ?, ?, ?, ?, ?)', role, id, input.name, input.color, input.perms, Date.now());
    tell(id);
    return { id: role };
  });
  const role = (id: string, userId: string) => {
    const row = db.get<{ id: string; server_id: string }>('SELECT id, server_id FROM roles WHERE id = ?', id);
    if (!row) throw new HttpError(404, 'Esse cargo não existe mais.');
    owned(row.server_id, userId);
    return row;
  };
  app.patch('/api/roles/:id', (request) => {
    const row = role(param(request, 'id'), request.user.id);
    for (const [key, value] of Object.entries(parse(roleSchema.partial(), request.body))) db.run(`UPDATE roles SET ${key as 'name'} = ? WHERE id = ?`, value, row.id);
    tell(row.server_id);
    return { ok: true };
  });
  app.delete('/api/roles/:id', (request) => {
    const row = role(param(request, 'id'), request.user.id);
    db.run('DELETE FROM roles WHERE id = ?', row.id);
    tell(row.server_id);
    return { ok: true };
  });
  app.put('/api/servers/:id/members/:userId/roles', (request) => {
    const { id } = owned(param(request, 'id'), request.user.id);
    const userId = param(request, 'userId');
    isMember(id, userId);
    const { roleIds } = parse(z.object({ roleIds: z.array(z.string().max(64)).max(MAX_ROLES) }), request.body);
    const valid = new Set(rolesOf(db, id).map((r) => r.id));
    db.tx(() => {
      db.run('DELETE FROM member_roles WHERE server_id = ? AND user_id = ?', id, userId);
      for (const roleId of new Set(roleIds)) if (valid.has(roleId)) db.run('INSERT INTO member_roles (role_id, server_id, user_id) VALUES (?, ?, ?)', roleId, id, userId);
    });
    tell(id);
    return { ok: true };
  });

  // ── Convites ─────────────────────────────────────────────────────────────

  app.post('/api/servers/:id/invites', (request) => {
    const me = request.user;
    const id = param(request, 'id');
    need(db, id, me.id, 'invite');
    limiter.hit(`invite:${me.id}`, 60, 10 * MINUTE);
    const input = parse(z.union([z.object({ name: z.string().min(1).max(80) }), z.object({ userId: z.string().max(64) })]), request.body);
    let user: { id: string; name: string };
    if ('name' in input) user = findByName(ctx, me, input.name);
    else {
      if (relation(db, me.id, input.userId) !== 'friends') throw new HttpError(403, 'Vocês ainda não são amigos. Convide pelo nome.');
      user = db.get<{ id: string; name: string }>('SELECT id, name FROM users WHERE id = ?', input.userId)!;
    }
    if (isBlocked(db, user.id, me.id)) throw new HttpError(404, 'Não achei ninguém com esse nome.');
    const status = db.get<{ banned: number }>('SELECT banned FROM server_members WHERE server_id = ? AND user_id = ?', id, user.id);
    if (status) throw new HttpError(409, status.banned ? `${user.name} foi banido deste servidor.` : `${user.name} já está no servidor.`);
    db.run(
      `INSERT INTO server_invites (id, server_id, from_id, to_id, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (server_id, to_id) DO UPDATE SET id = excluded.id, from_id = excluded.from_id, created_at = excluded.created_at`,
      randomUUID(), id, me.id, user.id, Date.now(),
    );
    hub.pushServerInvites(user.id);
    const friendRequested = 'name' in input && relation(db, me.id, user.id) === 'none';
    if (friendRequested) {
      try {
        requestFriend(ctx, me.id, user.id);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error; // Não aceita pedidos: o convite vai assim mesmo.
      }
    }
    return { friendRequested, user };
  });

  const take = (id: string, userId: string) => {
    const row = db.get<{ server_id: string }>('SELECT server_id FROM server_invites WHERE id = ? AND to_id = ?', id, userId);
    if (!row) throw new HttpError(404, 'Esse convite não vale mais.');
    db.run('DELETE FROM server_invites WHERE id = ?', id);
    return row.server_id;
  };
  app.post('/api/server-invites/:id/accept', (request) => join(take(param(request, 'id'), request.user.id), request.user.id));
  app.post('/api/server-invites/:id/decline', (request) => {
    take(param(request, 'id'), request.user.id);
    hub.pushServerInvites(request.user.id);
    return { ok: true };
  });
};
