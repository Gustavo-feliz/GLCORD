import { chromium, expect, type Browser, type BrowserContext, type LaunchOptions, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const chrome = process.env.CHROME_PATH ?? (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
export const launchOptions: LaunchOptions = {
  ...(chrome ? { executablePath: chrome } : { channel: 'chrome' }),
  args: [
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    '--auto-select-desktop-capture-source=Entire screen', '--disable-features=WebRtcHideLocalIpsWithMdns',
  ],
};

export class Server {
  readonly dataDir = mkdtempSync(path.join(tmpdir(), 'glcord-e2e-'));
  private child: ChildProcess | undefined;
  constructor(readonly port = 3210, private readonly env: Record<string, string> = {}, readonly host = 'localhost') {}
  get url() {
    return `http://${this.host}:${this.port}`;
  }
  async start() {
    this.child = spawn('node', ['--disable-warning=ExperimentalWarning', 'dist/server/index.js'], {
      env: { ...process.env, PORT: String(this.port), DATA_DIR: this.dataDir, STUN_URLS: '', ...this.env }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise<void>((resolve, reject) => {
      this.child!.stdout!.on('data', (d: Buffer) => d.toString().includes('no ar') && resolve());
      this.child!.once('exit', (code) => reject(new Error(`servidor saiu com ${code}`)));
    });
  }
  async stop() {
    const child = this.child!;
    const gone = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await gone;
  }
}

let ip = 1;
export class Person {
  page!: Page;
  context!: BrowserContext;
  browser!: Browser;
  readonly errors: string[] = [];
  constructor(readonly name: string, readonly base: string) {}

  static async open(name: string, base: string, options: { browser?: Browser; phone?: boolean; path?: string; motion?: boolean; launch?: LaunchOptions } = {}) {
    const p = new Person(name, base);
    p.browser = options.browser ?? (await chromium.launch({ ...launchOptions, ...options.launch }));
    p.context = await p.browser.newContext({
      viewport: options.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      ...(options.phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36' } : {}),
      reducedMotion: options.motion ? 'no-preference' : 'reduce',
      permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'],
      extraHTTPHeaders: { 'x-forwarded-for': `203.0.113.${ip++}` },
    });
    await p.context.addInitScript(() => {
      const Original = window.RTCPeerConnection;
      const list: RTCPeerConnection[] = ((window as any).pcs = []);
      window.RTCPeerConnection = class extends Original {
        constructor(config?: RTCConfiguration) {
          super(config);
          list.push(this);
        }
      };
    });
    p.page = await p.context.newPage();
    p.page.setDefaultTimeout(20_000);
    p.page.on('pageerror', (e) => p.errors.push(String(e)));
    p.page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && p.errors.push(m.text()));
    await p.page.goto(base + (options.path ?? '/'));
    await p.page.getByLabel('Nome', { exact: false }).first().fill(name);
    await p.page.getByLabel('Senha').fill('senha-de-teste');
    await p.page.getByRole('button', { name: 'Criar conta', exact: true }).click();
    await expect(p.page.getByLabel('Senha')).toHaveCount(0);
    return p;
  }

  async join() {
    await this.page.getByRole('button', { name: 'Entrar na chamada' }).click();
    await expect(this.page.getByRole('button', { name: 'Sair da chamada' })).toBeVisible();
  }
  async enter(code: string) {
    await this.page.goto(`${this.base}/c/${code}`);
    await this.join();
  }
  async code() {
    await this.page.waitForURL(/\/c\/GL-/);
    return this.page.url().split('/c/')[1]!;
  }
  tile(name: string) {
    return this.page.locator(`[data-peer="${name}"]`);
  }
  async share(mode: 'Texto nítido' | 'Jogo e vídeo') {
    await this.page.getByRole('button', { name: 'Compartilhar tela' }).click();
    await this.page.getByRole('button', { name: mode }).click();
    await expect(this.page.getByText('Você está compartilhando a tela.')).toBeVisible();
  }
  /** O vídeo recebido avança: mais quadros mostrados e relógio andando, com imagem de verdade. */
  async plays(selector: string, ms = 2000) {
    const video = this.page.locator(`${selector} video`);
    await expect(video).toBeVisible();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
    const read = () => video.evaluate((v: HTMLVideoElement) => ({ frames: v.getVideoPlaybackQuality().totalVideoFrames, time: v.currentTime, w: v.videoWidth, h: v.videoHeight }));
    let a = await read();
    await this.page.waitForTimeout(ms);
    let b = await read();
    if (b.frames < a.frames) { // A conexão foi refeita no meio da medida: mede de novo.
      a = b;
      await this.page.waitForTimeout(ms);
      b = await read();
    }
    expect(b.frames, `${this.name} vendo ${selector}: quadros`).toBeGreaterThan(a.frames + 3);
    expect(b.time, `${this.name} vendo ${selector}: relógio`).toBeGreaterThan(a.time);
    return { fps: (b.frames - a.frames) / (ms / 1000), ...b };
  }
  /** Som chegando de cada conexão, com energia de verdade (o microfone falso apita). */
  async hears(count: number) {
    const read = () => this.page.evaluate(async () => {
      const out: number[] = [];
      for (const pc of (window as any).pcs as RTCPeerConnection[]) {
        if (pc.connectionState !== 'connected') continue;
        let energy = 0;
        (await pc.getStats()).forEach((s) => s.type === 'inbound-rtp' && s.kind === 'audio' && (energy += s.totalAudioEnergy ?? 0));
        out.push(energy);
      }
      return out;
    });
    const a = await read();
    await this.page.waitForTimeout(2500);
    const b = await read();
    expect(b).toHaveLength(count);
    b.forEach((e, i) => expect(e, `${this.name}: som ${i}`).toBeGreaterThan(a[i]!));
    expect(await this.page.evaluate(() => [...document.querySelectorAll('audio')].filter((a) => !a.paused && !a.muted).length)).toBeGreaterThanOrEqual(count);
  }
  async close() {
    await this.browser.close();
  }
}
