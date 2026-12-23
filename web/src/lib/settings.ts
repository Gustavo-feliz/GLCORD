import { COLORS } from '../../../shared/constants.ts';
import { api } from './api.ts';
import { createStore, readLocal, writeLocal } from './store.ts';

export const THEMES = [
  { id: 'grafite', name: 'Grafite', bg: '#2b2c31', ink: '#f2f2f4' },
  { id: 'noite', name: 'Noite', bg: '#1b1c20', ink: '#ededf0' },
  { id: 'tinta', name: 'Tinta', bg: '#121110', ink: '#f3f0ea' },
  { id: 'breu', name: 'Breu', bg: '#000000', ink: '#eceae6' },
  { id: 'mar', name: 'Mar', bg: '#0f1a1c', ink: '#e6efec' },
  { id: 'musgo', name: 'Musgo', bg: '#14180f', ink: '#edf0e2' },
  { id: 'vinho', name: 'Vinho', bg: '#1c1012', ink: '#f5e9e6' },
  { id: 'cafe', name: 'Café', bg: '#1d1712', ink: '#f4eadb' },
  { id: 'claro', name: 'Claro', bg: '#fbfbfc', ink: '#1d1e22' },
  { id: 'papel', name: 'Papel', bg: '#f3f0ea', ink: '#121110' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

export const ACTIONS = {
  mic: 'Ligar e desligar o microfone',
  deaf: 'Parar de ouvir todo mundo',
  cam: 'Ligar e desligar a câmera',
  share: 'Compartilhar ou parar a tela',
  chat: 'Abrir e fechar o chat da chamada',
  leave: 'Sair da chamada',
  search: 'Ir para uma conversa ou canal',
  settings: 'Abrir as configurações',
  talk: 'Apertar para falar',
} as const;
export type Action = keyof typeof ACTIONS;

/** Vão com a conta para qualquer aparelho. */
export interface Settings {
  /** Versão do visual: quem estava no tema antigo de fábrica passa para o novo. */
  look: number;
  theme: ThemeId;
  followSystem: boolean;
  corners: 'square' | 'soft' | 'round';
  chatSize: number;
  hour24: boolean;
  nameColors: 'name' | 'dot' | 'none';
  bigEmoji: boolean;
  faces: boolean;
  spoilers: 'click' | 'always';
  spellcheck: boolean;
  hideBlocked: boolean;
  speak: 'off' | 'current' | 'all';
  speakRate: number;
  titleBadge: boolean;
  board: boolean;
  boardVolume: number;
  floatEmoji: boolean;
  streamer: boolean;
  streamerAuto: boolean;
  streamerCodes: boolean;
  streamerSounds: boolean;
  streamerNotify: boolean;
  developer: boolean;
  accent: string;
  scale: number;
  density: 'normal' | 'compact';
  motion: 'system' | 'reduce' | 'full';
  contrast: boolean;
  underline: boolean;
  enterSends: boolean;
  showTyping: boolean;
  mediaPreview: boolean;
  desktopNotify: boolean;
  notifyPreview: boolean;
  soundMessage: boolean;
  soundRing: boolean;
  soundJoin: boolean;
  soundToggle: boolean;
  soundVolume: number;
  mutedRooms: string[];
  mirror: boolean;
  camQuality: 'economy' | 'auto' | 'high';
  joinMuted: boolean;
  keys: Record<Action, string>;
}

/** Só deste aparelho: dependem do microfone, da caixa de som e do teclado daqui. */
export interface DeviceSettings {
  inputVolume: number;
  outputVolume: number;
  speakerId: string;
  inputMode: 'voice' | 'talk';
  autoSensitivity: boolean;
  sensitivity: number;
  echo: boolean;
  noise: boolean;
  gain: boolean;
  /** Quanto o som dos outros abaixa quando alguém fala. 0 = nada. */
  duck: number;
  /** Passa toda chamada pelo repetidor do site, sem tentar conexão direta. */
  alwaysRelay: boolean;
}

const defaults: Settings = {
  look: 3, theme: 'grafite', followSystem: false, corners: 'soft', chatSize: 100, hour24: true, nameColors: 'name', bigEmoji: true, faces: true, spoilers: 'click', spellcheck: true, hideBlocked: true,
  speak: 'off', speakRate: 1.1, titleBadge: true, board: true, boardVolume: 0.6, floatEmoji: true,
  streamer: false, streamerAuto: false, streamerCodes: true, streamerSounds: true, streamerNotify: true, developer: false,
  accent: COLORS[0]!, scale: 100, density: 'normal', motion: 'system', contrast: false, underline: false,
  enterSends: true, showTyping: true, mediaPreview: true,
  desktopNotify: false, notifyPreview: true, soundMessage: true, soundRing: true, soundJoin: true, soundToggle: true, soundVolume: 0.7, mutedRooms: [],
  mirror: true, camQuality: 'auto', joinMuted: false,
  keys: { mic: 'KeyM', deaf: 'KeyD', cam: 'KeyV', share: '', chat: '', leave: '', search: 'Ctrl+KeyK', settings: 'Ctrl+Comma', talk: 'Space' },
};
const deviceDefaults: DeviceSettings = {
  inputVolume: 1, outputVolume: 1, speakerId: '', inputMode: 'voice', autoSensitivity: true, sensitivity: 0.03, echo: true, noise: true, gain: true, duck: 0, alwaysRelay: false,
};

/** Aproveita só o que tem o tipo certo; o resto volta ao padrão. */
function complete<T extends object>(base: T, saved: unknown): T {
  const from = { ...(saved && typeof saved === 'object' ? saved : {}) } as Record<string, unknown>;
  if ('look' in base && from.look !== 3 && from.theme === 'tinta') delete from.theme;
  if ('look' in base) delete from.look;
  const out = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(base)) {
    const next = from[key];
    if (Array.isArray(value) ? Array.isArray(next) : typeof next === typeof value) out[key] = value && typeof value === 'object' && !Array.isArray(value) ? complete(value, next) : next;
  }
  return out as T;
}

export const settings = createStore<Settings>(complete(defaults, readLocal('settings', {})));
export const device = createStore<DeviceSettings>(complete(deviceDefaults, readLocal('device', {})));

let timer: ReturnType<typeof setTimeout> | undefined;
export function setSettings(patch: Partial<Settings>) {
  settings.set(patch);
  writeLocal('settings', settings.get());
  clearTimeout(timer);
  timer = setTimeout(() => {
    // Falhou agora? A próxima mudança manda tudo de novo, e aqui já está guardado.
    api('PUT', '/api/me/settings', settings.get()).catch(() => {});
  }, 600);
}
export function setDevice(patch: Partial<DeviceSettings>) {
  device.set(patch);
  writeLocal('device', device.get());
}
export function loadSettings(saved: Record<string, unknown>) {
  if (Object.keys(saved).length === 0) return;
  settings.set(complete(defaults, saved));
  writeLocal('settings', settings.get());
}
export const resetKeys = () => setSettings({ keys: defaults.keys });
export const resetAll = () => (setSettings(defaults), setDevice(deviceDefaults));
export const exportSettings = () => JSON.stringify({ glcord: 3, settings: settings.get(), device: device.get() }, null, 2);
export function importSettings(text: string) {
  let data: { glcord?: number; settings?: unknown; device?: unknown } = {};
  try {
    data = JSON.parse(text);
  } catch {
    // Cai no erro abaixo, com uma frase que dá para entender.
  }
  if (!data?.glcord) throw new Error('Esse arquivo não é de configurações do GLCORD.');
  setSettings(complete(defaults, data.settings));
  setDevice(complete(deviceDefaults, data.device));
}

// ── Aparência ───────────────────────────────────────────────────────────────

const systemLight = matchMedia('(prefers-color-scheme: light)');
const systemReduces = matchMedia('(prefers-reduced-motion: reduce)');
export const reducesMotion = () => {
  const { motion } = settings.get();
  return motion === 'reduce' || (motion === 'system' && systemReduces.matches);
};

const mix = (a: string, b: string, amount: number) => {
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * amount).toString(16).padStart(2, '0')).join('')}`;
};

export function applyLook() {
  const { accent, scale, density, contrast, underline, corners, chatSize, followSystem } = settings.get();
  const theme = followSystem && systemLight.matches ? 'claro' : settings.get().theme;
  const { bg, ink } = THEMES.find((t) => t.id === theme) ?? THEMES[0];
  const light = theme === 'papel' || theme === 'claro';
  // Fundo claro o bastante: as laterais descem de tom. Fundo quase preto: elas sobem, senão somem.
  const deep = !light && parseInt(bg.slice(1, 3), 16) < 0x18;
  const [side, rail] = light ? [mix(bg, ink, 0.045), mix(bg, ink, 0.1)] : deep ? [mix(bg, ink, 0.045), bg] : [mix(bg, '#000000', 0.2), mix(bg, '#000000', 0.38)];
  const root = document.documentElement;
  const steps = { s1: 0.045, s2: 0.09, linha: contrast ? 0.34 : 0.15, borda: contrast ? 0.6 : 0.26, suave: contrast ? 0.9 : 0.72, fraco: contrast ? 0.78 : 0.57 };
  const colors = { tinta: bg, lado: side, trilho: rail, campo: light ? '#ffffff' : mix(bg, ink, 0.06), papel: ink, coral: accent, ...Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, mix(bg, ink, v)])) };
  for (const [name, value] of Object.entries(colors)) root.style.setProperty(`--color-${name}`, value);
  root.style.colorScheme = light ? 'light' : 'dark';
  for (const [i, name] of ['sm', 'md', 'lg'].entries()) root.style.setProperty(`--radius-${name}`, `${{ square: [2, 3, 4], soft: [5, 8, 12], round: [9, 14, 20] }[corners][i]}px`);
  root.style.setProperty('--chat', `${chatSize / 100}rem`);
  root.style.fontSize = `${(16 * scale) / 100}px`;
  root.dataset.density = density;
  root.toggleAttribute('data-underline', underline);
  root.toggleAttribute('data-still', reducesMotion());
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  dispatchEvent(new Event('glcord:look'));
}
settings.subscribe(applyLook);
systemReduces.addEventListener('change', applyLook);
systemLight.addEventListener('change', applyLook);
applyLook();

// ── Atalhos ─────────────────────────────────────────────────────────────────

const MODIFIERS = /^(Control|Shift|Alt|Meta)(Left|Right)$/;
export function comboOf(e: KeyboardEvent): string | null {
  if (MODIFIERS.test(e.code) || !e.code) return null;
  return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', e.code].filter(Boolean).join('+');
}
const NAMES: Record<string, string> = {
  Space: 'Espaço', Comma: ',', Period: '.', Slash: ';', Semicolon: 'Ç', Backquote: "'", Minus: '-', Equal: '=', BracketLeft: '´', BracketRight: '[', Enter: 'Enter',
  ArrowUp: 'Seta para cima', ArrowDown: 'Seta para baixo', ArrowLeft: 'Seta para a esquerda', ArrowRight: 'Seta para a direita', Tab: 'Tab', Backspace: 'Backspace',
};
export const comboText = (combo: string) =>
  combo.split('+').map((k) => NAMES[k] ?? k.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ')).join(' + ');
