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
  /** Onde o player do YouTube cabe agora. */
  place: 'stage' | 'dock';
}
const quiet: Music = { state: null, at: 0, time: 0, duration: 0, off: false, blocked: false, place: 'stage' };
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
  el.onerror = () => failed(track);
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
    close: () => {
      el.onended = el.onerror = el.onloadedmetadata = null;
      el.pause();
      el.removeAttribute('src');
      el.load();
      el.remove();
    },
  };
}

interface YT {
  Player: new (el: HTMLIFrameElement, options: { events: Record<string, (e: { data: number }) => void> }) => {
    playVideo(): void; pauseVideo(): void; seekTo(s: number, ahead: boolean): void; setVolume(v: number): void; mute(): void; unMute(): void;
    getCurrentTime(): number; getDuration(): number; getPlayerState(): number; destroy(): void;
  };
}
let youtube: Promise<YT> | null = null;
function loadYoutube(): Promise<YT> {
  return (youtube ??= new Promise<YT>((resolve, reject) => {
    const w = window as unknown as { YT?: YT; onYouTubeIframeAPIReady?: () => void };
    w.onYouTubeIframeAPIReady = () => resolve(w.YT!);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      youtube = null;
      script.remove();
      reject(new Error('bloqueado'));
    };
    document.head.append(script);
  }));
}

/** A moldura fixa do player. Mudar um iframe de lugar no documento o recarrega, então quem se move é ela. */
const frame = document.createElement('div');
frame.className = 'musica-moldura';
frame.hidden = true;
/** Fica dentro da moldura do site, para menus e janelas passarem por cima. */
export const placeFrame = (home: HTMLElement | null) => void home?.append(frame);

const [ENDED, PLAYING, PAUSED, BUFFERING] = [0, 1, 2, 3];
function youtubePlayer(track: Track): Player {
  const iframe = document.createElement('iframe');
  const query = new URLSearchParams({ enablejsapi: '1', origin: location.origin, autoplay: music.get().state?.playing ? '1' : '0', start: String(Math.floor(target())), controls: '0', disablekb: '1', playsinline: '1', rel: '0', hl: 'pt-BR' });
  iframe.src = `https://www.youtube-nocookie.com/embed/${track.videoId}?${query}`;
  iframe.allow = 'autoplay; encrypted-media; fullscreen';
  // Sem dizer de que site vem, o YouTube recusa o player.
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  iframe.title = `YouTube: ${track.title}`;
  frame.replaceChildren(iframe);
  frame.hidden = false;
  let yt: InstanceType<YT['Player']> | null = null;
  let level = -1;
  let closed = false;
  loadYoutube().then(({ Player: Make }) => {
    if (closed) return;
    const made = new Make(iframe, {
      events: {
        onReady: () => {
          if (closed) return;
          yt = made;
          level = -1;
          sync(true);
        },
        onStateChange: ({ data }) => {
          if (closed) return;
          if (data === ENDED) act({ do: 'ended', id: track.id });
          if (data === PLAYING) music.set({ blocked: false });
          sync();
        },
        onError: () => !closed && failed(track),
        onAutoplayBlocked: () => !closed && music.set({ blocked: true }),
      },
    });
  }, () => {
    if (closed) return;
    toast('O player do YouTube não abriu. Um bloqueador de anúncios pode estar barrando.');
    act({ do: 'failed', id: track.id });
  });
  const status = () => yt?.getPlayerState() ?? -1;
  return {
    track,
    time: () => yt?.getCurrentTime() ?? 0,
    duration: () => yt?.getDuration() ?? 0,
    busy: () => !yt || status() === BUFFERING || status() === -1,
    playing: () => status() === PLAYING || status() === BUFFERING,
    play: () => yt?.playVideo(),
    pause: () => status() !== PAUSED && yt?.pauseVideo(),
    seek: (to) => yt?.seekTo(to, true),
    volume: (value) => {
      const next = Math.round(value * 100);
      if (!yt || next === level) return;
      level = next;
      if (next === 0) yt.mute();
      else (yt.unMute(), yt.setVolume(next));
    },
    close: () => {
      closed = true;
      frame.hidden = true;
      frame.replaceChildren();
    },
  };
}

function failed(track: Track) {
  toast(`Não consegui tocar ${track.title} aqui.`);
  act({ do: 'failed', id: track.id });
}

// ── Manter todo mundo junto ─────────────────────────────────────────────────

/** Põe o player no ponto da chamada. `now` ignora a folga entre um ajuste e outro. */
function sync(now = false) {
  const { state, off } = music.get();
  const track = off ? undefined : state?.queue[0];
  if (player && player.track.id !== track?.id) {
    player.close();
    player = null;
    music.set({ time: 0, duration: 0, blocked: false });
  }
  if (!state || !track) return;
  if (!player) {
    player = track.kind === 'youtube' ? youtubePlayer(track) : filePlayer(track);
    lastSeek = Date.now();
    applyVolume();
  }
  applyVolume();
  const duration = player.duration();
  const want = duration ? Math.min(target(), Math.max(0, duration - 0.2)) : target();
  // Ao vivo não tem onde pular. Fora isso, diferença pequena ninguém percebe e pular toda hora engasga.
  const drift = Math.abs(player.time() - want);
  const slack = track.kind === 'youtube' ? 1.6 : 0.6;
  if (!player.busy() && drift > slack && duration > 0 && (now || Date.now() - lastSeek > 4000)) {
    lastSeek = Date.now();
    player.seek(want);
  }
  if (state.playing && !player.playing() && !player.busy() && (!duration || target() < duration)) player.play();
  if (!state.playing && player.playing()) player.pause();
}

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
  /** Precisa vir de um clique: é o que libera o som. */
  unblock() {
    music.set({ blocked: false });
    player?.play();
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
