import type { CallDetails, IceServer, MusicState, PeerInfo, PeerState, ScreenMode, TrackSlot } from '../../../shared/types.ts';
import { app, beforeSignOut, socket, toast } from '../lib/app.ts';
import { currentPath, navigate, roomPath } from '../lib/router.ts';
import { device, settings } from '../lib/settings.ts';
import type { BoardSound } from '../../../shared/constants.ts';
import { playBoard, ring } from '../lib/sound.ts';
import { createStore, readLocal, writeLocal } from '../lib/store.ts';
import { planSend } from './bitrate.ts';
import { PeerLink } from './link.ts';
import { devices, media } from './media.ts';

export interface NetInfo {
  ms: number;
  relay: boolean;
  /** Parte do som que não chegou nos últimos segundos, de 0 a 1. */
  loss: number;
}
export interface Floating {
  id: number;
  peerId: string;
  value: string;
}
export type LinkStatus = 'connecting' | 'connected' | 'reconnecting' | 'failed';

interface CallState {
  phase: 'idle' | 'joining' | 'in';
  call: CallDetails | null;
  myPeerId: string;
  peers: PeerInfo[];
  links: Record<string, LinkStatus>;
  /** Qualidade do caminho até cada pessoa. */
  net: Record<string, NetInfo>;
  /** Reações subindo na tela. */
  floating: Floating[];
  since: number;
  /** De quem é a tela em destaque. */
  watching: string | null;
  screen: ScreenMode | null;
  screenHasAudio: boolean;
  audioBlocked: boolean;
  volumes: Record<string, number>;
}

const idle = {
  phase: 'idle' as const, call: null, myPeerId: '', peers: [], links: {}, net: {}, floating: [], since: 0, watching: null, screen: null, screenHasAudio: false, audioBlocked: false,
};

export const call = createStore<CallState>({ ...idle, volumes: readLocal<Record<string, number>>('volumes', {}) });

interface Remote {
  link: PeerLink;
  streams: Record<TrackSlot, MediaStream>;
  audio: Record<'mic' | 'screenAudio', HTMLAudioElement>;
  /** Desde quando está sem conexão. null = conectado. */
  downSince: number | null;
  lastTry: number;
  /** Tentativas desde que caiu, contando só as feitas com o servidor alcançável. */
  tries: number;
  everConnected: boolean;
  counted: { lost: number; got: number };
}

/** O bot de música começa do ponto em que a chamada está. */
const joined: ((music: MusicState | null) => void)[] = [];
export const onJoined = (fn: (music: MusicState | null) => void) => void joined.push(fn);

const remotes = new Map<string, Remote>();
let ice: IceServer[] = [];
let screenStream: MediaStream | null = null;
let viewing = false;
let ticker: ReturnType<typeof setInterval> | undefined;
let wakeLock: WakeLockSentinel | null = null;

const others = () => call.get().peers.filter((p) => p.peerId !== call.get().myPeerId);
export const me = () => call.get().peers.find((p) => p.peerId === call.get().myPeerId);
export const canShareScreen = typeof navigator.mediaDevices?.getDisplayMedia === 'function' && !/Android|iPhone|iPad/i.test(navigator.userAgent);

export const canChooseSpeaker = 'setSinkId' in HTMLMediaElement.prototype;

/** O iPhone não deixa a página mudar o volume, só tirar o som. */
export const canSetVolume = (() => {
  const probe = document.createElement('audio');
  probe.volume = 0.5;
  return probe.volume === 0.5;
})();

const myState = (): PeerState => {
  const m = media.get();
  const s = call.get();
  return { mic: m.micOn && !m.deaf && m.mic !== null, deaf: m.deaf, cam: m.camOn && m.cam !== null, screen: s.screen, speaking: m.speaking, watching: viewing ? s.watching : null };
};

let lastSent = '';
function publish() {
  if (call.get().phase !== 'in' || !socket.connected) return;
  const state = myState();
  const { speaking, ...rest } = state;
  const key = JSON.stringify(rest);
  if (key !== lastSent) socket.emit('call:state', state);
  else socket.emit('call:state', { speaking });
  lastSent = key;
}

// ── Conexões com cada pessoa ────────────────────────────────────────────────

function createLink(peerId: string): PeerLink {
  return new PeerLink({
    initiator: call.get().myPeerId < peerId,
    ice,
    relayOnly: device.get().alwaysRelay,
    send: (signal) => {
      if (socket.connected) socket.emit('signal', { to: peerId, signal });
    },
    onTracks: (tracks) => {
      const remote = remotes.get(peerId);
      if (!remote) return;
      for (const [slot, track] of Object.entries(tracks) as [TrackSlot, MediaStreamTrack][]) {
        const stream = remote.streams[slot];
        for (const old of stream.getTracks()) stream.removeTrack(old);
        stream.addTrack(track);
      }
      // Trocar a faixa de um elemento que já tocava pode parar o som: prende de novo e toca.
      for (const slot of ['mic', 'screenAudio'] as const) {
        remote.audio[slot].srcObject = remote.streams[slot];
        play(remote.audio[slot]);
      }
      call.set({});
    },
    onState: () => refreshStatus(peerId),
  });
}

function addRemote(peerId: string) {
  const element = () => {
    const el = document.createElement('audio');
    el.autoplay = true;
    el.hidden = true;
    document.body.append(el);
    return el;
  };
  const remote: Remote = {
    link: null as unknown as PeerLink,
    streams: { mic: new MediaStream(), cam: new MediaStream(), screen: new MediaStream(), screenAudio: new MediaStream() },
    audio: { mic: element(), screenAudio: element() },
    downSince: Date.now(), lastTry: Date.now(), tries: 0, everConnected: false, counted: { lost: 0, got: 0 },
  };
  remotes.set(peerId, remote);
  remote.link = createLink(peerId);
  // Quem inicia recebe as faixas ainda no construtor, antes de `remote.link` existir: já estão nos streams.
  applyVolumes();
}

function dropRemote(peerId: string) {
  const remote = remotes.get(peerId);
  if (!remote) return;
  remote.link.close();
  for (const el of Object.values(remote.audio)) {
    el.srcObject = null;
    el.remove();
  }
  remotes.delete(peerId);
}

function rebuild(peerId: string): PeerLink {
  const remote = remotes.get(peerId)!;
  remote.link.close();
  remote.lastTry = Date.now();
  remote.downSince ??= Date.now();
  remote.link = createLink(peerId);
  updateLinks();
  refreshStatus(peerId);
  return remote.link;
}

function play(el: HTMLAudioElement) {
  el.play().catch((error: DOMException) => {
    if (error.name === 'NotAllowedError') call.set({ audioBlocked: true });
  });
}

socket.on('signal', ({ from, signal }) => {
  const remote = remotes.get(from);
  if (!remote) return;
  let { link } = remote;
  if (signal.hello) {
    // A outra ponta recomeçou e não pode iniciar sozinha.
    if (link.initiator) rebuild(from).remoteSid = signal.sid;
    return;
  }
  if (signal.rsid && signal.rsid !== link.sid) {
    // Era para uma conexão que eu já descartei. Se foi uma oferta, aviso que recomecei.
    if (signal.description?.type === 'offer' && !link.initiator) link.hello();
    return;
  }
  // A outra ponta trocou de conexão. Se já está respondendo à minha oferta atual, é só adotar a nova;
  // refazer aqui também faria as duas pontas se refazerem para sempre.
  const answersMe = link.initiator && signal.rsid === link.sid;
  if (link.remoteSid && link.remoteSid !== signal.sid && !answersMe) link = rebuild(from);
  link.remoteSid = signal.sid;
  link.receive(signal);
});

function statusOf(remote: Remote): LinkStatus {
  if (remote.downSince === null) return 'connected';
  if (Date.now() - remote.downSince > (remote.everConnected ? 25_000 : 20_000)) return 'failed';
  return remote.everConnected ? 'reconnecting' : 'connecting';
}

function refreshStatus(peerId: string) {
  const remote = remotes.get(peerId);
  if (!remote?.link) return;
  const { pc } = remote.link;
  const up = pc.connectionState === 'connected' && pc.iceConnectionState !== 'disconnected' && pc.iceConnectionState !== 'failed';
  if (up) {
    if (!remote.everConnected || remote.downSince !== null) for (const el of Object.values(remote.audio)) play(el);
    remote.downSince = null;
    remote.tries = 0;
    remote.everConnected = true;
  } else {
    remote.downSince ??= Date.now();
    if (pc.connectionState === 'failed') retry(peerId, 1000);
  }
  const status = statusOf(remote);
  if (call.get().links[peerId] !== status) call.set((s) => ({ links: { ...s.links, [peerId]: status } }));
}

/** Primeiro tenta só achar outro caminho (reinício de ICE). Se não adiantar, refaz a conexão. */
function retry(peerId: string, minGap: number) {
  const remote = remotes.get(peerId);
  if (!remote || !socket.connected || call.get().phase !== 'in' || Date.now() - remote.lastTry < minGap) return;
  if (call.get().peers.find((p) => p.peerId === peerId)?.reconnecting) return;
  remote.lastTry = Date.now();
  const { link } = remote;
  if (remote.everConnected && link.pc.signalingState === 'stable' && remote.tries++ === 0) link.restartIce();
  else if (link.initiator) rebuild(peerId);
  else rebuild(peerId).hello();
}

function tick() {
  for (const [peerId, remote] of remotes) {
    refreshStatus(peerId);
    if (remote.downSince !== null && Date.now() - remote.downSince > 2500) retry(peerId, remote.everConnected ? 5000 : 12_000);
  }
}

let measuring = false;
async function measure() {
  if (measuring) return;
  measuring = true;
  const net: Record<string, NetInfo> = {};
  for (const [peerId, remote] of remotes) {
    if (remote.downSince !== null) continue;
    const m = await remote.link.measure();
    if (!m) continue;
    // A contagem recomeça do zero quando a conexão é refeita.
    const [lost, got] = [Math.max(0, m.lost - remote.counted.lost), Math.max(0, m.got - remote.counted.got)];
    remote.counted = { lost: m.lost, got: m.got };
    net[peerId] = { ms: m.ms, relay: m.relay, loss: lost + got > 20 ? lost / (lost + got) : 0 };
  }
  measuring = false;
  if (call.get().phase !== 'in') return;
  const before = call.get().net;
  call.set({ net });
  if (Object.keys(net).some((id) => net[id]!.relay !== (before[id]?.relay ?? false))) updateLinks();
}

// ── O que mando para cada pessoa ────────────────────────────────────────────

function updateLinks() {
  const { myPeerId, screen, net } = call.get();
  const { send, cam, camOn } = media.get();
  const list = others();
  const viewers = list.filter((p) => p.watching === myPeerId);
  const plan = (relayed: boolean) => planSend({
    relayed,
    others: Math.max(1, list.length), viewers: Math.max(1, viewers.length),
    someoneSharing: call.get().peers.some((p) => p.screen !== null), mode: screen, quality: settings.get().camQuality,
  });
  for (const peer of list) {
    const link = remotes.get(peer.peerId)?.link;
    if (!link) continue;
    const watches = screen !== null && peer.watching === myPeerId;
    link.setTrack('mic', send);
    link.setTrack('cam', camOn ? cam : null);
    link.setTrack('screen', watches ? (screenStream?.getVideoTracks()[0] ?? null) : null);
    link.setTrack('screenAudio', watches ? (screenStream?.getAudioTracks()[0] ?? null) : null);
    link.setPlan(plan(net[peer.peerId]?.relay ?? false));
  }
}

function applyVolumes() {
  const { volumes, peers, watching } = call.get();
  const { deaf } = media.get();
  const talking = peers.some((p) => p.speaking && p.peerId !== call.get().myPeerId);
  const calm = talking ? 1 - device.get().duck : 1;
  for (const [peerId, remote] of remotes) {
    const user = peers.find((p) => p.peerId === peerId)?.user;
    const set = (el: HTMLAudioElement, value: number, silent = false) => {
      el.volume = Math.min(1, value * device.get().outputVolume);
      el.muted = silent || deaf || el.volume === 0;
      const { speakerId } = device.get();
      if (canChooseSpeaker && el.sinkId !== speakerId) {
        el.setSinkId(speakerId).catch(() => {}); // A caixa de som escolhida saiu: continua na padrão.
      }
    };
    set(remote.audio.mic, volumes[user?.id ?? ''] ?? 1);
    set(remote.audio.screenAudio, (volumes[`${user?.id}:tela`] ?? 1) * calm, watching !== peerId);
  }
}

function applyRoster(peers: PeerInfo[]) {
  const before = call.get();
  const mine = before.myPeerId;
  const sharing = peers.filter((p) => p.screen && p.peerId !== mine);
  const wasSharing = new Set(before.peers.filter((p) => p.screen).map((p) => p.peerId));
  let { watching } = before;
  if (watching && !sharing.some((p) => p.peerId === watching)) watching = null;
  const started = sharing.filter((p) => !wasSharing.has(p.peerId));
  if (!watching) watching = (started[0] ?? sharing[0])?.peerId ?? null;
  else for (const p of started) if (p.peerId !== watching) toast(`${p.user.name} também está compartilhando a tela.`, { label: 'Ver', run: () => engine.watch(p.peerId) });

  if (before.phase === 'in') {
    const ids = (list: PeerInfo[]) => new Set(list.map((p) => p.peerId));
    const [old, now] = [ids(before.peers), ids(peers)];
    if (peers.some((p) => p.peerId !== mine && !old.has(p.peerId))) ring.joined();
    else if (before.peers.some((p) => p.peerId !== mine && !now.has(p.peerId))) ring.left();
  }

  const wanted = new Set(peers.map((p) => p.peerId));
  for (const id of [...remotes.keys()]) if (!wanted.has(id)) dropRemote(id);
  const links = Object.fromEntries(Object.entries(before.links).filter(([id]) => wanted.has(id)));
  call.set({ peers, watching, links });
  for (const p of peers) {
    if (p.peerId === mine || remotes.has(p.peerId)) continue;
    addRemote(p.peerId);
    refreshStatus(p.peerId);
  }
  updateLinks();
  applyVolumes();
  if (watching !== before.watching) publish();
}

socket.on('call:roster', ({ callId, peers }) => {
  const s = call.get();
  if (s.phase === 'in' && s.call?.id === callId) applyRoster(peers);
});
socket.on('call:speaking', ({ peerId, speaking }) => {
  if (call.get().phase !== 'in') return;
  call.set((s) => ({ peers: s.peers.map((p) => (p.peerId === peerId ? { ...p, speaking } : p)) }));
  if (device.get().duck > 0) applyVolumes();
});
let floatId = 0;
socket.on('call:fun', ({ callId, peerId, kind, value }) => {
  const s = call.get();
  if (s.phase !== 'in' || s.call?.id !== callId) return;
  if (kind === 'sound') return void (media.get().deaf || playBoard(value as BoardSound));
  if (!settings.get().floatEmoji) return;
  const id = ++floatId;
  call.set({ floating: [...s.floating.slice(-20), { id, peerId, value }] });
  setTimeout(() => call.set((now) => ({ floating: now.floating.filter((f) => f.id !== id) })), 2400);
});
socket.on('call:code', ({ callId, code }) => {
  const current = call.get().call;
  if (current?.id !== callId) return;
  if (currentPath() === roomPath(current)) navigate(roomPath({ ...current, code }), true);
  call.set({ call: { ...current, code } });
});
socket.on('call:out', ({ callId, reason }) => {
  const current = call.get().call;
  if (current?.id !== callId) return;
  toast({ removed: 'Você foi removido daqui.', deleted: 'Este lugar foi apagado por quem cuida dele.', replaced: 'Você entrou por outra aba ou aparelho.' }[reason]);
  finish();
  if (reason !== 'replaced' && currentPath() === roomPath(current)) navigate(current.serverId ? `/s/${current.serverId}` : '/');
});

// A sinalização voltou: retoma o lugar na chamada e conserta só as conexões que caíram.
socket.on('connect', () => {
  const s = call.get();
  if (s.phase !== 'in' || !s.call) return;
  lastSent = '';
  socket.emit('call:join', { callId: s.call.id, peerId: s.myPeerId, state: myState() }, (reply) => {
    if (call.get().call?.id !== s.call!.id) return;
    if (!reply.ok) {
      toast(reply.error);
      finish();
      navigate('/');
      return;
    }
    ice = reply.ice;
    for (const { link } of remotes.values()) link.setIce(ice);
    applyRoster(reply.peers);
    joined.forEach((fn) => fn(reply.music));
    for (const [peerId, remote] of remotes) if (remote.downSince !== null || remote.link.pc.signalingState !== 'stable') retry(peerId, 0);
  });
});

media.subscribe(() => {
  if (call.get().phase !== 'in') return;
  updateLinks();
  const mine = me();
  applyVolumes();
  const state = myState();
  if (mine && (mine.mic !== state.mic || mine.deaf !== state.deaf || mine.cam !== state.cam || mine.speaking !== state.speaking)) {
    call.set((s) => ({ peers: s.peers.map((p) => (p.peerId === s.myPeerId ? { ...p, ...state, watching: p.watching } : p)) }));
    publish();
  }
});

let relayOnly = device.get().alwaysRelay;
device.subscribe(() => {
  applyVolumes();
  if (device.get().alwaysRelay === relayOnly) return;
  relayOnly = device.get().alwaysRelay;
  for (const [peerId, { link }] of remotes) link.initiator ? rebuild(peerId) : rebuild(peerId).hello();
});
settings.subscribe(() => {
  if (call.get().phase === 'in') updateLinks();
});

async function keepAwake() {
  if (call.get().phase !== 'in' || document.visibilityState !== 'visible' || wakeLock) return;
  wakeLock = await navigator.wakeLock?.request('screen').catch(() => null) ?? null;
  wakeLock?.addEventListener('release', () => (wakeLock = null));
}
document.addEventListener('visibilitychange', () => void keepAwake());

function finish(keepMedia = false) {
  clearInterval(ticker);
  for (const id of [...remotes.keys()]) dropRemote(id);
  screenStream?.getTracks().forEach((t) => t.stop());
  screenStream = null;
  void wakeLock?.release();
  if (!keepMedia) devices.stopAll();
  lastSent = '';
  call.set(idle);
}
beforeSignOut(() => finish());

addEventListener('pagehide', () => {
  if (call.get().phase !== 'in') return;
  socket.emit('call:leave');
  finish();
});

export const engine = {
  join(details: CallDetails, done: (error: string | null) => void) {
    if (call.get().phase !== 'idle') engine.leave(true);
    const myPeerId = crypto.randomUUID();
    if (settings.get().joinMuted) devices.setMic(false);
    call.set({ phase: 'joining', call: details, myPeerId });
    const fail = (error: string) => {
      if (call.get().myPeerId !== myPeerId) return;
      call.set(idle);
      done(error);
    };
    socket.timeout(10_000).emit('call:join', { callId: details.id, peerId: myPeerId, state: myState() }, (timeout, reply) => {
      if (timeout) return fail('O servidor não respondeu. Tente de novo.');
      if (!reply.ok) return fail(reply.error);
      if (call.get().myPeerId !== myPeerId) return;
      ice = reply.ice;
      call.set({ phase: 'in', since: Date.now() });
      applyRoster(reply.peers);
      joined.forEach((fn) => fn(reply.music));
      let beats = 0;
      ticker = setInterval(() => {
        tick();
        if (++beats % 2 === 0) void measure();
      }, 1000);
      ring.joined();
      void keepAwake();
      done(null);
    });
  },

  /** keepMedia: trocando de chamada, a captura que já está aberta segue para a próxima. */
  leave(keepMedia = false) {
    if (call.get().phase === 'idle') return;
    socket.emit('call:leave');
    finish(keepMedia);
  },

  /** Voltou para a tela inicial = parou de assistir: quem compartilha deixa de enviar. */
  setViewing(value: boolean) {
    if (viewing === value) return;
    viewing = value;
    publish();
  },

  watch(peerId: string) {
    call.set({ watching: peerId });
    applyVolumes();
    publish();
  },

  async share(mode: ScreenMode) {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: mode === 'motion' ? 30 : 15 } },
        // restrictOwnAudio evita devolver a voz dos amigos junto com o som do computador.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true } as MediaTrackConstraints,
        systemAudio: 'include', surfaceSwitching: 'include', selfBrowserSurface: 'exclude',
      } as DisplayMediaStreamOptions);
    } catch (error) {
      const { name, message } = error as DOMException;
      if (name === 'NotAllowedError' && /system/i.test(message)) toast('O sistema não deixa o navegador gravar a tela. Libere nas configurações do computador.');
      else if (name === 'NotReadableError' && /audio/i.test(message)) toast('O computador não liberou o som dessa tela. Compartilhe de novo com o som desmarcado.');
      else if (name !== 'NotAllowedError' && name !== 'AbortError') toast('Não consegui capturar essa tela. Tente outra janela.');
      return; // Fechou a escolha sem escolher: não é erro.
    }
    if (call.get().phase !== 'in') return stream.getTracks().forEach((t) => t.stop());
    screenStream?.getTracks().forEach((t) => t.stop());
    screenStream = stream;
    const video = stream.getVideoTracks()[0]!;
    video.contentHint = mode === 'motion' ? 'motion' : 'text';
    const sound = stream.getAudioTracks()[0];
    if (sound) sound.contentHint = 'music';
    video.onended = () => {
      if (screenStream === stream) engine.stopShare();
    };
    call.set({ screen: mode, screenHasAudio: Boolean(sound) });
    if (!sound) toast('Compartilhando sem som: o navegador não enviou o áudio dessa tela.');
    updateLinks();
    publish();
  },

  stopShare() {
    screenStream?.getTracks().forEach((t) => t.stop());
    screenStream = null;
    call.set({ screen: null, screenHasAudio: false });
    updateLinks();
    publish();
  },

  setVolume(key: string, value: number) {
    const volumes = { ...call.get().volumes, [key]: value };
    call.set({ volumes });
    writeLocal('volumes', volumes);
    applyVolumes();
  },

  fun: (kind: 'sound' | 'emoji', value: string) => void socket.emit('call:fun', { kind, value }),

  unblockAudio() {
    call.set({ audioBlocked: false });
    for (const remote of remotes.values()) for (const el of Object.values(remote.audio)) play(el);
  },

  setNickname(nickname: string | null) {
    call.set((s) => ({ call: s.call && { ...s.call, nickname } }));
  },

  stream: (peerId: string, slot: TrackSlot): MediaStream | null => remotes.get(peerId)?.streams[slot] ?? null,
};

export const isMe = (peer: PeerInfo) => peer.user.id === app.get().me?.id;
