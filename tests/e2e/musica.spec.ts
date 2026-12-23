import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Person, Server } from './kit.ts';

const server = new Server(3218, { NODE_OPTIONS: `--import ${path.resolve('tests/e2e/falso/youtube.mjs')}` });
const tmp = path.resolve('tests/e2e/.tmp');
const prints = path.join(tmp, 'prints');
let ana: Person, bia: Person, cel: Person, code = '';

/**
 * Página de mentira no lugar do player, falando a mesma língua por postMessage que o de verdade.
 * O nome do vídeo muda o comportamento: "preso" só toca pelo endereço comum, "mudo_" nunca responde.
 */
const EMBED = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#1d4a57;color:#fff;font:600 20px sans-serif;display:grid;place-items:center;height:100vh">vídeo<script>
  const url = new URL(location.href);
  const id = url.pathname.split('/').pop();
  const stuck = id.startsWith('preso') && url.host.includes('nocookie');
  const s = window.player = { state: -1, base: Number(url.searchParams.get('start')), at: Date.now(), volume: 100, muted: false, asked: 0 };
  s.time = () => s.base + (s.state === 1 ? (Date.now() - s.at) / 1000 : 0);
  let to;
  const say = (event, info) => parent.postMessage(JSON.stringify({ event, info, id, channel: 'widget' }), to);
  const tell = () => say('infoDelivery', { currentTime: s.time(), duration: 200, playerState: s.state, muted: s.muted, volume: s.volume });
  const set = (state) => { s.base = s.time(); s.at = Date.now(); s.state = state; tell(); say('onStateChange', state); };
  addEventListener('message', (e) => {
    const { event, func, args } = JSON.parse(e.data);
    if (id.startsWith('mudo_')) return;
    if (event === 'listening' && !to) {
      to = e.origin;
      say('initialDelivery', {}); say('onReady', null); say('onStateChange', -1);
      setInterval(tell, 250);
      if (url.searchParams.get('autoplay') === '1' && !stuck) setTimeout(() => set(1), 200);
    }
    if (event !== 'command') return;
    if (func === 'playVideo') { s.asked++; if (!stuck && s.state !== 1) set(1); }
    if (func === 'pauseVideo') set(2);
    if (func === 'seekTo') { s.base = args[0]; s.at = Date.now(); tell(); }
    if (func === 'setVolume') s.volume = args[0];
    if (func === 'mute' || func === 'unMute') s.muted = func === 'mute';
  });
</script>`;
const opened = new Map<string, string[]>();

async function person(name: string, options: Parameters<typeof Person.open>[2] = {}) {
  const p = await Person.open(name, server.url, options);
  opened.set(name, []);
  await p.context.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, (r) => {
    opened.get(name)!.push(new URL(r.request().url()).pathname.split('/').pop()!);
    return r.fulfill({ contentType: 'text/html; charset=utf-8', body: EMBED });
  });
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
const yt = async (p: Person) => {
  const frame = p.page.frames().find((f) => f.url().includes('/embed/'));
  return frame?.evaluate(() => {
    const { player } = window as any;
    return { time: player.time(), state: player.state, volume: player.volume, muted: player.muted, asked: player.asked };
  }).catch(() => undefined); // O quadro ainda está abrindo.
};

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
  // O volume que o player guardava não vale: fica o da chamada (Ana em 20%, Bia no padrão).
  await expect.poll(async () => (await yt(ana))?.volume).toBe(20);
  await expect.poll(async () => (await yt(bia))?.volume).toBe(50);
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
  expect(opened.get('Ana Luz')).toHaveLength(1);
  expect((await yt(ana))!.time).toBeGreaterThan(before);
  await ana.page.screenshot({ path: `${prints}/mus4-lateral-1440.png` });
  await btn(ana, 'Pular música').click();
  await expect.poll(() => opened.get('Bia')).toEqual(['primeiro__1', 'segundo___1']);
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

test('não começou para um: aviso com botão, e o clique resolve', async () => {
  await ana.enter(code);
  await command(ana, '/parar');
  await command(ana, '/tocar https://youtu.be/preso_____1');
  const notice = bia.page.getByText('Ana Luz colocou Clipe preso, mas a música não começou para você.', { exact: false });
  await expect(notice).toBeVisible();
  expect((await yt(bia))!.asked).toBeGreaterThan(1); // Antes de avisar, insistiu sozinho.
  await bia.page.screenshot({ path: `${prints}/mus6-aviso-1440.png` });
  await btn(bia, 'Ouvir a música').click();
  await expect.poll(async () => (await yt(bia))?.state).toBe(1);
  await expect(notice).toHaveCount(0);
  // Caiu no ponto da chamada, e não no começo.
  expect((await yt(bia))!.time).toBeGreaterThan(6);
});

test('YouTube barrado de vez: explica e oferece o link no ponto certo', async () => {
  await command(ana, '/tocar https://youtu.be/mudo______1');
  await btn(ana, 'Pular música').first().click();
  await btn(bia, 'Ouvir a música').click();
  await expect(bia.page.getByText('O YouTube não abre neste navegador.', { exact: false })).toBeVisible();
  await expect(bia.page.getByRole('link', { name: 'Abrir no YouTube' })).toHaveAttribute('href', /youtu\.be\/mudo______1\?t=\d+/);
  await command(bia, '/parar');
  await expect(btn(bia, 'Tentar de novo')).toHaveCount(0);
});

test('página de uma versão antiga: avisa na chamada e se atualiza ao sair', async () => {
  const old = await person('Caio');
  // Finge que esta aba abriu com um arquivo que o servidor não entrega mais.
  await old.page.evaluate(() => document.querySelector<HTMLScriptElement>('script[type=module][src]')!.setAttribute('src', '/assets/index-antigo.js'));
  await old.page.evaluate((c) => (history.pushState(null, '', `/c/${c}`), dispatchEvent(new PopStateEvent('popstate'))), code);
  await old.join();
  await old.context.setOffline(true);
  await old.page.waitForTimeout(13_000);
  await old.context.setOffline(false);
  await expect(old.page.getByText('O site foi atualizado. Recarregue para ter tudo funcionando.')).toBeVisible({ timeout: 20_000 });
  const loaded = old.page.waitForEvent('load');
  await btn(old, 'Sair da chamada').click();
  await loaded;
  await old.close();
});

test('nenhum erro no console', () => {
  expect([ana, bia, cel].flatMap((p) => p.errors).filter((e) => !/WebSocket connection to|Failed to load resource|swiftshader|GPU stall|WebGL/i.test(e))).toEqual([]);
});
