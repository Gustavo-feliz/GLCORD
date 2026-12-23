import type { FastifyReply } from 'fastify';
import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { open, readdir, rename, rm, stat, statfs, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { CHUNK_BYTES, MAX_MESSAGE_CHARS, MAX_REACTION_KINDS, nameKey, PERMS } from '../shared/constants.ts';
import type { ChatMessage, FileKind, UploadStatus } from '../shared/types.ts';
import { param, parse, toUser, type Ctx, type Routes } from './context.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { MINUTE } from './limiter.ts';
import { canTalk } from './dms.ts';
import { markRead, memberCall, mentionedIn, need, needFree, permsOf } from './rooms.ts';
import { sniff } from './sniff.ts';

const PAGE = 50;
const STALE_UPLOAD_MS = 24 * 60 * MINUTE;

interface MessageRow {
  id: number;
  call_id: string;
  user_id: string;
  client_id: string | null;
  text: string;
  reply_to: number | null;
  created_at: number;
  deleted: number;
  name: string;
  avatar: string | null;
  color: string;
  status_text: string;
  edited_at: number | null;
  pinned: number;
  system: ChatMessage['system'];
  file_id: string | null;
  file_name: string | null;
  file_size: number | null;
  file_kind: FileKind | null;
  reply_author: string | null;
  reply_text: string | null;
  reply_file: string | null;
  reply_deleted: number | null;
}

const SELECT = `
  SELECT m.id, m.call_id, m.user_id, m.client_id, m.text, m.reply_to, m.created_at, m.deleted, m.edited_at, m.pinned, m.system, u.name, u.avatar, u.color, u.status_text,
         f.id AS file_id, f.name AS file_name, f.size AS file_size, CASE WHEN f.mime LIKE 'audio/%' THEN 'audio' ELSE f.kind END AS file_kind,
         ru.name AS reply_author, r.text AS reply_text, rf.name AS reply_file, r.deleted AS reply_deleted
  FROM messages m JOIN users u ON u.id = m.user_id
  LEFT JOIN files f ON f.id = m.file_id
  LEFT JOIN messages r ON r.id = m.reply_to
  LEFT JOIN users ru ON ru.id = r.user_id
  LEFT JOIN files rf ON rf.id = r.file_id`;

function toMessage(db: Db, row: MessageRow): ChatMessage {
  const reactions = new Map<string, string[]>();
  for (const r of db.all<{ emoji: string; user_id: string }>(
    'SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at', row.id,
  )) {
    reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.user_id]);
  }
  return {
    id: row.id, callId: row.call_id, clientId: row.client_id,
    author: toUser({ ...row, id: row.user_id }),
    text: row.text,
    file: row.file_id ? { id: row.file_id, name: row.file_name!, size: row.file_size!, kind: row.file_kind! } : null,
    replyTo: row.reply_to && row.reply_author
      ? { id: row.reply_to, author: row.reply_author, excerpt: row.reply_deleted ? 'mensagem apagada' : (row.reply_text || row.reply_file || '').slice(0, 120) }
      : null,
    reactions: [...reactions].map(([emoji, users]) => ({ emoji, users })),
    createdAt: row.created_at, editedAt: row.edited_at, pinned: row.pinned === 1, system: row.system, deleted: row.deleted === 1,
  };
}

export const getMessage = (db: Db, id: number) => {
  const row = db.get<MessageRow>(`${SELECT} WHERE m.id = ?`, id);
  return row && toMessage(db, row);
};

export interface FileRow {
  id: string;
  call_id: string;
  user_id: string;
  name: string;
  size: number;
  stored_name: string;
  mime: string;
  kind: FileKind;
  done: number;
}

const messageSchema = z.object({
  text: z.string().max(MAX_MESSAGE_CHARS, `Use até ${MAX_MESSAGE_CHARS} letras por mensagem.`).default(''),
  clientId: z.string().max(64),
  fileId: z.string().max(64).optional(),
  replyTo: z.number().int().positive().optional(),
});

export const chatRoutes: Routes = (app, ctx) => {
  const { db, hub, limiter, config, dirs } = ctx;

  app.get('/api/calls/:id/messages', (request) => {
    const call = memberCall(db, param(request, 'id'), request.user.id);
    const query = parse(z.object({ before: z.coerce.number().int().positive().default(Number.MAX_SAFE_INTEGER) }), request.query);
    const rows = db.all<MessageRow>(`${SELECT} WHERE m.call_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`, call.id, query.before, PAGE + 1);
    return { messages: rows.slice(0, PAGE).reverse().map((r) => toMessage(db, r)), more: rows.length > PAGE };
  });

  app.post('/api/calls/:id/messages', (request) => {
    const me = request.user;
    const call = memberCall(db, param(request, 'id'), me.id);
    limiter.hit(`message:${me.id}`, 40, MINUTE / 4);
    const input = parse(messageSchema, request.body);
    const text = input.text.trim();
    if (call.kind === 'dm') canTalk(ctx, call.id, me.id);
    if (!text && !input.fileId) throw new HttpError(400, 'Escreva alguma coisa.');

    // Reenvio da mesma mensagem depois de uma queda: devolve a que já existe.
    const sent = db.get<{ id: number }>('SELECT id FROM messages WHERE user_id = ? AND client_id = ?', me.id, input.clientId);
    if (sent) return getMessage(db, sent.id);

    needFree(db, call.server_id, me.id);
    if (call.slowmode && !(permsOf(db, call.server_id!, me.id) & PERMS.messages)) {
      const last = db.get<{ at: number | null }>("SELECT MAX(created_at) AS at FROM messages WHERE call_id = ? AND user_id = ? AND system = ''", call.id, me.id)?.at ?? 0;
      const wait = Math.ceil((last + call.slowmode * 1000 - Date.now()) / 1000);
      if (wait > 0) throw new HttpError(429, `Modo lento: espere mais ${wait} s para mandar outra.`);
    }

    if (input.fileId) {
      const file = db.get<FileRow>('SELECT * FROM files WHERE id = ? AND user_id = ? AND call_id = ? AND done = 1', input.fileId, me.id, call.id);
      if (!file || db.get('SELECT 1 FROM messages WHERE file_id = ?', file.id)) throw new HttpError(400, 'Esse arquivo não foi enviado até o fim.');
    }
    const reply = input.replyTo && db.get('SELECT 1 FROM messages WHERE id = ? AND call_id = ? AND deleted = 0', input.replyTo, call.id) ? input.replyTo : null;
    const id = db.insert(
      'INSERT INTO messages (call_id, user_id, client_id, text, file_id, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      call.id, me.id, input.clientId, text, input.fileId ?? null, reply, Date.now(),
    );
    const people = db.all<{ id: string; name: string; nickname: string | null }>(
      `SELECT u.id, u.name, s.nickname FROM room_people p JOIN users u ON u.id = p.user_id
       LEFT JOIN server_members s ON s.server_id = ?3 AND s.user_id = u.id WHERE p.call_id = ?1 AND u.id <> ?2`,
      call.id, me.id, call.server_id,
    );
    const cited = mentionedIn(text, people);
    for (const userId of cited) db.run('INSERT INTO mentions (message_id, user_id) VALUES (?, ?)', id, userId);
    markRead(db, call.id, me.id, id);
    if (call.kind === 'dm') db.run('UPDATE call_members SET hidden = 0, last_used_at = ? WHERE call_id = ?', Date.now(), call.id);
    const message = getMessage(db, id)!;
    hub.toCall(call.id).emit('chat:new', message);
    hub.announce(call, message, people.map((p) => p.id), new Set(cited));
    return message;
  });

  app.get('/api/calls/:id/pins', (request) => {
    const call = memberCall(db, param(request, 'id'), request.user.id);
    return { messages: db.all<MessageRow>(`${SELECT} WHERE m.call_id = ? AND m.pinned = 1 AND m.deleted = 0 ORDER BY m.id DESC LIMIT 50`, call.id).map((r) => toMessage(db, r)) };
  });

  app.get('/api/calls/:id/search', (request) => {
    const call = memberCall(db, param(request, 'id'), request.user.id);
    limiter.hit(`search:${request.user.id}`, 60, MINUTE);
    const { q } = parse(z.object({ q: z.string().trim().min(2, 'Digite pelo menos 2 letras.').max(100) }), request.query);
    // Compara sem acento, então percorre as mensagens da sala. Para um grupo de amigos é instantâneo.
    const wanted = nameKey(q);
    const found: MessageRow[] = [];
    let before = Number.MAX_SAFE_INTEGER;
    while (found.length < 50) {
      const rows = db.all<MessageRow>(`${SELECT} WHERE m.call_id = ? AND m.deleted = 0 AND m.id < ? ORDER BY m.id DESC LIMIT 500`, call.id, before);
      found.push(...rows.filter((r) => nameKey(`${r.text} ${r.file_name ?? ''}`).includes(wanted)));
      if (rows.length < 500) break;
      before = rows.at(-1)!.id;
    }
    return { messages: found.slice(0, 50).map((r) => toMessage(db, r)) };
  });

  const memberMessage = (rawId: string, userId: string) => {
    const row = db.get<{ id: number; call_id: string; user_id: string; file_id: string | null; deleted: number }>(
      'SELECT id, call_id, user_id, file_id, deleted FROM messages WHERE id = ?', Number(rawId) || 0,
    );
    if (!row) throw new HttpError(404, 'Essa mensagem não existe mais.');
    memberCall(db, row.call_id, userId);
    if (row.deleted) throw new HttpError(404, 'Essa mensagem foi apagada.');
    return row;
  };

  app.delete('/api/messages/:id', async (request) => {
    const row = memberMessage(param(request, 'id'), request.user.id);
    if (row.user_id !== request.user.id) {
      const { server_id } = memberCall(db, row.call_id, request.user.id);
      if (!server_id) throw new HttpError(403, 'Você só pode apagar as suas mensagens.');
      need(db, server_id, request.user.id, 'messages');
    }
    const file = row.file_id ? db.get<FileRow>('SELECT * FROM files WHERE id = ?', row.file_id) : undefined;
    db.tx(() => {
      db.run("UPDATE messages SET deleted = 1, pinned = 0, text = '', file_id = NULL, reply_to = NULL WHERE id = ?", row.id);
      db.run('DELETE FROM reactions WHERE message_id = ?', row.id);
      if (file) db.run('DELETE FROM files WHERE id = ?', file.id);
    });
    if (file) await rm(path.join(dirs.uploads, file.stored_name), { force: true });
    hub.toCall(row.call_id).emit('chat:update', getMessage(db, row.id)!);
    return { ok: true };
  });

  app.patch('/api/messages/:id', (request) => {
    const row = memberMessage(param(request, 'id'), request.user.id);
    if (row.user_id !== request.user.id) throw new HttpError(403, 'Você só pode editar as suas mensagens.');
    limiter.hit(`message:${request.user.id}`, 40, MINUTE / 4);
    const text = parse(messageSchema.shape.text, (request.body as { text?: string } | null)?.text).trim();
    if (!text && !row.file_id) throw new HttpError(400, 'Escreva alguma coisa, ou apague a mensagem.');
    db.run('UPDATE messages SET text = ?, edited_at = ? WHERE id = ?', text, Date.now(), row.id);
    const message = getMessage(db, row.id)!;
    hub.toCall(row.call_id).emit('chat:update', message);
    return message;
  });

  app.put('/api/messages/:id/pin', (request) => {
    const row = memberMessage(param(request, 'id'), request.user.id);
    const { server_id } = memberCall(db, row.call_id, request.user.id);
    if (server_id) need(db, server_id, request.user.id, 'messages');
    const { on } = parse(z.object({ on: z.boolean() }), request.body);
    db.run('UPDATE messages SET pinned = ? WHERE id = ?', on ? 1 : 0, row.id);
    const message = getMessage(db, row.id)!;
    hub.toCall(row.call_id).emit('chat:update', message);
    return message;
  });

  app.put('/api/messages/:id/reactions', (request) => {
    const row = memberMessage(param(request, 'id'), request.user.id);
    limiter.hit(`react:${request.user.id}`, 60, MINUTE);
    needFree(db, memberCall(db, row.call_id, request.user.id).server_id, request.user.id);
    const { emoji, on } = parse(z.object({ emoji: z.string().max(24).regex(/^(?:\p{RGI_Emoji})$/v, 'Isso não é um emoji.'), on: z.boolean() }), request.body);
    const kinds = db.all<{ emoji: string }>('SELECT DISTINCT emoji FROM reactions WHERE message_id = ?', row.id).map((r) => r.emoji);
    if (on && !kinds.includes(emoji) && kinds.length >= MAX_REACTION_KINDS) throw new HttpError(400, 'Essa mensagem já tem reações demais.');
    if (on) db.run('INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)', row.id, request.user.id, emoji, Date.now());
    else db.run('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', row.id, request.user.id, emoji);
    const message = getMessage(db, row.id)!;
    hub.toCall(row.call_id).emit('chat:update', message);
    return message;
  });

  // ── Envio de arquivos em partes ──────────────────────────────────────────

  const maxMb = Math.floor(config.maxUploadBytes / 1024 / 1024);
  const partial = (file: FileRow) => path.join(dirs.partial, file.stored_name);
  const received = async (file: FileRow) => (file.done ? file.size : (await stat(partial(file))).size);
  const writing = new Set<string>();

  const ownUpload = (id: string, userId: string) => {
    const file = db.get<FileRow>('SELECT * FROM files WHERE id = ? AND user_id = ?', id, userId);
    if (!file) throw new HttpError(404, 'Esse envio não existe mais. Mande o arquivo de novo.');
    memberCall(db, file.call_id, userId);
    return file;
  };
  const status = async (file: FileRow): Promise<UploadStatus> => ({
    id: file.id, received: await received(file), size: file.size, done: file.done === 1,
  });

  app.post('/api/calls/:id/uploads', async (request) => {
    const me = request.user;
    const call = memberCall(db, param(request, 'id'), me.id);
    limiter.hit(`upload:${me.id}`, 60, 10 * MINUTE);
    const input = parse(z.object({ name: z.string().min(1).max(500), size: z.number().int().min(1, 'Esse arquivo está vazio.') }), request.body);
    if (input.size > config.maxUploadBytes) throw new HttpError(413, `Esse arquivo passa de ${maxMb} MB.`);
    const disk = await statfs(dirs.uploads);
    if (disk.bavail * disk.bsize < input.size + 200 * 1024 * 1024) throw new HttpError(507, 'O servidor está sem espaço em disco.');

    const id = randomUUID();
    const storedName = randomBytes(24).toString('base64url');
    const name = input.name.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]/g, '').trim().slice(-200) || 'arquivo';
    await writeFile(path.join(dirs.partial, storedName), '');
    db.run(
      `INSERT INTO files (id, call_id, user_id, name, size, stored_name, mime, kind, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'application/octet-stream', 'file', ?)`,
      id, call.id, me.id, name, input.size, storedName, Date.now(),
    );
    return { id, received: 0, size: input.size, done: false } satisfies UploadStatus;
  });

  app.get('/api/uploads/:id', (request) => status(ownUpload(param(request, 'id'), request.user.id)));

  app.put('/api/uploads/:id', { bodyLimit: CHUNK_BYTES }, async (request, reply) => {
    const file = ownUpload(param(request, 'id'), request.user.id);
    const offset = Number((request.query as { offset?: string }).offset);
    const length = Number(request.headers['content-length']);
    const body = request.body as Readable | undefined;
    if (!body || typeof body.pipe !== 'function' || !Number.isInteger(length) || length < 1) throw new HttpError(400, 'Parte inválida.');
    if (length > CHUNK_BYTES) throw new HttpError(413, 'Parte grande demais.');
    if (file.done) return status(file);
    if (writing.has(file.id)) return reply.code(409).send({ ...(await status(file)), error: 'Ainda estou recebendo a parte anterior.' });

    writing.add(file.id);
    try {
      const have = await received(file);
      if (offset !== have) return reply.code(409).send({ ...(await status(file)), error: 'Parte fora de ordem.' });
      if (have + length > file.size) throw new HttpError(400, 'Veio mais do que o tamanho combinado.');
      try {
        await pipeline(body, createWriteStream(partial(file), { flags: 'a' }));
      } catch {
        // A internet de quem envia caiu no meio. O que chegou fica guardado e o envio continua daqui.
        if (!request.raw.destroyed && !request.raw.aborted) throw new HttpError(500, 'Não consegui gravar o arquivo no servidor.');
        throw new HttpError(499, 'Envio interrompido.');
      }
      const now = await received(file);
      if (now > have + length) {
        await truncate(partial(file), have);
        throw new HttpError(400, 'Parte inválida.');
      }
      db.run('UPDATE files SET updated_at = ? WHERE id = ?', Date.now(), file.id);
      if (now === file.size) {
        const handle = await open(partial(file));
        const head = Buffer.alloc(64);
        await handle.read(head, 0, 64, 0).finally(() => handle.close());
        const type = sniff(head) ?? { mime: 'application/octet-stream', kind: 'file' as const };
        await rename(partial(file), path.join(dirs.uploads, file.stored_name));
        db.run('UPDATE files SET done = 1, mime = ?, kind = ? WHERE id = ?', type.mime, type.kind === 'audio' ? 'video' : type.kind, file.id); // O banco só conhece imagem, vídeo e arquivo: música é vídeo com mime de áudio.
        file.done = 1;
      }
      return { id: file.id, received: now, size: file.size, done: file.done === 1 } satisfies UploadStatus;
    } finally {
      writing.delete(file.id);
    }
  });

  app.delete('/api/uploads/:id', async (request) => {
    const file = ownUpload(param(request, 'id'), request.user.id);
    if (db.get('SELECT 1 FROM messages WHERE file_id = ?', file.id)) throw new HttpError(409, 'Esse arquivo já está no chat. Apague a mensagem.');
    db.run('DELETE FROM files WHERE id = ?', file.id);
    await rm(path.join(file.done ? dirs.uploads : dirs.partial, file.stored_name), { force: true });
    return { ok: true };
  });

  app.get('/api/files/:id', (request, reply) => {
    const file = db.get<FileRow>('SELECT * FROM files WHERE id = ? AND done = 1', param(request, 'id'));
    if (!file) throw new HttpError(404, 'Esse arquivo não existe mais.');
    memberCall(db, file.call_id, request.user.id);
    return sendStored(ctx, reply, file, (request.query as { baixar?: string }).baixar === undefined);
  });
};

/** Entrega um arquivo guardado. Quem chama já conferiu o acesso. */
export function sendStored({ dirs }: Ctx, reply: FastifyReply, file: FileRow, open: boolean) {
  const inline = open && file.kind !== 'file';
  reply
    .type(inline ? file.mime : 'application/octet-stream')
    .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
    .header('Content-Security-Policy', "default-src 'none'; sandbox")
    // no-cache = pode guardar, mas pergunta ao servidor (que confere o acesso) antes de usar.
    .header('Cache-Control', 'private, no-cache');
  return reply.sendFile(file.stored_name, dirs.uploads, { cacheControl: false, contentType: false });
}

/** Apaga envios abandonados há mais de um dia e arquivos sem dono no disco. */
export async function cleanUploads(ctx: Ctx) {
  const { db, dirs } = ctx;
  const stale = db.all<FileRow>(
    'SELECT * FROM files WHERE updated_at < ? AND id NOT IN (SELECT file_id FROM messages WHERE file_id IS NOT NULL)', Date.now() - STALE_UPLOAD_MS,
  );
  for (const file of stale) db.run('DELETE FROM files WHERE id = ?', file.id);
  for (const [dir, done] of [[dirs.uploads, 1], [dirs.partial, 0]] as const) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isFile() || db.get('SELECT 1 FROM files WHERE stored_name = ? AND done = ?', entry.name, done)) continue;
      const full = path.join(dir, entry.name);
      const info = await stat(full).catch(() => null);
      if (info && info.mtimeMs < Date.now() - STALE_UPLOAD_MS) await rm(full, { force: true });
    }
  }
}
