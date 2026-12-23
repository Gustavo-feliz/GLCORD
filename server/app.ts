import cookie from '@fastify/cookie';
import statics from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { accountRoutes, COOKIE, publicAuthRoutes, readSession } from './auth.ts';
import { callRoutes } from './calls.ts';
import { chatRoutes, cleanUploads } from './chat.ts';
import type { Config } from './config.ts';
import { dirsFor, type Ctx } from './context.ts';
import { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { Hub, sameOrigin } from './hub.ts';
import { Limiter } from './limiter.ts';
import { dmRoutes } from './dms.ts';
import { peopleRoutes } from './people.ts';
import { musicRoutes } from './music.ts';
import { Relay } from './relay.ts';
import { serverRoutes } from './servers.ts';

const PAGE_CSP = [
  "default-src 'self'", "img-src 'self' blob: data: https://i.ytimg.com", "media-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
  // O player do YouTube, usado pelo bot de música. O script só é carregado quando alguém põe um vídeo para tocar.
  "script-src 'self' https://www.youtube.com", 'frame-src https://www.youtube-nocookie.com https://www.youtube.com',
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export async function buildApp(config: Config, logger: boolean | object = false): Promise<FastifyInstance> {
  const dirs = dirsFor(config);
  for (const dir of [dirs.partial, dirs.avatars]) mkdirSync(dir, { recursive: true });

  const app = Fastify({
    logger,
    // Só acredita no IP informado por um proxy da própria máquina ou da rede interna (Tailscale, Caddy, Docker, Railway).
    // Sem isso, os limites de tentativas contariam todo mundo como uma pessoa só.
    trustProxy: 'loopback, linklocal, uniquelocal, 100.64.0.0/10',
    bodyLimit: 64 * 1024,
    requestTimeout: 0,
  });
  const db = new Db(path.join(config.dataDir, 'glcord.db'));
  const hub = new Hub();
  const limiter = new Limiter();
  const ctx: Ctx = { config, db, hub, limiter, dirs, log: app.log };

  await app.register(cookie);
  await app.register(statics, {
    root: config.webDir,
    wildcard: false,
    index: false,
    serve: existsSync(config.webDir),
    setHeaders: (reply, file) => {
      if (file.includes(`${path.sep}assets${path.sep}`)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    },
  } as Parameters<typeof statics>[1]);

  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => done(null, payload));
  app.addContentTypeParser(/^image\//, { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_request, body, done) => done(null, body));

  app.decorateRequest('user');
  app.decorateRequest('sessionHash', '');

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    if (request.protocol === 'https') reply.header('Strict-Transport-Security', 'max-age=31536000');
    if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request.headers)) {
      throw new HttpError(403, 'Pedido vindo de outro site.');
    }
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const status = error instanceof HttpError ? error.status : (error.statusCode ?? 500);
    if (status >= 500) request.log.error(error);
    const message = error instanceof HttpError ? error.message
      : status === 413 ? 'Isso é grande demais.'
      : status < 500 ? 'Pedido inválido.' : 'Algo deu errado no servidor.';
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    reply.removeHeader('Content-Disposition');
    return reply.code(status).type('application/json').send({ error: message });
  });

  publicAuthRoutes(app, ctx);

  await app.register(async (secured) => {
    secured.addHook('onRequest', async (request) => {
      const session = readSession(db, request.cookies[COOKIE]);
      if (!session) throw new HttpError(401, 'Entre de novo para continuar.');
      request.user = session.user;
      request.sessionHash = session.tokenHash;
    });
    for (const routes of [accountRoutes, peopleRoutes, callRoutes, dmRoutes, serverRoutes, chatRoutes, musicRoutes]) routes(secured, ctx);
  });

  app.setNotFoundHandler((request, reply) => {
    const isPage = ['GET', 'HEAD'].includes(request.method) && !request.url.startsWith('/api/') && !/\.\w+$/.test(request.url.split('?')[0]!);
    if (!isPage) return reply.code(404).send({ error: 'Não encontrado.' });
    if (!existsSync(path.join(config.webDir, 'index.html'))) return reply.code(503).type('text/plain; charset=utf-8').send('Falta montar a interface. Rode: npm run build');
    return reply
      .header('Content-Security-Policy', PAGE_CSP)
      .header('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=()')
      .header('Cache-Control', 'no-cache')
      .sendFile('index.html', { cacheControl: false });
  });

  hub.attach(ctx, app.server);

  const relay = config.relay && new Relay(config.relay.secret);
  if (relay) await relay.listen(config.relay!.port, config.host);

  const clean = () => cleanUploads(ctx).catch((error: unknown) => app.log.error(error));
  void clean();
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  const cleaner = setInterval(clean, 60 * 60_000).unref();

  app.addHook('preClose', async () => {
    clearInterval(cleaner);
    limiter.stop();
    await hub.close();
    await relay?.close();
  });
  app.addHook('onClose', () => db.close());
  return app;
}
