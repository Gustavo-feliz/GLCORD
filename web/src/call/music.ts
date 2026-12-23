import type { MusicAction, MusicFound, MusicState, Track, UploadStatus } from '../../../shared/types.ts';
import { CHUNK_BYTES } from '../../../shared/constants.ts';
import { api, errorText } from '../lib/api.ts';
import { app, openPanel, socket, toast } from '../lib/app.ts';
import { device } from '../lib/settings.ts';
import { createStore } from '../lib/store.ts';
import { call, canChooseSpeaker, engine, onJoined } from './engine.ts';
import { media } from './media.ts';

/** Chave do volume da música em `call.volumes`. */
export const MUSIC = 'musica';
const START_VOLUME = 0.5;
export const musicVolume = (volumes: Record<string, number>) => volumes[MUSIC] ?? START_VOLUME;

interface Music {
  state: MusicState | null;
  /** Quando `state` chegou, no relógio deste navegador. */
  at: number;
  time: number;
  duration: number;
  /** Só esta pessoa parou de ouvir. */
  off: boolean;
  /** O navegador só deixa tocar depois de um clique. */
  blocked: boolean;
  /** Deveria estar tocando e não saiu do lugar. 'again' = nem depois de a pessoa clicar. */
  stuck: false | 'yes' | 'again';
  /** Onde o player do YouTube cabe agora. */
  place: 'stage' | 'dock';
}
const quiet: Music = { state: null, at: 0, time: 0, duration: 0, off: false, blocked: false, stuck: false, place: 'stage' };
export const music = createStore<Music>(quiet);
export const currentTrack = () => music.get().state?.queue[0] ?? null;

const act = (action: MusicAction) => void socket.emit('music', action);

/** Em que segundo todo mundo deveria estar agora. */
function target() {
  const { state, at } = music.get();
  return state ? state.position + (state.playing ? (Date.now() - at) / 1000 : 0) : 0;
}

// ── Quem toca de verdade ────────────────────────────────────────────────────

interface Player {
  track: Track;
  time(): number;
  duration(): number;
  /** Parado para carregar ou passando anúncio: não adianta mandar pular. */
  busy(): boolean;
  playing(): boolean;
  play(): void;
  pause(): void;
  seek(to: number): void;
  volume(value: number): void;
  /** Diz que está tocando mesmo com o tempo parado: é um anúncio na frente. */
  ad(): boolean;
  /** Em que pé está, para o registro do servidor quando algo não toca. */
  why(): string;
  close(): void;
}
let player: Player | null = null;
let lastSeek = 0;

function filePlayer(track: Track): Player {
  const el = document.createElement('audio');
  el.src = `/api/music/${track.id}`;
  el.preload = 'auto';
  el.hidden = true;
  el.dataset.musica = track.title;
  document.body.append(el);
  el.onended = () => act({ do: 'ended', id: track.id });
  el.onerror = () => failed(track, `arquivo ${el.error?.code}`);
  // Só dá para pular para o meio depois de saber o tamanho.
  el.onloadedmetadata = () => sync(true);
  return {
    track,
    time: () => el.currentTime,
    duration: () => (Number.isFinite(el.duration) ? el.duration : 0),
    busy: () => el.readyState < 1 || el.seeking,
    playing: () => !el.paused,
    play: () => void el.play().catch((e: DOMException) => e.name === 'NotAllowedError' && music.set({ blocked: true })),
    pause: () => el.pause(),
    seek: (to) => (el.currentTime = to),
    volume: (value) => {
      el.volume = value;
      el.muted = value === 0;
      const { speakerId } = device.get();
      if (canChooseSpeaker && el.sinkId !== speakerId) el.setSinkId(speakerId).catch(() => {}); // A caixa escolhida saiu: fica na padrão.
    },
    ad: () => false,
    why: () => `arquivo ${el.networkState}/${el.readyState}`,
    close: () => {
      el.onended = el.onerror = el.onloadedmetadata = null;
      el.pause();
      el.removeAttribute('src');
      el.load();
      el.remove();
    },
  };
}

/** A moldura fixa do player. Mudar um iframe de lugar no documento o recarrega, então quem se move é ela. */
const frame = document.createElement('div');
frame.className = 'musica-moldura';
frame.hidden = true;
/** Fica dentro da moldura do site, para menus e janelas passarem por cima. */
export const placeFrame = (home: HTMLElement | null) => void home?.append(frame);

const [ENDED, PLAYING, PAUSED, BUFFERING] = [0, 1, 2, 3];
interface Info {
  currentTime?: number;
  duration?: number;
  playerState?: number;
  muted?: boolean;
  volume?: number;
}
/**
 * Conversa direto com o player oficial por postMessage, que é o que o script do YouTube faz por baixo.
 * Sem esse script, um bloqueador a menos no caminho e nenhum código de fora rodando nesta página.
 */
function youtubePlayer(track: Track, retry: boolean): Player {
  const iframe = document.createElement('iframe');
  // Na segunda tentativa: o endereço comum, onde vale o login da pessoa, e com os botões do próprio YouTube.
  const host = retry ? 'https://www.youtube.com' : 'https://www.youtube-nocookie.com';
  const query = new URLSearchParams({ enablejsapi: '1', origin: location.origin, autoplay: music.get().state?.playing ? '1' : '0', start: String(Math.floor(target())), controls: retry ? '1' : '0', disablekb: '1', playsinline: '1', rel: '0', hl: 'pt-BR' });
  iframe.src = `${host}/embed/${track.videoId}?${query}`;
  iframe.allow = 'autoplay; encrypted-media; fullscreen';
  // Sem dizer de que site vem, o YouTube recusa o player.
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  iframe.title = `YouTube: ${track.title}`;

  const info: Info = {};
  let heardAt = 0;
  let ready = false;
  let level = 1;
  const send = (message: object) => iframe.contentWindow?.postMessage(JSON.stringify({ id: track.id, channel: 'widget', ...message }), host);
  const command = (func: string, ...args: unknown[]) => ready && send({ event: 'command', func, args });
  const knock = setInterval(() => (ready ? clearInterval(knock) : send({ event: 'listening' })), 250);
  const listen = (e: MessageEvent) => {
    if (e.source !== iframe.contentWindow || e.origin !== host || typeof e.data !== 'string') return;
    let data: { event?: string; info?: unknown };
    try {
      data = JSON.parse(e.data) as typeof data;
    } catch {
      return; // Recado que não é do player.
    }
    if (data.info && typeof data.info === 'object') {
      for (const key of ['currentTime', 'duration', 'playerState', 'muted', 'volume'] as const) if (key in data.info) info[key] = (data.info as Info)[key] as never;
      if ('currentTime' in data.info) heardAt = Date.now();
    }
    if (data.event === 'onReady') {
      ready = true;
      for (const name of ['onStateChange', 'onError', 'onAutoplayBlocked']) command('addEventListener', name);
      applyVolume();
      sync(true);
    } else if (data.event === 'onStateChange') {
      info.playerState = Number(data.info);
      heardAt = Date.now();
      if (info.playerState === ENDED) act({ do: 'ended', id: track.id });
      sync();
    } else if (data.event === 'onError') failed(track, `youtube ${String(data.info)}`);
    else if (data.event === 'onAutoplayBlocked') music.set({ blocked: true });
  };
  addEventListener('message', listen);
  frame.replaceChildren(iframe);
  frame.hidden = false;

  const status = () => info.playerState ?? -1;
  return {
    track,
    // O player avisa o tempo algumas vezes por segundo: completa o que falta com o relógio.
    time: () => (info.currentTime ?? 0) + (status() === PLAYING ? Math.min(2, (Date.now() - heardAt) / 1000) : 0),
    duration: () => info.duration ?? 0,
    busy: () => !ready || status() === BUFFERING || status() === -1,
    playing: () => status() === PLAYING || status() === BUFFERING,
    play: () => command('playVideo'),
    pause: () => status() !== PAUSED && command('pauseVideo'),
    seek: (to) => command('seekTo', to, true),
    volume: (value) => {
      level = Math.round(value * 100);
      // Compara com o que o player diz, não com o último pedido: ele guarda um volume próprio e às vezes volta a ele.
      if (level === 0 ? info.muted === false : info.muted !== false) command(level === 0 ? 'mute' : 'unMute');
      if (level > 0 && info.volume !== level) command('setVolume', level);
    },
    ad: () => status() === PLAYING,
    why: () => (!ready ? 'o player não abriu' : `estado ${status()}`),
    close: () => {
      clearInterval(knock);
      removeEventListener('message', listen);
      frame.hidden = true;
      frame.replaceChildren();
    },
  };
}

function failed(track: Track, why: string) {
  toast(`Não consegui tocar ${track.title} aqui.`);
  act({ do: 'stuck', id: track.id, why });
  act({ do: 'failed', id: track.id });
}

// ── Manter todo mundo junto ─────────────────────────────────────────────────

/** Quanto o pulo costuma atrasar neste aparelho. Internet lenta: mira mais à frente, em vez de pular de novo e de novo. */
let lead = 0;
let retried: string | null = null;
let moved = { time: -1, at: 0 };
let nudged = 0;

/** Põe o player no ponto da chamada. `now` ignora a folga entre um ajuste e outro. */
function sync(now = false) {
  const { state, off } = music.get();
  const track = off ? undefined : state?.queue[0];
  if (player && player.track.id !== track?.id) {
    player.close();
    player = null;
    music.set({ time: 0, duration: 0, blocked: false, stuck: false });
  }
  if (!state || !track) return;
  if (!player) {
    player = track.kind === 'youtube' ? youtubePlayer(track, retried === track.id) : filePlayer(track);
    lastSeek = Date.now();
    lead = 0;
    moved = { time: -1, at: Date.now() };
  }
  applyVolume();
  const duration = player.duration();
  const want = duration ? Math.min(target(), Math.max(0, duration - 0.2)) : target();
  // Ao vivo não tem onde pular. Fora isso, diferença pequena ninguém percebe e pular toda hora engasga.
  const late = want - player.time();
  const slack = track.kind === 'youtube' ? 1.6 : 0.6;
  if (!player.busy() && Math.abs(late) > slack && duration > 0 && (now || Date.now() - lastSeek > 4000)) {
    if (!now && Math.abs(late) < 12) lead = Math.max(0, Math.min(8, lead + late));
    lastSeek = Date.now();
    player.seek(Math.min(state.playing ? want + lead : want, Math.max(0, duration - 0.2)));
  }
  const over = duration > 0 && target() >= duration;
  if (state.playing && !player.playing() && !over) {
    // Preso no começo o player não diz que está pronto: pede de novo de tempos em tempos.
    if (!player.busy() || Date.now() - nudged > 2500) (nudged = Date.now(), player.play());
  }
  if (!state.playing && player.playing()) player.pause();
  watch(state.playing && !over);
}

const PATIENCE_MS = 7000;
/** O tempo parou de andar aqui, enquanto para os outros anda: avisa a pessoa em vez de deixar no silêncio. */
function watch(expected: boolean) {
  if (!player) return;
  const time = player.time();
  const { stuck, blocked } = music.get();
  // Aba escondida: o navegador pode segurar o começo de propósito. A conta recomeça quando ela voltar.
  if (!expected || document.hidden || player.ad() || Math.abs(time - moved.time) > 0.2) {
    moved = { time, at: Date.now() };
    if (expected && !document.hidden && player.playing() && (stuck || blocked)) music.set({ stuck: false, blocked: false });
    return;
  }
  if (stuck || Date.now() - moved.at < (blocked ? 0 : PATIENCE_MS)) return;
  music.set({ stuck: retried === player.track.id ? 'again' : 'yes' });
  act({ do: 'stuck', id: player.track.id, why: `${blocked ? 'início barrado pelo navegador, ' : ''}${player.why()}` });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !music.get().state) return;
  moved = { time: -1, at: Date.now() };
  nudged = 0;
  sync(true);
});

function applyVolume() {
  if (!player) return;
  const { volumes, peers, myPeerId } = call.get();
  const talking = peers.some((p) => p.speaking && p.peerId !== myPeerId);
  const { duck, outputVolume } = device.get();
  player.volume(media.get().deaf ? 0 : Math.min(1, musicVolume(volumes) * outputVolume * (talking ? 1 - duck : 1)));
}

let ticker: ReturnType<typeof setInterval> | undefined;
function receive(state: MusicState | null, first = false) {
  const before = music.get().state;
  const me = app.get().me?.id;
  if (!first && state) {
    const known = new Set(before?.queue.map((t) => t.id));
    const fresh = state.queue.filter((t) => !known.has(t.id));
    // Fila repetindo devolve a mesma música com outro código: não é novidade.
    const added = fresh.filter((t) => !before?.queue.some((o) => o.title === t.title && o.by.id === t.by.id));
    if (added.length && added[0]!.by.id !== me) toast(`${added[0]!.by.name} colocou ${added[0]!.title}.`);
  }
  music.set({ state, at: Date.now() });
  clearInterval(ticker);
  if (!state) {
    sync();
    music.set(quiet);
    return;
  }
  ticker = setInterval(() => {
    sync();
    if (player) music.set({ time: player.busy() ? target() : player.time(), duration: player.duration() });
  }, 500);
  sync(true);
  follow();
}

socket.on('music', ({ callId, state }) => {
  const s = call.get();
  if (s.phase === 'in' && s.call?.id === callId) receive(state);
});
onJoined((state) => receive(state, true));
call.subscribe(() => {
  if (call.get().phase !== 'in' && music.get().state) receive(null);
  else applyVolume();
});
media.subscribe(applyVolume);
device.subscribe(applyVolume);

// ── Lugar do player do YouTube na tela ──────────────────────────────────────

const MIN = 200; // O YouTube exige pelo menos 200 x 200 e que ele esteja à vista.
let following = false;
function follow() {
  if (following) return;
  following = true;
  let last = '';
  const step = () => {
    if (frame.hidden) return void (following = false);
    const fits = (name: string) => {
      // Pode haver mais de um: a lateral existe escondida no celular.
      const boxes = [...document.querySelectorAll(`[data-musica-lugar="${name}"]`)].map((el) => el.getBoundingClientRect());
      return boxes.find((box) => box.width >= MIN - 1 && box.height >= MIN - 1) ?? null;
    };
    const stage = fits('stage');
    const box = stage ?? fits('dock');
    // 'dock' é um pedido: a lateral abre o espaço e no quadro seguinte ele já tem tamanho.
    const place = stage ? 'stage' : 'dock';
    if (place !== music.get().place) music.set({ place });
    const at = box ? [box.left, box.top, box.width, box.height] : [innerWidth - MIN - 12, 72, MIN, MIN];
    const key = at.map(Math.round).join();
    if (key !== last) {
      last = key;
      Object.assign(frame.style, { transform: `translate(${Math.round(at[0]!)}px, ${Math.round(at[1]!)}px)`, width: `${Math.round(at[2]!)}px`, height: `${Math.round(at[3]!)}px` });
    }
    requestAnimationFrame(step);
  };
  step();
}

// ── O que a pessoa pede ─────────────────────────────────────────────────────

export const isMusicFile = (file: File) => /^audio\//.test(file.type) || /\.(mp3|m4a|ogg|opus|oga|wav|flac|aac)$/i.test(file.name);

/** Manda o arquivo sem passar pelo chat. Ele some do servidor depois de um dia. */
async function upload(file: File): Promise<string> {
  let status = await api<UploadStatus>('POST', `/api/calls/${call.get().call!.id}/uploads`, { name: file.name, size: file.size });
  while (!status.done) {
    status = await api<UploadStatus>('PUT', `/api/uploads/${status.id}?offset=${status.received}`, new Blob([file.slice(status.received, status.received + CHUNK_BYTES)], { type: 'application/octet-stream' }));
  }
  return status.id;
}

const inCall = () => {
  if (call.get().phase === 'in') return true;
  toast('Entre em uma chamada para tocar música.');
  return false;
};

export const dj = {
  act,
  toggle: () => act({ do: music.get().state?.playing ? 'pause' : 'play' }),
  /** Devolve os resultados quando o texto é um nome e não um link. */
  async add(text: string, first = false): Promise<MusicFound[] | null> {
    const { results } = await api<{ added?: string; results?: MusicFound[] }>('POST', '/api/music', { text, first });
    return results ?? null;
  },
  addFound: (found: MusicFound) => api('POST', '/api/music', { text: `https://youtu.be/${found.videoId}` }),
  addFile: (fileId: string) => api('POST', '/api/music/file', { fileId }),
  async addUpload(file: File) {
    await dj.addFile(await upload(file));
  },
  setOff(off: boolean) {
    music.set({ off });
    sync(true);
    follow();
  },
  /** Precisa vir de um clique: é o que libera o som. O player do YouTube é refeito dentro do clique. */
  unblock() {
    const track = player?.track;
    music.set({ blocked: false, stuck: false });
    moved = { time: -1, at: Date.now() };
    if (track?.kind !== 'youtube') return player?.play();
    retried = track.id;
    player!.close();
    player = null;
    sync(true);
    follow();
  },
};

export const COMMANDS: { name: string; about: string; arg?: string }[] = [
  { name: 'tocar', arg: 'link', about: 'Toca na chamada, para todos' },
  { name: 'pular', about: 'Vai para a próxima' },
  { name: 'pausar', about: 'Pausa para todos' },
  { name: 'continuar', about: 'Volta a tocar' },
  { name: 'parar', about: 'Para e limpa a fila' },
  { name: 'fila', about: 'Mostra o que vem depois' },
  { name: 'volume', arg: '0 a 100', about: 'Volume da música, só para você' },
];

/** Comando escrito no chat. Devolve false quando o texto é uma mensagem comum. */
export function runCommand(text: string): boolean {
  const [, name, rest = ''] = /^\/(\w+)(?:\s+([\s\S]+))?$/.exec(text.trim()) ?? [];
  const command = COMMANDS.find((c) => c.name === name?.toLowerCase());
  if (!command) return false;
  if (!inCall()) return true;
  if (command.name !== 'tocar' && command.name !== 'fila' && !music.get().state) return toast('Nada tocando agora.'), true;
  switch (command.name) {
    case 'tocar':
      if (!rest) openPanel({ name: 'music' });
      else dj.add(rest, true).then(() => toast(currentTrack() && music.get().state!.queue.length > 1 ? 'Entrou na fila.' : 'Tocando para todos.'), (e: unknown) => toast(errorText(e)));
      break;
    case 'pular': act({ do: 'next' }); break;
    case 'pausar': act({ do: 'pause' }); break;
    case 'continuar': act({ do: 'play' }); break;
    case 'parar': act({ do: 'stop' }); break;
    case 'fila': openPanel({ name: 'music' }); break;
    case 'volume': {
      const value = Number(rest.replace('%', ''));
      if (!rest || !(value >= 0 && value <= 100)) toast('Escreva um número de 0 a 100. Exemplo: /volume 40');
      else engine.setVolume(MUSIC, value / 100);
    }
  }
  return true;
}
