import { expect, test } from '@playwright/test';
import { existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Person, Server } from './kit.ts';

const server = new Server(3211);
const tmp = path.resolve('tests/e2e/.tmp');
const file = (name: string) => path.join(tmp, name);
let ana: Person, bia: Person, fora: Person;
let code = '';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(240_000);
  if (!existsSync(file('grande.mp4'))) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=60,noise=alls=60:allf=t', '-f', 'lavfi', '-i', 'sine=440:d=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '28M', '-minrate', '28M', '-maxrate', '28M', '-bufsize', '28M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', file('grande.mp4')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-c:v', 'libx265', '-tag:v', 'hvc1', file('iphone.mov')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=900x600:d=1', '-frames:v', '1', file('foto.png')]);
  }
  await server.start();
  ana = await Person.open('Ana', server.url);
  bia = await Person.open('Bia', server.url);
  fora = await Person.open('Fora', server.url);
  await ana.page.getByRole('button', { name: 'Criar chamada' }).click();
  code = await ana.code();
  await ana.join();
  await bia.enter(code);
  const cdp = await ana.context.newCDPSession(ana.page);
  await cdp.send('Network.enable');
  network = (offline) => cdp.send('Network.emulateNetworkConditions', { offline, latency: 5, downloadThroughput: -1, uploadThroughput: 25 * 1024 * 1024 });
});
test.afterAll(async () => {
  await Promise.all([ana, bia, fora].map((p) => p?.close()));
  await server.stop();
});

const attach = (p: Person, names: string[]) => p.page.locator('aside input[type=file]').setInputFiles(names.map(file));
let network: (offline: boolean) => Promise<unknown>;
const say = async (p: Person, text: string) => {
  await p.page.getByRole('textbox', { name: 'Mensagem' }).fill(text);
  await p.page.getByRole('textbox', { name: 'Mensagem' }).press('Enter');
};

test('texto na hora, sem virar HTML, com link clicável', async () => {
  await say(ana, 'olha <img src=x onerror=alert(1)> https://example.com/a?b=1.');
  await expect(bia.page.getByText('olha <img src=x onerror=alert(1)>')).toBeVisible();
  await expect(bia.page.getByRole('link', { name: 'https://example.com/a?b=1' })).toHaveAttribute('rel', /noopener/);
});

test('responder, reagir e apagar', async () => {
  await bia.page.getByRole('article').last().hover();
  await bia.page.getByRole('button', { name: /Opções da mensagem de Ana/ }).last().click();
  await bia.page.getByRole('button', { name: 'Reagir com 👍' }).click();
  await expect(ana.page.getByRole('button', { name: '👍, 1' })).toBeVisible();
  await bia.page.getByRole('button', { name: /Opções da mensagem de Ana/ }).last().click();
  await expect(bia.page.getByRole('button', { name: 'Apagar' })).toHaveCount(0);
  await bia.page.getByRole('button', { name: 'Responder' }).click();
  await say(bia, 'vi sim');
  await expect(ana.page.getByRole('article').last()).toContainText('Ana olha <img');
  await bia.page.getByRole('button', { name: /Opções da mensagem de Bia/ }).last().click();
  await bia.page.getByRole('button', { name: 'Apagar' }).click();
  await bia.page.getByRole('dialog').getByRole('button', { name: 'Apagar' }).click();
  await expect(ana.page.getByText('mensagem apagada')).toBeVisible();
});

test('vídeo de 200 MB: progresso, queda no meio, retomada, toca e avança', async () => {
  expect(statSync(file('grande.mp4')).size).toBeGreaterThan(200 * 1024 * 1024);
  await network(false);
  await attach(ana, ['grande.mp4']);
  const bar = ana.page.getByRole('progressbar');
  const percent = async () => Number(await bar.getAttribute('aria-valuenow'));
  const seen = new Set<number>();
  await expect.poll(async () => (seen.add(await percent()), await percent()), { timeout: 60_000, intervals: [100] }).toBeGreaterThan(30);
  expect(seen.size, 'a barra anda aos poucos').toBeGreaterThan(5);

  await network(true);
  await expect(ana.page.getByText('Sem internet. Continuo de onde parou.')).toBeVisible({ timeout: 30_000 });
  const before = await percent();
  await ana.page.waitForTimeout(3000);
  await network(false);
  await expect(ana.page.getByText('Sem internet. Continuo de onde parou.')).toBeHidden({ timeout: 20_000 });
  expect(await percent(), 'não recomeçou do zero').toBeGreaterThanOrEqual(before - 5);

  const video = bia.page.locator('aside video');
  await expect(video).toBeVisible({ timeout: 90_000 });
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(1);
  const ranges: number[] = [];
  bia.page.on('response', (r) => r.url().includes('/api/files/') && ranges.push(r.status()));
  await video.evaluate((v: HTMLVideoElement) => void (v.currentTime = 50));
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 }).toBeGreaterThan(50.5);
  expect(ranges).toContain(206);
  await video.evaluate((v: HTMLVideoElement) => v.pause());
});

test('cancelar um envio', async () => {
  await attach(ana, ['grande.mp4']);
  await ana.page.getByRole('button', { name: 'Cancelar envio de grande.mp4' }).click();
  await expect(ana.page.getByRole('progressbar')).toHaveCount(0);
  await expect(bia.page.locator('aside video')).toHaveCount(1);
});

test('imagem por Ctrl+V e arrastando, abre ampliada', async () => {
  await ana.page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 300; canvas.height = 200;
    canvas.getContext('2d')!.fillRect(0, 0, 100, 100);
    const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  });
  await ana.page.getByRole('textbox', { name: 'Mensagem' }).press('Control+v');
  await expect(bia.page.locator('aside article img[loading]')).toHaveCount(1);
  const data = await ana.page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0])], 'quebrada.png'));
    d.items.add(new File(['<script>alert(1)</script>'], 'pagina.html', { type: 'text/html' }));
    return d;
  });
  await ana.page.locator('aside').first().dispatchEvent('dragenter', { dataTransfer: data });
  await expect(ana.page.getByText('Solte para mandar no chat')).toBeVisible();
  await ana.page.locator('aside').first().dispatchEvent('drop', { dataTransfer: data });
  await expect(bia.page.getByText('pagina.html')).toBeVisible();
  await expect(bia.page.getByText('Este navegador não abre esse formato. Baixe para ver.')).toBeVisible();
  await bia.page.getByRole('button', { name: /^Ampliar/ }).first().click();
  await expect(bia.page.getByRole('dialog').getByRole('img')).toBeVisible();
  await bia.page.keyboard.press('Escape');
  const [download] = await Promise.all([bia.page.waitForEvent('download'), bia.page.getByRole('link', { name: 'Baixar' }).last().click()]);
  expect(download.suggestedFilename()).toMatch(/pagina\.html|quebrada\.png/);
});

test('vídeo do iPhone em HEVC: aviso e botão de baixar', async () => {
  await attach(ana, ['iphone.mov']);
  const last = bia.page.getByRole('article').last();
  await expect(last).toContainText('iphone.mov');
  const plays = await bia.page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"'));
  if (!plays) {
    await expect(last).toContainText('Este navegador não abre esse formato.');
    await expect(last.getByRole('link', { name: 'Baixar' })).toBeVisible();
  }
});

test('arquivo grande demais é recusado antes de subir', async () => {
  await ana.page.locator('aside input[type=file]').evaluate((input: HTMLInputElement) => {
    const big = new File(['x'], 'enorme.mp4');
    Object.defineProperty(big, 'size', { value: 501 * 1024 * 1024 });
    const d = new DataTransfer();
    d.items.add(big);
    Object.defineProperty(input, 'files', { value: [big], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(ana.page.getByText('Esse arquivo passa de 500 MB.')).toBeVisible();
});

test('mensagem escrita sem internet sai quando ela volta', async () => {
  await network(true);
  await say(ana, 'escrevi sem internet');
  await expect(ana.page.getByText('Sem internet. Continuo de onde parou.')).toBeVisible();
  await network(false);
  await expect(bia.page.getByText('escrevi sem internet')).toHaveCount(1);
});

test('quem não está na chamada não lê nem baixa', async () => {
  const src = await bia.page.locator('aside video').first().getAttribute('src');
  const callId = await bia.page.evaluate(async () => {
    const r = await fetch('/api/calls/enter', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: location.pathname.split('/c/')[1] }) });
    return ((await r.json()) as { id: string }).id;
  });
  const status = (url: string) => fora.page.evaluate(async (u) => (await fetch(u)).status, url);
  expect(await status(src!)).toBe(404);
  expect(await status(`/api/calls/${callId}/messages`)).toBe(404);
});

test('histórico continua lá, com página antiga carregando ao subir', async () => {
  for (let i = 0; i < 60; i++) {
    await bia.page.evaluate(async ({ i }) => {
      const id = ((await (await fetch('/api/calls/enter', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: location.pathname.split('/c/')[1] }) })).json()) as { id: string }).id;
      await new Promise((r) => setTimeout(r, 250));
      await fetch(`/api/calls/${id}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `linha ${i}`, clientId: `h${i}` }) });
    }, { i });
  }
  await ana.page.reload();
  await ana.join();
  await expect(ana.page.getByText('linha 59')).toBeInViewport();
  await expect(ana.page.getByText('olha <img')).toHaveCount(0);
  await ana.page.getByText('linha 59').hover();
  await expect(async () => {
    await ana.page.mouse.wheel(0, -3000);
    await expect(ana.page.getByText('olha <img')).toHaveCount(1, { timeout: 500 });
  }).toPass();
});
