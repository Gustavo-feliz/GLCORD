import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Person, Server } from './kit.ts';

const server = new Server(3218, { NODE_OPTIONS: `--import ${path.resolve('tests/e2e/falso/youtube.mjs')}` });
const tmp = path.resolve('tests/e2e/.tmp');
const prints = path.join(tmp, 'prints');
let ana: Person, bia: Person, cel: Person, code = '';

/** Player de mentira com a mesma interface do oficial. O tempo anda sozinho e o que foi pedido fica anotado. */
const FAKE_API = `(() => {
  window.yt = [];
  window.YT = { Player: class {
    constructor(el, { events }) {
      Object.assign(this, { el, events, state: -1, base: Number(new URL(el.src).searchParams.get('start')), at: Date.now(), level: 100, muted: false, seeks: 0 });
      window.yt.push(this);
      setTimeout(() => { events.onReady({}); if (new URL(el.src).searchParams.get('autoplay') === '1') this.playVideo(); }, 300);
    }
    set(state) { this.base = this.getCurrentTime(); this.at = Date.now(); this.state = state; this.events.onStateChange({ data: state }); }
    getCurrentTime() { return this.base + (this.state === 1 ? (Date.now() - this.at) / 1000 : 0); }
    getDuration() { return this.state === -1 && !this.seeks ? 0 : 200; }
    getPlayerState() { return this.state; }
    playVideo() { if (this.state !== 1) this.set(1); }
    pauseVideo() { if (this.state !== 2) this.set(2); }
    seekTo(to) { this.seeks++; this.base = to; this.at = Date.now(); }
    setVolume(v) { this.level = v; } mute() { this.muted = true; } unMute() { this.muted = false; }
    destroy() {}
  } };
  window.onYouTubeIframeAPIReady();
})()`;

async function person(name: string, options: Parameters<typeof Person.open>[2] = {}) {
  const p = await Person.open(name, server.url, options);
  await p.context.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_API }));
  await p.context.route('https://www.youtube-nocookie.com/embed/**', (r) => r.fulfill({ contentType: 'text/html', body: '<body style="margin:0;background:#1d4a57;color:#fff;font:600 20px sans-serif;display:grid;place-items:center;height:100vh">vídeo</body>' }));
  await p.context.route('https://i.ytimg.com/**', (r) => r.fulfill({ path: path.join(tmp, 'foto.png') }));
  return p;
}

test.describe.configure({ mode: 'serial' });
test.setTimeout(90_000);
test.beforeAll(async () => {
  await server.start();
  for (const [name, seconds] of [['curta', 5], ['longa', 60]] as const) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=330:duration=${seconds}`, '-b:a', '64k', path.join(tmp, `${name}.mp3`)]);
  }
  [ana, bia] = [await person('Ana Luz'), await person('Bia')];
  await ana.page.getByRole('button', { name: 'Criar chamada' }).click();
  code = await ana.code();
  await ana.join();
  await bia.enter(code);
  await expect(ana.tile('Bia')).toHaveAttribute('data-status', 'connected');
});
test.afterAll(async () => {
  await Promise.all([ana, bia, cel].map((p) => p?.close()));
  await server.stop();
});

const btn = (p: Person, name: string | RegExp) => p.page.getByRole('button', { name, exact: true });
const dialog = (p: Person) => p.page.getByRole('dialog', { name: 'Música' });
const box = (p: Person) => p.page.getByRole('textbox', { name: 'Mensagem' });
const command = async (p: Person, text: string) => {
  await box(p).fill(text);
  await box(p).press('Enter');
  await expect(box(p)).toHaveValue('');
};
const audio = (p: Person) => p.page.evaluate(() => {
  const el = document.querySelector<HTMLAudioElement>('audio[data-musica]');
  return el && { title: el.dataset.musica, time: el.currentTime, paused: el.paused, volume: el.volume, muted: el.muted };
});
const yt = (p: Person) => p.page.evaluate(() => {
  const player = (window as any).yt?.at(-1);
  return player && { time: player.getCurrentTime(), state: player.state, level: player.level, muted: player.muted };
});

/** O player está exatamente em cima do espaço reservado, com o tamanho que o YouTube exige. */
const inPlace = async (p: Person, where: 'stage' | 'dock') => {
  await expect.poll(async () => {
    const [frame, slot] = await Promise.all([p.page.locator('.musica-moldura').boundingBox(), p.page.locator(`[data-musica-lugar="${where}"]:visible`).boundingBox({ timeout: 500 }).catch(() => null)]);
    return Boolean(frame && slot && Math.min(frame.width, frame.height) >= 200 && Math.abs(frame.x - slot.x) < 1 && Math.abs(frame.y - slot.y) < 1 && Math.abs(frame.width - slot.width) < 1);
  }).toBe(true);
};

test('arquivo toca para os dois, no mesmo ponto, e a próxima entra sozinha', async () => {
  await btn(ana, 'Música').click();
  await expect(dialog(ana).getByText('nada tocando')).toBeVisible();
  await ana.page.getByLabel('Arquivo de música').setInputFiles([path.join(tmp, 'curta.mp3'), path.join(tmp, 'longa.mp3')]);
  await expect(bia.page.getByText('Ana Luz colocou curta.')).toBeVisible();
  for (const p of [ana, bia]) await expect.poll(async () => (await audio(p))?.time ?? 0).toBeGreaterThan(1);
  const [a, b] = await Promise.all([audio(ana), audio(bia)]);
  expect(Math.abs(a!.time - b!.time)).toBeLessThan(0.8);
  expect([a!.paused, a!.muted, a!.title]).toEqual([false, false, 'curta']);
  for (const p of [ana, bia]) await expect.poll(async () => (await audio(p))?.title, { timeout: 12_000 }).toBe('longa');
  await expect(dialog(ana).getByText('longa', { exact: true })).toBeVisible();
});

test('pausar, avançar e volume: para todos o que é de todos, só meu o que é meu', async () => {
  await dialog(ana).getByRole('button', { name: 'Pausar música' }).click();
  for (const p of [ana, bia]) await expect.poll(async () => (await audio(p))?.paused).toBe(true);
  const bar = dialog(ana).getByRole('slider', { name: 'Ponto da música' });
  await bar.focus();
  for (let i = 0; i < 3; i++) await bar.press('PageUp');
  await dialog(ana).getByRole('button', { name: 'Tocar música' }).click();
  await expect.poll(async () => (await audio(bia))?.time ?? 0).toBeGreaterThan(12);
  await expect.poll(async () => Math.abs(((await audio(ana))?.time ?? 0) - ((await audio(bia))?.time ?? 99))).toBeLessThan(0.8);

  await btn(ana, 'Fechar').click();
  await command(ana, '/volume 20');
  await expect.poll(async () => (await audio(ana))?.volume).toBeCloseTo(0.2);
  expect((await audio(bia))?.volume).toBeCloseTo(0.5);
  await btn(bia, 'Parar de ouvir').click();
  await expect.poll(async () => (await audio(bia))?.muted).toBe(true);
  await btn(bia, 'Voltar a ouvir').click();
  await expect.poll(async () => (await audio(bia))?.muted).toBe(false);
  // Comando não vira mensagem.
  await expect(ana.page.locator('article')).toHaveCount(0);
});

test('YouTube por comando: player à vista nos dois, junto, e a voz continua', async () => {
  await command(bia, '/parar');
  await expect(ana.page.locator('[data-musica]')).toHaveCount(0);
  await box(bia).fill('/to');
  await expect(bia.page.getByRole('option', { name: /\/tocar/ })).toBeVisible();
  await box(bia).press('Enter');
  await expect(box(bia)).toHaveValue('/tocar ');
  await box(bia).pressSequentially('https://youtu.be/primeiro__1');
  await box(bia).press('Enter');
  await expect(ana.page.getByText('Bia colocou Clipe primeiro.')).toBeVisible();
  for (const p of [ana, bia]) await expect.poll(async () => (await yt(p))?.state).toBe(1);
  const [a, b] = await Promise.all([yt(ana), yt(bia)]);
  expect(Math.abs(a!.time - b!.time)).toBeLessThan(1.6);
  // Tamanho mínimo que o YouTube exige. Com o chat aberto o quadro fica pequeno e o player vai para a lateral; fechado, cabe na chamada.
  await inPlace(ana, 'dock');
  await btn(ana, 'Fechar chat').click();
  await inPlace(ana, 'stage');
  await ana.page.screenshot({ path: `${prints}/mus1-chamada-1440.png` });
  await btn(ana, 'Chat').click();
  await inPlace(ana, 'dock');
  await ana.page.screenshot({ path: `${prints}/mus1b-chat-1440.png` });
  await ana.hears(1);
  await bia.hears(1);

  await command(ana, '/tocar https://www.youtube.com/watch?v=proibido__1');
  await expect(ana.page.getByText('O dono desse vídeo não deixa tocar fora do YouTube.', { exact: false })).toBeVisible();
  await command(ana, '/tocar https://youtu.be/segundo___1');
  await btn(ana, 'Música').click();
  await expect(dialog(ana).getByText('A seguir, 1')).toBeVisible();
  await ana.page.screenshot({ path: `${prints}/mus2-painel-1440.png` });
  await btn(ana, 'Fechar').click();
});

test('quem entra depois cai no ponto certo, e fora da chamada o player vai para a lateral', async () => {
  cel = await person('Gustavo', { phone: true });
  await cel.enter(code);
  await expect.poll(async () => (await yt(cel))?.state).toBe(1);
  const [a, c] = await Promise.all([yt(ana), yt(cel)]);
  expect(a!.time).toBeGreaterThan(4);
  expect(Math.abs(a!.time - c!.time)).toBeLessThan(1.8);
  await inPlace(cel, 'stage');
  await cel.page.screenshot({ path: `${prints}/mus3-chamada-390.png` });
  await cel.page.getByRole('button', { name: /Voltar para o início/ }).click();
  await inPlace(cel, 'dock');
  await cel.page.screenshot({ path: `${prints}/mus5-inicio-390.png` });

  const before = (await yt(ana))!.time;
  await btn(ana, 'Início').click();
  await inPlace(ana, 'dock');
  // Mudou de lugar sem recarregar.
  expect(await ana.page.evaluate(() => (window as any).yt.length)).toBe(1);
  expect((await yt(ana))!.time).toBeGreaterThan(before);
  await ana.page.screenshot({ path: `${prints}/mus4-lateral-1440.png` });
  await btn(ana, 'Pular música').click();
  await expect.poll(() => bia.page.evaluate(() => (window as any).yt.length)).toBe(2);
  await expect(bia.page.locator('[data-musica]').getByText('Clipe segundo')).toBeVisible();
});

test('música mandada no chat ganha botão, e quem sai deixa de ouvir', async () => {
  await btn(ana, 'Voltar para a chamada').click();
  await command(ana, '/parar');
  await ana.page.locator('input[type=file][multiple]:not([accept])').setInputFiles(path.join(tmp, 'longa.mp3'));
  await btn(bia, 'Tocar na chamada').click();
  for (const p of [ana, bia]) await expect.poll(async () => (await audio(p))?.time ?? 0).toBeGreaterThan(0.5);
  await btn(ana, 'Sair da chamada').click();
  await expect.poll(() => audio(ana)).toBeNull();
  expect((await audio(bia))?.paused).toBe(false);
});

test('nenhum erro no console', () => {
  expect([ana, bia, cel].flatMap((p) => p.errors).filter((e) => !/WebSocket connection to|Failed to load resource|swiftshader|GPU stall|WebGL/i.test(e))).toEqual([]);
});
