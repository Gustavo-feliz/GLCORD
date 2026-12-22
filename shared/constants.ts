/** Limite de cada arquivo do chat. Dá para trocar pelo .env (MAX_UPLOAD_MB). */
export const MAX_UPLOAD_MB = 500;
export const CHUNK_BYTES = 8 * 1024 * 1024;
export const MAX_PEERS = 8;
export const MAX_MESSAGE_CHARS = 4000;
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'] as const;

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
  const fromLink = /\/c\/([^/?#\s]+)/i.exec(raw)?.[1];
  let chars = (fromLink ?? raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (chars.length === 8 && chars.startsWith('GL')) chars = chars.slice(2);
  if (chars.length !== 6 || [...chars].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return `GL-${chars.slice(0, 4)}-${chars.slice(4)}`;
}
