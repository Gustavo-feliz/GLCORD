import { hash, verify } from '@node-rs/argon2';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { cleanName, isValidName, NAME_RULE, nameKey } from '../shared/constants.ts';
import type { PublicUser, SiteConfig } from '../shared/types.ts';
import { findUser, param, parse, toUser, type Routes } from './context.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { MINUTE } from './limiter.ts';
import { sniff } from './sniff.ts';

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

function openSession(db: Db, request: FastifyRequest, reply: FastifyReply, userId: string) {
  const token = randomBytes(32).toString('base64url');
  db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, Date.now() + SESSION_MS);
  setCookie(request, reply, token);
}

/** Rotas que funcionam sem estar logado. */
export const publicAuthRoutes: Routes = (app, { db, config, limiter }) => {
  app.get('/api/config', (): SiteConfig => ({
    signupCodeRequired: config.signupCode !== '',
    maxUploadMb: Math.floor(config.maxUploadBytes / 1024 / 1024),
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
      'INSERT INTO users (id, name, name_key, password_hash, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (name_key) DO NOTHING',
      id, input.name, nameKey(input.name), passwordHash, Date.now(),
    );
    if (!created) throw new HttpError(409, 'Esse nome já tem dono. Escolha outro.');
    openSession(db, request, reply, id);
    return { user: findUser(db, id) };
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
    const row = db.get<{ id: string; name: string; avatar: string | null; password_hash: string }>(
      'SELECT id, name, avatar, password_hash FROM users WHERE name_key = ?', key,
    );
    const valid = await verify(row?.password_hash ?? (await dummyHash), input.password);
    if (!row || !valid) {
      limiter.add(`login-name:${key}`, 60 * MINUTE);
      throw new HttpError(401, 'Nome ou senha não conferem.');
    }
    limiter.clear(pair);
    openSession(db, request, reply, row.id);
    return { user: toUser(row) };
  });
};

export const accountRoutes: Routes = (app, ctx) => {
  const { db, hub, dirs } = ctx;

  app.get('/api/me', (request, reply) => {
    const token = request.cookies[COOKIE]!;
    const extended = db.run(
      'UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at < ?',
      Date.now() + SESSION_MS, request.sessionHash, Date.now() + SESSION_MS - DAY,
    );
    if (extended) setCookie(request, reply, token);
    return reply.send({ user: request.user });
  });

  app.post('/api/auth/logout', (request, reply) => {
    db.run('DELETE FROM sessions WHERE token_hash = ?', request.sessionHash);
    hub.dropSession(request.sessionHash);
    reply.clearCookie(COOKIE, { path: '/' });
    return reply.send({ ok: true });
  });

  const replaceAvatar = async (userId: string, next: string | null) => {
    const old = db.get<{ avatar: string | null }>('SELECT avatar FROM users WHERE id = ?', userId)?.avatar;
    db.run('UPDATE users SET avatar = ? WHERE id = ?', next, userId);
    if (old) await rm(path.join(dirs.avatars, old), { force: true });
    hub.userChanged(userId);
    return { user: findUser(db, userId) };
  };

  app.put('/api/me/avatar', { bodyLimit: 1024 * 1024 }, async (request) => {
    ctx.limiter.hit(`avatar:${request.user.id}`, 20, 10 * MINUTE);
    const body = request.body;
    if (!Buffer.isBuffer(body)) throw new HttpError(400, 'Mande uma imagem.');
    const type = sniff(body.subarray(0, 64));
    if (type?.kind !== 'image') throw new HttpError(400, 'Esse arquivo não é uma imagem que eu conheço.');
    const file = `${randomBytes(18).toString('base64url')}.${type.mime.split('/')[1]}`;
    await writeFile(path.join(dirs.avatars, file), body);
    return replaceAvatar(request.user.id, file);
  });

  app.delete('/api/me/avatar', (request) => replaceAvatar(request.user.id, null));

  app.get('/api/avatars/:file', (request, reply) => {
    const file = param(request, 'file');
    const ext = /^[\w-]+\.(webp|png|jpeg|gif|avif)$/.exec(file)?.[1];
    if (!ext) throw new HttpError(404, 'Imagem não encontrada.');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable').type(`image/${ext}`);
    return reply.sendFile(file, dirs.avatars, { cacheControl: false, contentType: false });
  });
};

