import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { generateCode } from '../../server/calls.ts';
import type { Config } from '../../server/config.ts';
import { iceServers } from '../../server/ice.ts';
import { Limiter } from '../../server/limiter.ts';
import { sniff } from '../../server/sniff.ts';
import { cleanName, isValidName, nameKey, normalizeCode } from '../../shared/constants.ts';

test('código gerado tem o formato certo e nenhum caractere que confunde', () => {
  const codes = Array.from({ length: 2000 }, generateCode);
  for (const code of codes) expect(code).toMatch(/^GL-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{2}$/);
  expect(new Set(codes).size).toBe(2000);
});

test('código aceita jeitos diferentes de digitar', () => {
  for (const raw of ['GL-7K4M-Q2', 'gl7k4mq2', ' 7k4m-q2 ', 'gl 7k4m q2', 'https://x.ts.net/c/GL-7K4M-Q2?a=1']) expect(normalizeCode(raw)).toBe('GL-7K4M-Q2');
  for (const raw of ['', 'GL-7K4M', 'GL-7K4M-Q0', 'GL-7K4M-Q2X']) expect(normalizeCode(raw)).toBeNull();
});

test('nomes', () => {
  expect(nameKey(' José  Luiz ')).toBe('jose luiz');
  for (const ok of ['Bia', 'Zé', 'João Pedro', 'gu_luz', 'a.b-c', '2pac']) expect(isValidName(cleanName(ok)), ok).toBe(true);
  for (const bad of ['a', '', '_x_', 'x'.repeat(21), '<b>oi</b>', 'Аdmin', 'oi\u202Eoi']) expect(isValidName(cleanName(bad)), bad).toBe(false);
});

test('tipo do arquivo vem dos bytes, não do nome', () => {
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc(64)]);
  expect(sniff(pad(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))?.mime).toBe('image/png');
  expect(sniff(pad(Buffer.from('\0\0\0\x20ftypisom')))?.mime).toBe('video/mp4');
  expect(sniff(pad(Buffer.from('\0\0\0\x14ftypqt  ')))?.mime).toBe('video/quicktime');
  expect(sniff(pad(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')))).toBeNull();
  expect(sniff(pad(Buffer.from('<!doctype html><script>')))).toBeNull();
});

test('limite de tentativas', () => {
  const limiter = new Limiter();
  for (let i = 0; i < 3; i++) limiter.hit('x', 3, 60_000);
  expect(() => limiter.hit('x', 3, 60_000)).toThrow(/Muitas tentativas/);
  expect(() => limiter.hit('y', 3, 60_000)).not.toThrow();
  limiter.stop();
});

test('credencial do TURN é temporária e assinada', () => {
  const config = { stunUrls: ['stun:a'], turnUrls: ['turn:b'], turnSecret: 's3' } as Config;
  const [stun, turn] = iceServers(config, 'u1', 1_000_000);
  expect(stun).toEqual({ urls: ['stun:a'] });
  expect(turn!.username).toBe(`${1000 + 43200}:u1`);
  expect(turn!.credential).toBe(createHmac('sha1', 's3').update(turn!.username!).digest('base64'));
});
