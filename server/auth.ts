import { hash, verify } from '@node-rs/argon2';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { cleanName, COLOR_PATTERN, COLORS, isValidName, NAME_RULE, nameKey } from '../shared/constants.ts';
import type { Me, PublicUser, SessionInfo, SiteConfig, Status } from '../shared/types.ts';
import { findUser, imageUrl, param, parse, toUser, type Routes, type UserRow } from './context.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { dropImage, saveImage } from './images.ts';
import { MINUTE } from './limiter.ts';

export const COOKIE = 'glcord';
const SESSION_MS = 90 * 24 * 60 * MINUTE;
const DAY = 24 * 60 * MINUTE;

// O padrão da biblioteca já é Argon2id (m=19 MiB, t=2, p=1), o mínimo recomendado pela OWASP.
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
export const hashPassword = (password: string) => hash(password, ARGON);
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const sameText = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

const passwordSchema = z.string().min(8, 'A senha precisa de pelo menos 8 caracteres.').max(200, 'Senha longa demais.');
const signupSchema = z.object({
  name: z.string().max(80).transform(cleanName).refine(isValidName, NAME_RULE),
  password: passwordSchema,
  signupCode: z.string().max(200).default(''),
});
const loginSchema = z.object({ name: z.string().max(80), password: z.string().max(200) });

export interface Session {
  user: PublicUser;
  tokenHash: string;
}

export function readSession(db: Db, token: string | undefined): Session | null {
  if (!token) return null;
  const tokenHash = sha256(token);
  const row = db.get<{ user_id: string }>(
    'SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?',
    tokenHash,
    Date.now(),
  );
  const user = row && findUser(db, row.user_id);
  return user ? { user, tokenHash } : null;
}

function setCookie(request: FastifyRequest, reply: FastifyReply, token: string) {
  // Secure sempre, menos em http://localhost: o Safari recusa cookie Secure ali.
  const local = request.protocol === 'http' && ['localhost', '127.0.0.1', '::1'].includes(request.hostname);
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: !local, maxAge: SESSION_MS / 1000 });
}

function deviceLabel(agent: string): string {
  const find = (list: [RegExp, string][]) => list.find(([test]) => test.test(agent))?.[1];
  const browser = find([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) ?? 'Navegador';
  const system = find([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS/, 'Mac'], [/Linux/, 'Linux']]);
  return system ? `${browser} no ${system}` : browser;
}

function openSession(db: Db, request: FastifyRequest, reply: FastifyReply, userId: string) {
  const token = randomBytes(32).toString('base64url');
  db.run(
    'INSERT INTO sessions (token_hash, user_id, expires_at, id, label, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
    sha256(token), userId, Date.now() + SESSION_MS, randomUUID(), deviceLabel(request.headers['user-agent'] ?? ''), Date.now(),
  );
  setCookie(request, reply, token);
}

/** Rotas que funcionam sem estar logado. */
export const publicAuthRoutes: Routes = (app, { db, config, limiter }) => {
  app.get('/api/config', (): SiteConfig => ({
    signupCodeRequired: config.signupCode !== '',
    maxUploadMb: Math.floor(config.maxUploadBytes / 1024 / 1024),
    musicSearch: config.youtubeKey !== '',
  }));

  app.post('/api/auth/signup', async (request, reply) => {
    limiter.hit(`signup:${request.ip}`, 20, 60 * MINUTE);
    const input = parse(signupSchema, request.body);
    if (config.signupCode && !sameText(input.signupCode.trim(), config.signupCode)) {
      throw new HttpError(403, 'Código de convite errado. Peça para quem te mandou o link.');
    }
    const id = randomUUID();
    const passwordHash = await hashPassword(input.password);
    const created = db.run(
      'INSERT INTO users (id, name, name_key, password_hash, created_at, color) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (name_key) DO NOTHING',
      id, input.name, nameKey(input.name), passwordHash, Date.now(), COLORS[randomInt(COLORS.length)]!,
    );
    if (!created) throw new HttpError(409, 'Esse nome já tem dono. Escolha outro.');
    openSession(db, request, reply, id);
    return { user: fullMe(db, id) };
  });

  app.post('/api/auth/login', async (request, reply) => {
    const input = parse(loginSchema, request.body);
    const key = nameKey(input.name);
    const pair = `login:${request.ip}:${key}`;
    limiter.check(pair, 10, 10 * MINUTE);
    limiter.check(`login:${request.ip}`, 60, 10 * MINUTE);
    limiter.check(`login-name:${key}`, 50, 60 * MINUTE);
    // Conta antes de conferir a senha, para tentativas em paralelo não escaparem do limite.
    limiter.add(pair, 10 * MINUTE);
    limiter.add(`login:${request.ip}`, 10 * MINUTE);
    const row = db.get<UserRow & { password_hash: string }>(
      'SELECT id, name, avatar, color, status_text, password_hash FROM users WHERE name_key = ?', key,
    );
    const valid = await verify(row?.password_hash ?? (await dummyHash), input.password);
    if (!row || !valid) {
      limiter.add(`login-name:${key}`, 60 * MINUTE);
      throw new HttpError(401, 'Nome ou senha não conferem.');
    }
    limiter.clear(pair);
    openSession(db, request, reply, row.id);
    return { user: fullMe(db, row.id) };
  });
};

export function fullMe(db: Db, id: string): Me {
  const r = db.get<UserRow & { status: Status; bio: string; banner: string | null; privacy_requests: Me['privacyRequests']; privacy_dm: Me['privacyDm'] }>(
    'SELECT id, name, avatar, color, status_text, status, bio, banner, privacy_requests, privacy_dm FROM users WHERE id = ?', id,
  )!;
  return { ...toUser(r), status: r.status, bio: r.bio, banner: imageUrl(r.banner), privacyRequests: r.privacy_requests, privacyDm: r.privacy_dm };
}

export function readSettings(db: Db, id: string): Record<string, unknown> {
  return JSON.parse(db.get<{ settings: string }>('SELECT settings FROM users WHERE id = ?', id)?.settings ?? '{}') as Record<string, unknown>;
}

const profileSchema = z.object({
  name: signupSchema.shape.name,
  bio: z.string().trim().max(300, 'Use até 300 letras na bio.'),
  statusText: z.string().trim().max(80, 'Use até 80 letras no recado.'),
  status: z.enum(['online', 'away', 'dnd', 'invisible']),
  color: z.string().regex(COLOR_PATTERN),
  privacyRequests: z.enum(['all', 'none']),
  privacyDm: z.enum(['friends', 'servers']),
}).partial();
const columns = { name: 'name', bio: 'bio', statusText: 'status_text', status: 'status', color: 'color', privacyRequests: 'privacy_requests', privacyDm: 'privacy_dm' } as const;

export const accountRoutes: Routes = (app, ctx) => {
  const { db, hub, dirs, limiter } = ctx;

  app.get('/api/me', (request, reply) => {
    const token = request.cookies[COOKIE]!;
    const extended = db.run(
      'UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at < ?',
      Date.now() + SESSION_MS, request.sessionHash, Date.now() + SESSION_MS - DAY,
    );
    db.run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', Date.now(), request.sessionHash);
    if (extended) setCookie(request, reply, token);
    return reply.send({ user: fullMe(db, request.user.id) });
  });

  app.patch('/api/me', (request) => {
    const me = request.user.id;
    limiter.hit(`profile:${me}`, 60, 10 * MINUTE);
    const input = parse(profileSchema, request.body);
    if (input.name !== undefined) {
      const taken = db.get<{ id: string }>('SELECT id FROM users WHERE name_key = ?', nameKey(input.name));
      if (taken && taken.id !== me) throw new HttpError(409, 'Esse nome já tem dono. Escolha outro.');
      db.run('UPDATE users SET name_key = ? WHERE id = ?', nameKey(input.name), me);
    }
    for (const [key, value] of Object.entries(input)) db.run(`UPDATE users SET ${columns[key as keyof typeof columns]} = ? WHERE id = ?`, value, me);
    hub.userChanged(me);
    return { user: fullMe(db, me) };
  });

  app.put('/api/me/settings', (request) => {
    const text = JSON.stringify(parse(z.record(z.string().max(60), z.unknown()), request.body));
    if (text.length > 16_000) throw new HttpError(413, 'Configurações grandes demais.');
    db.run('UPDATE users SET settings = ? WHERE id = ?', text, request.user.id);
    return { ok: true };
  });

  const checkPassword = async (userId: string, password: unknown) => {
    limiter.hit(`password:${userId}`, 10, 10 * MINUTE);
    const row = db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', userId)!;
    if (typeof password !== 'string' || !(await verify(row.password_hash, password))) throw new HttpError(403, 'A senha atual não confere.');
  };

  app.post('/api/me/password', async (request) => {
    const input = parse(z.object({ current: z.string().max(200), next: passwordSchema }), request.body);
    await checkPassword(request.user.id, input.current);
    db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(input.next), request.user.id);
    endSessions('user_id = ? AND token_hash <> ?', request.user.id, request.sessionHash);
    return { ok: true };
  });

  const endSessions = (where: string, ...args: string[]) => {
    const gone = db.all<{ token_hash: string }>(`SELECT token_hash FROM sessions WHERE ${where}`, ...args);
    for (const { token_hash } of gone) {
      db.run('DELETE FROM sessions WHERE token_hash = ?', token_hash);
      hub.dropSession(token_hash);
    }
  };

  app.get('/api/me/sessions', (request): { sessions: SessionInfo[] } => ({
    sessions: db.all<{ id: string; label: string; last_seen: number; token_hash: string }>(
      'SELECT id, label, last_seen, token_hash FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen DESC', request.user.id, Date.now(),
    ).map((r) => ({ id: r.id, label: r.label || 'Aparelho antigo', lastSeen: r.last_seen, current: r.token_hash === request.sessionHash })),
  }));
  app.delete('/api/me/sessions/:id', (request) => {
    endSessions('user_id = ? AND id = ? AND token_hash <> ?', request.user.id, param(request, 'id'), request.sessionHash);
    return { ok: true };
  });

  app.post('/api/me/delete', async (request, reply) => {
    const me = request.user.id;
    await checkPassword(me, (request.body as { password?: unknown } | null)?.password);
    const owned = db.all<{ name: string }>('SELECT name FROM servers WHERE owner_id = ?', me).map((r) => r.name);
    if (owned.length) throw new HttpError(409, `Você é dono de ${owned.join(', ')}. Passe para alguém ou apague antes.`);
    const images = db.get<{ avatar: string | null; banner: string | null }>('SELECT avatar, banner FROM users WHERE id = ?', me);
    const files = db.all<{ stored_name: string; done: number }>('SELECT stored_name, done FROM files WHERE user_id = ?1 OR call_id IN (SELECT id FROM calls WHERE owner_id = ?1)', me);
    const affected = hub.contactsOf(me);
    const servers = db.all<{ server_id: string }>('SELECT server_id FROM server_members WHERE user_id = ?', me).map((r) => r.server_id);
    endSessions('user_id = ?', me);
    db.run('DELETE FROM users WHERE id = ?', me);
    await Promise.all([dropImage(ctx, images?.avatar), dropImage(ctx, images?.banner), ...files.map((f) => rm(path.join(f.done ? dirs.uploads : dirs.partial, f.stored_name), { force: true }))]);
    hub.pushFriends(...affected);
    hub.pushDms(...affected);
    hub.pushRecents(...affected);
    for (const id of servers) hub.pushMembers(id);
    reply.clearCookie(COOKIE, { path: '/' });
    return reply.send({ ok: true });
  });

  app.post('/api/auth/logout', (request, reply) => {
    endSessions('token_hash = ?', request.sessionHash);
    reply.clearCookie(COOKIE, { path: '/' });
    return reply.send({ ok: true });
  });

  for (const field of ['avatar', 'banner'] as const) {
    const replace = async (userId: string, next: string | null) => {
      const old = db.get<Record<string, string | null>>(`SELECT ${field} FROM users WHERE id = ?`, userId)?.[field];
      db.run(`UPDATE users SET ${field} = ? WHERE id = ?`, next, userId);
      await dropImage(ctx, old);
      hub.userChanged(userId);
      return { user: fullMe(db, userId) };
    };
    app.put(`/api/me/${field}`, { bodyLimit: 1024 * 1024 }, async (request) => replace(request.user.id, await saveImage(ctx, request)));
    app.delete(`/api/me/${field}`, (request) => replace(request.user.id, null));
  }

  app.get('/api/avatars/:file', (request, reply) => {
    const file = param(request, 'file');
    const ext = /^[\w-]+\.(webp|png|jpeg|gif|avif)$/.exec(file)?.[1];
    if (!ext) throw new HttpError(404, 'Imagem não encontrada.');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable').type(`image/${ext}`);
    return reply.sendFile(file, dirs.avatars, { cacheControl: false, contentType: false });
  });
};
