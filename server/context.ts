import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import path from 'node:path';
import type { z } from 'zod';
import type { PublicUser } from '../shared/types.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Hub } from './hub.ts';
import type { Limiter } from './limiter.ts';

export interface Ctx {
  config: Config;
  db: Db;
  limiter: Limiter;
  hub: Hub;
  log: FastifyBaseLogger;
  dirs: { uploads: string; partial: string; avatars: string };
}

export type Routes = (app: FastifyInstance, ctx: Ctx) => void;

declare module 'fastify' {
  interface FastifyRequest {
    user: PublicUser;
    sessionHash: string;
  }
}

export function dirsFor(config: Config): Ctx['dirs'] {
  return {
    uploads: path.join(config.dataDir, 'uploads'),
    partial: path.join(config.dataDir, 'uploads', 'partial'),
    avatars: path.join(config.dataDir, 'avatars'),
  };
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const custom = issue?.code === 'custom' || issue?.code === 'too_small' || issue?.code === 'too_big';
  throw new HttpError(400, custom && issue.message ? issue.message : 'Pedido inválido.');
}

export const param = (request: FastifyRequest, name: string): string =>
  String((request.params as Record<string, string>)[name] ?? '');

export interface UserRow {
  id: string;
  name: string;
  avatar: string | null;
  color: string;
  status_text: string;
}

export const imageUrl = (file: string | null) => (file ? `/api/avatars/${file}` : null);

export const toUser = (row: UserRow): PublicUser => ({
  id: row.id,
  name: row.name,
  avatar: imageUrl(row.avatar),
  color: row.color,
  statusText: row.status_text,
});

export function findUser(db: Db, id: string): PublicUser | null {
  const row = db.get<UserRow>('SELECT id, name, avatar, color, status_text FROM users WHERE id = ?', id);
  return row ? toUser(row) : null;
}
