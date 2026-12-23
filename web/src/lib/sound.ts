import type { BoardSound } from '../../../shared/constants.ts';
import { settings } from './settings.ts';

let context: AudioContext | null = null;

/** Um AudioContext só, criado no primeiro toque (antes disso o navegador não deixa tocar som). */
export function audioContext(): AudioContext {
  context ??= new AudioContext();
  if (context.state !== 'running') void context.resume().catch(() => {});
  return context;
}
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => audioContext(), { capture: true });

/** Modo streamer: nada do site faz barulho. */
let muted = () => false;
export const muteWhen = (fn: () => boolean) => void (muted = fn);

function notes(list: [frequency: number, at: number][], loudness: number) {
  const volume = loudness * (settings.get().soundVolume / 0.7);
  if (volume <= 0 || muted() || !context || context.state !== 'running') return;
  for (const [frequency, at] of list) {
    const start = context.currentTime + at;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = 'triangle';
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
    osc.connect(gain).connect(context.destination);
    osc.start(start);
    osc.stop(start + 0.3);
  }
}

/** Não perturbe cala toques e mensagens. Quem sabe o status é o app.ts, que avisa aqui. */
let quiet = () => false;
export const quietWhen = (fn: () => boolean) => void (quiet = fn);

let timer: ReturnType<typeof setInterval> | undefined;
const chime = () => notes([[587, 0], [880, 0.14], [587, 0.42], [880, 0.56]], 0.22);

export const ring = {
  start() {
    ring.stop();
    if (!settings.get().soundRing || quiet()) return;
    chime();
    let left = 5;
    timer = setInterval(() => (--left > 0 ? chime() : ring.stop()), 2400);
  },
  stop: () => clearInterval(timer),
  once: () => settings.get().soundRing && !quiet() && notes([[587, 0], [880, 0.14]], 0.18),
  joined: () => settings.get().soundJoin && notes([[440, 0], [660, 0.09]], 0.07),
  left: () => settings.get().soundJoin && notes([[440, 0], [330, 0.09]], 0.07),
  message: () => settings.get().soundMessage && !quiet() && notes([[784, 0], [1047, 0.07]], 0.08),
  on: () => settings.get().soundToggle && notes([[523, 0], [698, 0.06]], 0.06),
  off: () => settings.get().soundToggle && notes([[523, 0], [392, 0.06]], 0.06),
  test: () => (audioContext(), chime()),
};

// ── Painel de sons da chamada: tudo desenhado aqui, sem arquivo nenhum ──────

type Draw = (c: AudioContext, out: GainNode, t: number) => void;

function tone(c: AudioContext, out: GainNode, t: number, { type = 'triangle', from, to = from, length, volume = 0.5 }: { type?: OscillatorType; from: number; to?: number; length: number; volume?: number }) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + length);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.012);
  gain.gain.setValueAtTime(volume, t + Math.max(0.013, length - 0.09));
  gain.gain.linearRampToValueAtTime(0, t + length);
  osc.connect(gain).connect(out);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

let hiss: AudioBuffer | null = null;
function noise(c: AudioContext, out: GainNode, t: number, { frequency, length, volume = 0.5, q = 0.8 }: { frequency: number; length: number; volume?: number; q?: number }) {
  if (!hiss) {
    hiss = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const source = c.createBufferSource();
  const filter = c.createBiquadFilter();
  const gain = c.createGain();
  source.buffer = hiss;
  source.loop = true;
  filter.type = 'bandpass';
  filter.frequency.value = frequency;
  filter.Q.value = q;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  source.connect(filter).connect(gain).connect(out);
  source.start(t, Math.random() * 0.5, length + 0.02);
}

const BOARD_SOUNDS: Record<BoardSound, Draw> = {
  palmas: (c, out, t) => {
    for (let i = 0; i < 90; i++) noise(c, out, t + Math.random() * 1.9, { frequency: 900 + Math.random() * 1400, length: 0.05 + Math.random() * 0.04, volume: 0.35 * (1 - i / 140), q: 1.4 });
  },
  buzina: (c, out, t) => {
    for (const at of [0, 0.24]) for (const f of [349, 440]) tone(c, out, t + at, { type: 'sawtooth', from: f, length: at ? 0.65 : 0.17, volume: 0.2 });
  },
  tambor: (c, out, t) => {
    for (const [at, f] of [[0, 200], [0.16, 150]] as const) (tone(c, out, t + at, { type: 'sine', from: f, to: 55, length: 0.2, volume: 0.9 }), noise(c, out, t + at, { frequency: 1800, length: 0.09, volume: 0.35 }));
    noise(c, out, t + 0.42, { frequency: 7500, length: 0.75, volume: 0.6, q: 0.5 });
  },
  grilo: (c, out, t) => {
    for (const at of [0, 0.55, 1.1]) for (let i = 0; i < 4; i++) tone(c, out, t + at + i * 0.055, { type: 'sine', from: 4300, to: 4600, length: 0.04, volume: 0.22 });
  },
  vitoria: (c, out, t) => {
    for (const [f, at, length] of [[523, 0, 0.14], [659, 0.14, 0.14], [784, 0.28, 0.14], [1047, 0.42, 0.6], [784, 0.42, 0.6], [659, 0.42, 0.6]] as const) tone(c, out, t + at, { type: 'square', from: f, length, volume: 0.13 });
  },
  derrota: (c, out, t) => {
    for (const [f, at, length] of [[392, 0, 0.28], [370, 0.3, 0.28], [349, 0.6, 0.28]] as const) tone(c, out, t + at, { type: 'sawtooth', from: f, length, volume: 0.2 });
    tone(c, out, t + 0.9, { type: 'sawtooth', from: 330, to: 233, length: 0.9, volume: 0.2 });
  },
  suspense: (c, out, t) => {
    for (const f of [98, 104, 147]) tone(c, out, t, { type: 'sawtooth', from: f, to: f * 1.06, length: 1.9, volume: 0.16 });
    noise(c, out, t, { frequency: 120, length: 1.6, volume: 0.5 });
  },
  sino: (c, out, t) => {
    for (const [ratio, volume] of [[1, 0.4], [2.01, 0.22], [2.98, 0.14], [4.2, 0.07]] as const) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.frequency.value = 660 * ratio;
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.8 / Math.sqrt(ratio));
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 1.9);
    }
  },
};

export function playBoard(name: BoardSound) {
  const { board, boardVolume } = settings.get();
  if (!board || boardVolume <= 0 || muted() || !context || context.state !== 'running') return;
  const out = context.createGain();
  out.gain.value = boardVolume * 0.7;
  out.connect(context.destination);
  BOARD_SOUNDS[name](context, out, context.currentTime + 0.02);
  setTimeout(() => out.disconnect(), 3000);
}
