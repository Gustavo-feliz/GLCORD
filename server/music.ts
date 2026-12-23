import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { MAX_TRACKS, youtubeId } from '../shared/constants.ts';
import type { MusicFound, MusicState, PublicUser, Track } from '../shared/types.ts';
import { param, parse, type Ctx, type Routes } from './context.ts';
import { sendStored, type FileRow } from './chat.ts';
import { HttpError } from './errors.ts';
import { MINUTE } from './limiter.ts';
import { memberCall } from './rooms.ts';

export const musicAction = z.discriminatedUnion('do', [
  z.object({ do: z.enum(['play', 'pause', 'next', 'stop', 'shuffle']) }),
  z.object({ do: z.literal('seek'), to: z.number().min(0).max(86_400) }),
  z.object({ do: z.literal('loop'), mode: z.enum(['off', 'one', 'all']) }),
  z.object({ do: z.literal('remove'), id: z.string().max(64) }),
  z.object({ do: z.literal('jump'), id: z.string().max(64) }),
  /** Não começou para esta pessoa. Só vai para o registro do servidor. */
  z.object({ do: z.literal('stuck'), id: z.string().max(64), why: z.string().max(120) }),
  /** O navegador de alguém chegou ao fim desta faixa, ou não conseguiu tocar. */
  z.object({ do: z.enum(['ended', 'failed']), id: z.string().max(64) }),
]);
export type MusicAction = z.infer<typeof musicAction>;

interface Item extends Track {
  fileId?: string;
}
interface Session {
  queue: Item[];
  playing: boolean;
  /** Segundo da faixa em `since`. Tocando, o ponto atual é position + o tempo que passou. */
  position: number;
  since: number;
  loop: MusicState['loop'];
  failed: Set<string>;
}

/** O bot de música: uma fila por chamada e o ponto em que todos devem estar. Quem toca é o navegador de cada um. */
export class Jukebox {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly announce: (callId: string, state: MusicState | null) => void) {}

  private now(s: Session) {
    return s.position + (s.playing ? (Date.now() - s.since) / 1000 : 0);
  }

  state(callId: string): MusicState | null {
    const s = this.sessions.get(callId);
    if (!s) return null;
    return { callId, queue: s.queue.map(({ fileId: _, ...track }) => track), playing: s.playing, position: this.now(s), loop: s.loop };
  }

  private go(s: Session, position = 0, playing = true) {
    s.position = position;
    s.since = Date.now();
    s.playing = playing;
  }

  add(callId: string, items: Item[]) {
    let s = this.sessions.get(callId);
    if ((s?.queue.length ?? 0) + items.length > MAX_TRACKS) throw new HttpError(409, `A fila está cheia. Cabem ${MAX_TRACKS} músicas.`);
    if (!s) this.sessions.set(callId, (s = { queue: [], playing: true, position: 0, since: Date.now(), loop: 'off', failed: new Set() }));
    s.queue.push(...items);
    this.announce(callId, this.state(callId));
  }

  /** Passa para a próxima. Com a fila repetindo, a que saiu volta para o fim. */
  private next(callId: string, s: Session, keep: boolean) {
    const [gone] = s.queue.splice(0, 1);
    if (gone && keep && s.loop === 'all') s.queue.push({ ...gone, id: randomUUID() });
    s.failed.clear();
    if (s.queue.length === 0) this.sessions.delete(callId);
    else this.go(s);
  }

  act(callId: string, userId: string, action: Exclude<MusicAction, { do: 'stuck' }>, listeners: number) {
    const s = this.sessions.get(callId);
    if (!s) return;
    const current = s.queue[0]!;
    switch (action.do) {
      case 'play': if (!s.playing) this.go(s, s.position, true); break;
      case 'pause': this.go(s, this.now(s), false); break;
      case 'seek': this.go(s, action.to, s.playing); break;
      case 'loop': s.loop = action.mode; break;
      case 'next': this.next(callId, s, true); break;
      case 'stop': this.sessions.delete(callId); break;
      case 'shuffle':
        for (let i = s.queue.length - 1; i > 1; i--) {
          const j = 1 + Math.floor(Math.random() * i);
          [s.queue[i], s.queue[j]] = [s.queue[j]!, s.queue[i]!];
        }
        break;
      case 'remove':
        if (action.id === current.id) this.next(callId, s, false);
        else s.queue = s.queue.filter((t) => t.id !== action.id);
        break;
      case 'jump': {
        const at = s.queue.findIndex((t) => t.id === action.id);
        if (at < 1) return;
        s.queue.splice(1, at - 1);
        this.next(callId, s, false);
        break;
      }
      case 'ended':
        // Cada navegador avisa. O primeiro aviso vale e os outros já falam de uma faixa que passou.
        if (action.id !== current.id || (s.loop === 'one' && this.now(s) < 3)) return;
        if (s.loop === 'one') this.go(s);
        else this.next(callId, s, true);
        break;
      case 'failed':
        if (action.id !== current.id) return;
        s.failed.add(userId);
        if (s.failed.size < listeners) return;
        this.next(callId, s, false);
        break;
    }
    this.announce(callId, this.state(callId));
  }

  /** A chamada esvaziou: o bot vai embora. */
  clear(callId: string) {
    this.sessions.delete(callId);
  }

  file(callId: string, trackId: string): string | undefined {
    return this.sessions.get(callId)?.queue.find((t) => t.id === trackId)?.fileId;
  }
}

// ── YouTube, só pelos caminhos oficiais ─────────────────────────────────────

const decode = (text: string) => text.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })[e]!);
const thumb = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

async function ask(url: string): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(7000) });
  } catch {
    throw new HttpError(502, 'O YouTube não respondeu. Tente de novo.');
  }
}

async function lookUp(id: string): Promise<MusicFound> {
  const page = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
  const response = await ask(`https://www.youtube.com/oembed?format=json&url=${page}`);
  if (response.status === 401 || response.status === 403) throw new HttpError(422, 'O dono desse vídeo não deixa tocar fora do YouTube. Procure outra versão.');
  if (!response.ok) throw new HttpError(404, 'Não achei esse vídeo. Ele pode ser privado ou ter saído do ar.');
  const { title, author_name } = (await response.json()) as { title?: string; author_name?: string };
  return { videoId: id, title: String(title ?? 'Sem título').slice(0, 200), author: String(author_name ?? '').slice(0, 100), thumb: thumb(id) };
}

const searches = new Map<string, { at: number; found: MusicFound[] }>();
async function search(key: string, text: string): Promise<MusicFound[]> {
  const known = searches.get(text.toLowerCase());
  // O Google dá 100 buscas por dia: a mesma busca não gasta duas vezes.
  if (known && Date.now() - known.at < 24 * 60 * MINUTE) return known.found;
  const query = new URLSearchParams({ key, q: text, part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '6', regionCode: 'BR', relevanceLanguage: 'pt' });
  const response = await ask(`https://www.googleapis.com/youtube/v3/search?${query}`);
  if (response.status === 403 || response.status === 429) throw new HttpError(429, 'As buscas de hoje acabaram. Cole o link do YouTube.');
  if (!response.ok) throw new HttpError(502, 'A busca do YouTube não funcionou. Cole o link.');
  const { items = [] } = (await response.json()) as { items?: { id: { videoId: string }; snippet: { title: string; channelTitle: string } }[] };
  const found = items.filter((i) => /^[\w-]{11}$/.test(i.id?.videoId ?? '')).map((i) => ({ videoId: i.id.videoId, title: decode(i.snippet.title), author: decode(i.snippet.channelTitle), thumb: thumb(i.id.videoId) }));
  if (searches.size > 500) searches.clear();
  searches.set(text.toLowerCase(), { at: Date.now(), found });
  return found;
}

const track = (by: PublicUser, rest: Omit<Item, 'id' | 'by'>): Item => ({ id: randomUUID(), by, ...rest });

export const musicRoutes: Routes = (app, ctx: Ctx) => {
  const { db, config, limiter, hub } = ctx;
  const callOf = (userId: string) => {
    const callId = hub.callOf(userId);
    if (!callId) throw new HttpError(409, 'Entre em uma chamada para tocar música.');
    return callId;
  };

  /** Link vira faixa. Nome vira lista de resultados, ou já toca o primeiro com `first`. */
  app.post('/api/music', async (request) => {
    const me = request.user;
    const callId = callOf(me.id);
    limiter.hit(`music:${me.id}`, 30, MINUTE);
    const input = parse(z.object({ text: z.string().trim().min(1, 'Cole um link do YouTube.').max(500), first: z.boolean().optional() }), request.body);
    const id = youtubeId(input.text);
    let found: MusicFound;
    if (id) found = await lookUp(id);
    else {
      if (/spotify\.com|deezer\.com|music\.apple\.com/i.test(input.text)) throw new HttpError(400, 'Esse serviço não deixa tocar em outro site. Procure a música no YouTube e cole o link.');
      if (/[?&]list=|youtube\.com\/playlist/i.test(input.text)) throw new HttpError(400, 'Esse link é de uma playlist. Cole o link de um vídeo por vez.');
      if (/^https?:|^www\./i.test(input.text)) throw new HttpError(400, 'Só dá para tocar link do YouTube ou arquivo de música.');
      if (!config.youtubeKey) throw new HttpError(400, 'Cole o link do YouTube. A busca por nome não está ligada neste site.');
      const results = await search(config.youtubeKey, input.text);
      if (results.length === 0) throw new HttpError(404, 'Não achei nada com esse nome.');
      if (!input.first) return { results };
      found = results[0]!;
    }
    if (hub.callOf(me.id) !== callId) throw new HttpError(409, 'Você saiu da chamada.');
    hub.music.add(callId, [track(me, { kind: 'youtube', ...found })]);
    return { added: found.title };
  });

  /** Um arquivo que a pessoa mandou ou que ela pode ouvir no chat. */
  app.post('/api/music/file', (request) => {
    const me = request.user;
    const callId = callOf(me.id);
    limiter.hit(`music:${me.id}`, 30, MINUTE);
    const { fileId } = parse(z.object({ fileId: z.string().max(64) }), request.body);
    const file = db.get<FileRow>('SELECT * FROM files WHERE id = ? AND done = 1', fileId);
    if (!file) throw new HttpError(404, 'Esse arquivo não existe mais.');
    memberCall(db, file.call_id, me.id);
    if (file.kind !== 'video') throw new HttpError(400, 'Esse arquivo não é de música. Funciona com MP3, M4A, OGG, WAV e FLAC.');
    const title = file.name.replace(/\.[a-z0-9]{2,4}$/i, '');
    hub.music.add(callId, [track(me, { kind: 'file', videoId: null, title, author: '', thumb: null, fileId })]);
    return { added: title };
  });

  /** Quem está na chamada ouve a faixa, mesmo que o arquivo tenha vindo de outra conversa: alguém com acesso escolheu tocar. */
  app.get('/api/music/:track', (request, reply) => {
    const callId = hub.callOf(request.user.id);
    const fileId = callId && hub.music.file(callId, param(request, 'track'));
    const file = fileId && db.get<FileRow>('SELECT * FROM files WHERE id = ? AND done = 1', fileId);
    if (!file) throw new HttpError(404, 'Essa música saiu da fila.');
    return sendStored(ctx, reply, file, true);
  });
};
