/** Limite de cada arquivo do chat. Dá para trocar pelo .env (MAX_UPLOAD_MB). */
export const MAX_UPLOAD_MB = 500;
export const CHUNK_BYTES = 8 * 1024 * 1024;
export const MAX_PEERS = 8;
export const MAX_MESSAGE_CHARS = 4000;
/** Aparecem primeiro no menu da mensagem. */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
export const MAX_REACTION_KINDS = 20;

/** Permissões dos cargos. O dono do servidor tem todas. */
export const PERMS = { server: 1, channels: 2, members: 4, messages: 8, invite: 16 } as const;
export const ALL_PERMS = 31;
export const DEFAULT_PERMS = PERMS.invite;

/** Painel de sons da chamada. */
export const BOARD = ['palmas', 'buzina', 'tambor', 'grilo', 'vitoria', 'derrota', 'suspense', 'sino'] as const;
export type BoardSound = (typeof BOARD)[number];
export const MAX_TRACKS = 100;

/** O código do vídeo, de qualquer jeito que o YouTube escreve o link. null = não é um vídeo do YouTube. */
export function youtubeId(raw: string): string | null {
  const text = raw.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const id = host === 'youtu.be' ? url.pathname.split('/')[1]
    : host === 'youtube.com' || host === 'youtube-nocookie.com' ? (url.searchParams.get('v') ?? /^\/(?:shorts|live|embed|v)\/([^/]+)/.exec(url.pathname)?.[1])
    : undefined;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export const EMOJI_NAME = /^[a-z0-9_]{2,24}$/;
export const MAX_EMOJIS = 60;

export const COLORS = ['#fa5442', '#f2913d', '#e8c547', '#8fbf5a', '#4fb39a', '#5aa9d6', '#8a8ff0', '#c97fd8', '#ef7fa6', '#b9a58c'];
export const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export const NAME_RULE = 'Use de 2 a 20 letras ou números. Pode ter espaço, ponto, hífen e _ no meio.';
const NAME_PATTERN = /^[\p{Script=Latin}\p{Nd}](?:[\p{Script=Latin}\p{Nd}\p{M} ._-]*[\p{Script=Latin}\p{Nd}\p{M}])$/u;

export function cleanName(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function isValidName(name: string): boolean {
  const length = [...name].length;
  return length >= 2 && length <= 20 && NAME_PATTERN.test(name);
}

/** "José", "jose" e "JOSE" são o mesmo nome. */
export function nameKey(name: string): string {
  return cleanName(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Sem 0/O, 1/I/L. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Aceita "gl7k4mq2", "GL-7K4M-Q2", "7k4m q2" ou o link inteiro. Devolve o código no formato certo ou null. */
export function normalizeCode(raw: string): string | null {
  return readCode(raw, 'GL', /\/c\/([^/?#\s]+)/i, true);
}

/** Convite de servidor: SV-7K4M-Q2 ou o link /convite/SV-7K4M-Q2. */
export function normalizeServerCode(raw: string): string | null {
  return readCode(raw, 'SV', /\/convite\/([^/?#\s]+)/i, false);
}

function readCode(raw: string, prefix: string, link: RegExp, bare: boolean): string | null {
  let chars = (link.exec(raw)?.[1] ?? raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (chars.length === 8 && chars.startsWith(prefix)) chars = chars.slice(2);
  else if (!bare) return null;
  if (chars.length !== 6 || [...chars].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return `${prefix}-${chars.slice(0, 4)}-${chars.slice(4)}`;
}
