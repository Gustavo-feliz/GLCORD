let context: AudioContext | null = null;

/** Um AudioContext só, criado no primeiro toque (antes disso o navegador não deixa tocar som). */
export function audioContext(): AudioContext {
  context ??= new AudioContext();
  if (context.state === 'suspended') void context.resume().catch(() => {});
  return context;
}
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => audioContext(), { capture: true });

function notes(list: [frequency: number, at: number][], volume: number) {
  if (!context || context.state !== 'running') return;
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

let timer: ReturnType<typeof setInterval> | undefined;
const chime = () => notes([[587, 0], [880, 0.14], [587, 0.42], [880, 0.56]], 0.22);

export const ring = {
  start() {
    ring.stop();
    chime();
    let left = 5;
    timer = setInterval(() => (--left > 0 ? chime() : ring.stop()), 2400);
  },
  stop: () => clearInterval(timer),
  once: () => notes([[587, 0], [880, 0.14]], 0.18),
  joined: () => notes([[440, 0], [660, 0.09]], 0.07),
  left: () => notes([[440, 0], [330, 0.09]], 0.07),
};
