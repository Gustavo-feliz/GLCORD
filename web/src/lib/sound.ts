import { settings } from './settings.ts';

let context: AudioContext | null = null;

/** Um AudioContext só, criado no primeiro toque (antes disso o navegador não deixa tocar som). */
export function audioContext(): AudioContext {
  context ??= new AudioContext();
  if (context.state !== 'running') void context.resume().catch(() => {});
  return context;
}
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => audioContext(), { capture: true });

function notes(list: [frequency: number, at: number][], loudness: number) {
  const volume = loudness * (settings.get().soundVolume / 0.7);
  if (volume <= 0 || !context || context.state !== 'running') return;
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
