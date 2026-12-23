import type { ScreenMode } from '../../../shared/types.ts';

export interface SendPlan {
  mic: { maxBitrate: number };
  screenAudio: { maxBitrate: number };
  cam: { maxBitrate: number; maxFramerate: number; height: number };
  screen: { maxBitrate: number; maxFramerate: number };
}

const pick = (table: [upTo: number, value: number][], n: number) => table.find(([upTo]) => n <= upTo)?.[1] ?? table.at(-1)![1];

/**
 * Em P2P cada pessoa a mais é uma cópia a mais saindo da internet de quem envia.
 * Os valores são o teto POR PESSOA; o navegador ainda reduz sozinho se a rede não der conta.
 */
export function planSend(input: { others: number; viewers: number; someoneSharing: boolean; mode: ScreenMode | null; quality?: 'economy' | 'auto' | 'high'; relayed?: boolean }): SendPlan {
  const { others, viewers, someoneSharing, mode } = input;
  let cam = pick([[1, 1_500_000], [2, 900_000], [3, 600_000], [5, 350_000], [7, 220_000]], others);
  let height = pick([[1, 720], [3, 540], [5, 360], [7, 240]], others);
  let maxFramerate = others <= 3 ? 30 : 24;
  if (input.quality === 'high') {
    cam = Math.min(4_000_000, cam * 2.5);
    height = Math.min(1080, height * 1.5);
  } else if (input.quality === 'economy') {
    cam = Math.min(cam, 200_000);
    height = Math.min(height, 360);
    maxFramerate = 15;
  }
  if (someoneSharing) {
    // Com tela no ar a câmera vira miniatura: não precisa de mais do que isso.
    cam = Math.min(cam, others <= 2 ? 300_000 : 150_000);
    height = Math.min(height, others <= 2 ? 360 : 240);
    maxFramerate = 15;
  }
  const screen = mode === 'motion'
    ? { maxBitrate: pick([[1, 6_000_000], [2, 4_000_000], [4, 2_500_000], [7, 1_500_000]], viewers), maxFramerate: 30 }
    : { maxBitrate: pick([[1, 3_000_000], [2, 2_200_000], [4, 1_500_000], [7, 1_000_000]], viewers), maxFramerate: 15 };
  if (input.relayed) {
    // Passa pelo servidor do site: a banda dele é paga e dividida entre todos.
    cam = Math.min(cam, 500_000);
    height = Math.min(height, 480);
    screen.maxBitrate = Math.min(screen.maxBitrate, 1_800_000);
  }
  return { mic: { maxBitrate: 40_000 }, screenAudio: { maxBitrate: 128_000 }, cam: { maxBitrate: cam, maxFramerate, height }, screen };
}
