import { toast } from '../lib/app.ts';
import { audioContext } from '../lib/sound.ts';
import { createStore, readLocal, writeLocal } from '../lib/store.ts';

type Kind = 'mic' | 'cam';

interface MediaState {
  mic: MediaStreamTrack | null;
  cam: MediaStreamTrack | null;
  micOn: boolean;
  camOn: boolean;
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
  mic: null, cam: null, micBusy: false, camBusy: false, micError: null, camError: null, devices: [], speaking: false,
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
  const device = deviceId ? { deviceId: { exact: deviceId } } : {};
  if (kind === 'mic') return { audio: { ...device, echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
  const size = isPhone ? { width: { ideal: 960 }, height: { ideal: 540 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
  return { video: { ...device, ...size, frameRate: { ideal: 30, max: 30 } } };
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
    if (kind === 'mic') track.enabled = media.get().micOn;
  }
  media.set({ [kind]: track, [`${kind}Busy`]: false, [`${kind}Error`]: error, ...(kind === 'cam' && !track ? { camOn: false } : {}) });
  if (kind === 'mic') listen(track);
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
    if (level > 0.018) lastLoud = Date.now();
    const speaking = media.get().micOn && Date.now() - lastLoud < 450;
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
      media.set({ micOn: true });
      if (!s.micBusy) void open('mic');
      return;
    }
    const micOn = !s.micOn;
    s.mic.enabled = micOn;
    media.set({ micOn, speaking: false });
    writeLocal('micOn', micOn);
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
    media.set({ mic: null, cam: null, micBusy: false, camBusy: false });
  },
};
