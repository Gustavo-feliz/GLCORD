import { toast } from '../lib/app.ts';
import { device, settings } from '../lib/settings.ts';
import { audioContext, ring } from '../lib/sound.ts';
import { createStore, readLocal, writeLocal } from '../lib/store.ts';

type Kind = 'mic' | 'cam';

interface MediaState {
  /** O microfone como veio do aparelho: serve para medir o nível. */
  mic: MediaStreamTrack | null;
  /** O que os outros recebem: com ganho, sensibilidade e "apertar para falar" aplicados. */
  send: MediaStreamTrack | null;
  cam: MediaStreamTrack | null;
  micOn: boolean;
  camOn: boolean;
  deaf: boolean;
  micBusy: boolean;
  camBusy: boolean;
  micError: string | null;
  camError: string | null;
  micId: string;
  camId: string;
  devices: MediaDeviceInfo[];
  speaking: boolean;
}

/** Microfone e câmera deste aparelho. A mesma captura testada na entrada segue para a chamada. */
export const media = createStore<MediaState>({
  mic: null, send: null, cam: null, deaf: false, micBusy: false, camBusy: false, micError: null, camError: null, devices: [], speaking: false,
  micOn: readLocal('micOn', true), camOn: readLocal('camOn', false), micId: readLocal('micId', ''), camId: readLocal('camId', ''),
});

const isPhone = matchMedia('(pointer: coarse) and (max-width: 900px)').matches;

function explain(error: unknown, kind: Kind): string {
  const what = kind === 'mic' ? 'o microfone' : 'a câmera';
  const none = kind === 'mic' ? 'Nenhum microfone encontrado.' : 'Nenhuma câmera encontrada.';
  switch ((error as DOMException).name) {
    case 'NotAllowedError': return `O navegador bloqueou ${what}. Libere no cadeado ao lado do endereço e tente de novo.`;
    case 'NotFoundError': case 'OverconstrainedError': return none;
    case 'NotReadableError': case 'AbortError': return `Outro programa está usando ${what}. Feche e tente de novo.`;
    default: return `Não consegui abrir ${what}.`;
  }
}

function constraints(kind: Kind, deviceId: string): MediaStreamConstraints {
  const chosen = deviceId ? { deviceId: { exact: deviceId } } : {};
  if (kind === 'mic') {
    const { echo, noise, gain } = device.get();
    return { audio: { ...chosen, echoCancellation: echo, noiseSuppression: noise, autoGainControl: gain } };
  }
  const { camQuality } = settings.get();
  const size = camQuality === 'economy' ? { width: { ideal: 640 }, height: { ideal: 360 } }
    : camQuality === 'high' ? { width: { ideal: 1920 }, height: { ideal: 1080 } }
    : isPhone ? { width: { ideal: 960 }, height: { ideal: 540 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
  return { video: { ...chosen, ...size, frameRate: { ideal: 30, max: 30 } } };
}

const generation = { mic: 0, cam: 0 };

async function open(kind: Kind) {
  const turn = ++generation[kind];
  media.set({ [`${kind}Busy`]: true, [`${kind}Error`]: null });
  const chosen = media.get()[`${kind}Id`];
  let track: MediaStreamTrack | null = null;
  let error: string | null = null;
  try {
    if (!navigator.mediaDevices) throw new Error('sem mídia');
    const stream = await navigator.mediaDevices.getUserMedia(constraints(kind, chosen)).catch((e: unknown) => {
      // O aparelho escolhido da última vez não está mais aqui: usa o padrão.
      if (chosen && ['OverconstrainedError', 'NotFoundError'].includes((e as DOMException).name)) {
        media.set({ [`${kind}Id`]: '' });
        return navigator.mediaDevices.getUserMedia(constraints(kind, ''));
      }
      throw e;
    });
    track = stream.getTracks()[0]!;
  } catch (e) {
    error = explain(e, kind);
  }
  if (turn !== generation[kind]) return track?.stop(); // Desligou ou trocou enquanto abria.
  media.get()[kind]?.stop();
  if (track) {
    const opened = track;
    track.onended = () => {
      if (media.get()[kind] !== opened) return;
      toast(kind === 'mic' ? 'O microfone foi desconectado.' : 'A câmera foi desconectada.');
      media.set({ [`${kind}Id`]: '' });
      if (kind === 'mic') void open('mic');
      else closeCam();
    };
  }
  media.set({ [kind]: track, [`${kind}Busy`]: false, [`${kind}Error`]: error, ...(kind === 'cam' && !track ? { camOn: false } : {}) });
  if (kind === 'mic') {
    listen(track);
    buildSend(track);
  }
  await refreshDevices();
}

function closeCam() {
  generation.cam++;
  media.get().cam?.stop();
  media.set({ cam: null, camOn: false, camBusy: false });
}

async function refreshDevices() {
  if (!navigator.mediaDevices) return;
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  // Sem permissão o navegador esconde os nomes: não há o que escolher.
  media.set({ devices: devices.filter((d) => d.deviceId && d.label) });
}
navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshDevices());

// ── O que sai para os outros ────────────────────────────────────────────────

let gainNode: { source: MediaStreamAudioSourceNode; gain: GainNode } | null = null;
let held = false;
let lastOpen = 0;

/** Com volume normal manda uma cópia direta; só passa pelo WebAudio quando há ganho para aplicar. */
function buildSend(track: MediaStreamTrack | null) {
  gainNode?.source.disconnect();
  gainNode = null;
  media.get().send?.stop();
  let send = track?.clone() ?? null;
  const { inputVolume } = device.get();
  if (send && inputVolume !== 1) {
    const context = audioContext();
    const source = context.createMediaStreamSource(new MediaStream([send]));
    const gain = context.createGain();
    gain.gain.value = inputVolume;
    const out = context.createMediaStreamDestination();
    source.connect(gain).connect(out);
    gainNode = { source, gain };
    send = out.stream.getAudioTracks()[0]!;
  }
  media.set({ send });
  gate();
}

function gate(level = 0) {
  const { mic, send, micOn, deaf } = media.get();
  const { inputMode, autoSensitivity, sensitivity } = device.get();
  if (level > sensitivity) lastOpen = Date.now();
  // Em segundo plano o navegador atrasa a medição: melhor deixar aberto do que cortar palavras.
  const open = inputMode === 'talk' ? held : autoSensitivity || document.hidden || Date.now() - lastOpen < 350;
  const live = micOn && !deaf;
  if (mic && mic.enabled !== live) mic.enabled = live;
  if (send) send.enabled = live && open;
}

let before = device.get();
device.subscribe(() => {
  const now = device.get();
  const was = before;
  before = now;
  const { mic } = media.get();
  if (!mic) return;
  if (now.echo !== was.echo || now.noise !== was.noise || now.gain !== was.gain) void open('mic');
  else if (now.inputVolume !== was.inputVolume) {
    if (gainNode && now.inputVolume !== 1) gainNode.gain.gain.value = now.inputVolume;
    else buildSend(mic);
  }
  gate();
});

// ── Quem está falando ───────────────────────────────────────────────────────

let analyser: { node: AnalyserNode; source: MediaStreamAudioSourceNode; timer: ReturnType<typeof setInterval> } | null = null;
const samples = new Float32Array(1024);
const levelListeners = new Set<(level: number) => void>();

export function onLevel(fn: (level: number) => void) {
  levelListeners.add(fn);
  return () => void levelListeners.delete(fn);
}

function listen(track: MediaStreamTrack | null) {
  if (analyser) {
    clearInterval(analyser.timer);
    analyser.source.disconnect();
    analyser = null;
  }
  media.set({ speaking: false });
  if (!track) return;
  const context = audioContext();
  const node = context.createAnalyser();
  node.fftSize = samples.length;
  const source = context.createMediaStreamSource(new MediaStream([track]));
  source.connect(node);
  let lastLoud = 0;
  const timer = setInterval(() => {
    node.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += v * v;
    const level = Math.sqrt(sum / samples.length);
    for (const fn of levelListeners) fn(level);
    gate(level);
    const { inputMode, autoSensitivity, sensitivity } = device.get();
    if (level > (inputMode === 'voice' && !autoSensitivity ? sensitivity : 0.018)) lastLoud = Date.now();
    const { micOn, deaf } = media.get();
    const speaking = micOn && !deaf && (inputMode === 'voice' || held) && Date.now() - lastLoud < 450;
    if (speaking !== media.get().speaking) media.set({ speaking });
  }, 80);
  analyser = { node, source, timer };
}

// ── Ações ───────────────────────────────────────────────────────────────────

export const devices = {
  /** Abre o que a pessoa deixou ligado da última vez. */
  prepare() {
    const s = media.get();
    if (!s.mic && !s.micBusy) void open('mic');
    if (s.camOn && !s.cam && !s.camBusy) void open('cam');
    void refreshDevices();
  },
  toggleMic() {
    const s = media.get();
    if (!s.mic) {
      media.set({ micOn: true, deaf: false });
      if (!s.micBusy) void open('mic');
      return;
    }
    // Estava sem ouvir: ligar o microfone volta a ouvir também.
    const micOn = s.deaf || !s.micOn;
    media.set({ micOn, deaf: false, speaking: false });
    gate();
    ring[micOn ? 'on' : 'off']();
    writeLocal('micOn', micOn);
  },
  toggleDeaf() {
    const deaf = !media.get().deaf;
    media.set({ deaf, speaking: false });
    gate();
    ring[deaf ? 'off' : 'on']();
  },
  /** Tecla de "apertar para falar". */
  hold(on: boolean) {
    if (held === on) return;
    held = on;
    gate();
  },
  /** Fora de chamada não há o que abrir: só guarda como a pessoa quer entrar. */
  presetMic() {
    const s = media.get();
    if (s.mic) return devices.toggleMic();
    const micOn = s.deaf || !s.micOn;
    media.set({ micOn, deaf: false });
    ring[micOn ? 'on' : 'off']();
    writeLocal('micOn', micOn);
  },
  setMic(on: boolean) {
    media.set({ micOn: on });
    gate();
  },
  reopenCam() {
    if (media.get().camOn) void open('cam');
  },
  toggleCam() {
    const s = media.get();
    if (s.camOn) closeCam();
    else {
      media.set({ camOn: true });
      void open('cam');
    }
    writeLocal('camOn', media.get().camOn);
  },
  choose(kind: Kind, id: string) {
    media.set({ [`${kind}Id`]: id });
    writeLocal(`${kind}Id`, id);
    if (kind === 'mic' || media.get().camOn) void open(kind);
  },
  stopAll() {
    generation.mic++;
    generation.cam++;
    const s = media.get();
    s.mic?.stop();
    s.cam?.stop();
    listen(null);
    buildSend(null);
    media.set({ mic: null, cam: null, micBusy: false, camBusy: false });
  },
};
