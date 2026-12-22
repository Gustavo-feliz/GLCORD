import { expect, test } from 'vitest';
import { planSend } from '../../web/src/call/bitrate.ts';

const total = (others: number, viewers: number, mode: 'text' | 'motion' | null) => {
  const p = planSend({ others, viewers, someoneSharing: mode !== null, mode });
  return others * (p.cam.maxBitrate + p.mic.maxBitrate) + (mode ? viewers * p.screen.maxBitrate : 0);
};

test('quanto mais gente, menos banda por pessoa', () => {
  for (let n = 1; n < 7; n++) {
    const [a, b] = [n, n + 1].map((others) => planSend({ others, viewers: others, someoneSharing: false, mode: 'motion' })) as [ReturnType<typeof planSend>, ReturnType<typeof planSend>];
    expect(b.cam.maxBitrate).toBeLessThanOrEqual(a.cam.maxBitrate);
    expect(b.screen.maxBitrate).toBeLessThanOrEqual(a.screen.maxBitrate);
  }
  expect(total(7, 7, null)).toBeLessThan(2_500_000);
  expect(total(7, 7, 'motion')).toBeLessThan(12_500_000);
});

test('com tela no ar a câmera encolhe e a voz não muda', () => {
  const off = planSend({ others: 2, viewers: 2, someoneSharing: false, mode: null });
  const on = planSend({ others: 2, viewers: 2, someoneSharing: true, mode: 'text' });
  expect(on.cam.maxBitrate).toBeLessThan(off.cam.maxBitrate / 2);
  expect(on.cam.height).toBeLessThan(off.cam.height);
  expect(on.mic).toEqual(off.mic);
  expect(on.screen.maxFramerate).toBe(15);
  expect(planSend({ others: 2, viewers: 2, someoneSharing: true, mode: 'motion' }).screen.maxFramerate).toBe(30);
});
