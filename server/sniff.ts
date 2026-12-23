import type { FileKind } from '../shared/types.ts';

export interface FileType {
  mime: string;
  kind: FileKind;
}

const image = (type: string): FileType => ({ mime: `image/${type}`, kind: 'image' });
const video = (type: string): FileType => ({ mime: `video/${type}`, kind: 'video' });
const audio = (type: string): FileType => ({ mime: `audio/${type}`, kind: 'audio' });

/** Descobre o tipo pelos primeiros bytes. O nome e o tipo que o navegador diz não valem nada aqui. */
export function sniff(head: Buffer): FileType | null {
  const ascii = (from: number, to: number) => head.toString('latin1', from, to);
  if (head.length < 12) return null;
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return image('jpeg');
  if (head.readUInt32BE(0) === 0x89504e47 && head.readUInt32BE(4) === 0x0d0a1a0a) return image('png');
  if (/^GIF8[79]a/.test(ascii(0, 6))) return image('gif');
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return image('webp');
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return audio('wav');
  if (ascii(0, 4) === 'fLaC') return audio('flac');
  if (ascii(0, 4) === 'OggS') return audio('ogg');
  if (ascii(0, 3) === 'ID3') return audio('mpeg');
  // Quadro MPEG sem etiqueta: camada 3 com taxas válidas, ou AAC solto (ADTS).
  if (head[0] === 0xff && (head[1]! & 0xf6) === 0xf0) return audio('aac');
  if (head[0] === 0xff && (head[1]! & 0xe6) === 0xe2 && head[2]! >> 4 !== 15 && head[2]! >> 4 !== 0 && (head[2]! & 0x0c) !== 0x0c) return audio('mpeg');
  if (head.readUInt32BE(0) === 0x1a45dfa3) return ascii(0, head.length).includes('webm') ? video('webm') : null;
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (brand === 'avif' || brand === 'avis') return image('avif');
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return null;
    if (/^M4[AB] /.test(brand)) return audio('mp4');
    if (brand === 'M4P ') return null;
    return brand === 'qt  ' ? video('quicktime') : video('mp4');
  }
  return null;
}
