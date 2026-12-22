import type { FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Ctx } from './context.ts';
import { HttpError } from './errors.ts';
import { MINUTE } from './limiter.ts';
import { sniff } from './sniff.ts';

/** Guarda foto, ícone ou capa que veio no corpo do pedido. Devolve o nome do arquivo. */
export async function saveImage(ctx: Ctx, request: FastifyRequest): Promise<string> {
  ctx.limiter.hit(`image:${request.user.id}`, 40, 10 * MINUTE);
  const body = request.body;
  if (!Buffer.isBuffer(body)) throw new HttpError(400, 'Mande uma imagem.');
  const type = sniff(body.subarray(0, 64));
  if (type?.kind !== 'image') throw new HttpError(400, 'Esse arquivo não é uma imagem que eu conheço.');
  const file = `${randomBytes(18).toString('base64url')}.${type.mime.split('/')[1]}`;
  await writeFile(path.join(ctx.dirs.avatars, file), body);
  return file;
}

export const dropImage = async (ctx: Ctx, file: string | null | undefined) => {
  if (file) await rm(path.join(ctx.dirs.avatars, file), { force: true });
};
