import { expect, test } from '@playwright/test';
import { Person, Server } from './kit.ts';

const server = new Server();
let ana: Person, bia: Person, caio: Person;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  await server.start();
});
test.afterAll(async () => {
  await Promise.all([ana, bia, caio].map((p) => p?.close()));
  await server.stop();
});

let code = '';

test('crio uma chamada, mando o código e um amigo entra em menos de um minuto', async () => {
  const began = Date.now();
  ana = await Person.open('Ana', server.url);
  await ana.page.getByRole('button', { name: 'Criar chamada' }).click();
  code = await ana.code();
  await ana.join();
  bia = await Person.open('Bia', server.url);
  await bia.page.getByLabel('Entrar com código').pressSequentially(code.replaceAll('-', '').toLowerCase());
  await expect(bia.page.getByLabel('Entrar com código')).toHaveValue(code);
  await bia.page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(bia.page.getByRole('listitem').filter({ hasText: 'Ana' })).toBeVisible();
  await bia.join();
  await expect(ana.tile('Bia')).toHaveAttribute('data-status', 'connected');
  await expect(bia.tile('Ana')).toHaveAttribute('data-status', 'connected');
  expect(Date.now() - began).toBeLessThan(60_000);
  await ana.hears(1);
  await bia.hears(1);
});

test('convido pelo nome durante a chamada: chega na hora, junto com o pedido de amizade', async () => {
  caio = await Person.open('Caio', server.url);
  await ana.page.getByRole('button', { name: 'Adicionar pessoas' }).click();
  await ana.page.getByLabel('Convidar por nome').fill('caio');
  await ana.page.getByRole('button', { name: 'Convidar', exact: true }).click();
  await expect(ana.page.getByText('Convite e pedido de amizade enviados para Caio.')).toBeVisible();
  await expect(caio.page.getByText('Ana te chamou')).toBeVisible({ timeout: 2000 });
  await expect(caio.page).toHaveTitle('Ana te chamou');
  await caio.page.getByRole('button', { name: 'Aceitar' }).click();
  await caio.page.getByRole('alert').getByRole('button', { name: 'Entrar' }).click();
  await caio.join();
  await ana.page.getByRole('button', { name: 'Fechar', exact: true }).click();
});

test('três pessoas se ouvem e se veem', async () => {
  const all = [ana, bia, caio];
  // As três ligam a câmera ao mesmo tempo.
  await Promise.all(all.map((p) => p.page.getByRole('button', { name: 'Ligar câmera', exact: true }).click()));
  for (const p of all) {
    for (const other of all) if (other !== p) await p.plays(`[data-peer="${other.name}"]`);
    await p.hears(2);
  }
});

test('assistem a uma tela, com a tela em destaque e sem trocar com a câmera', async () => {
  await ana.share('Texto nítido');
  for (const p of [bia, caio]) {
    const screen = await p.plays('[data-screen="Ana"]');
    // A câmera falsa e a tela falsa têm imagens de tamanho diferente depois do ajuste da câmera.
    const cam = await p.plays('[data-peer="Ana"]');
    expect(screen.h, 'tela não perde resolução').toBeGreaterThanOrEqual(700);
    expect(cam.h, 'câmera vira miniatura').toBeLessThan(screen.h);
    expect(screen.fps, 'texto nítido fica em 15 fps').toBeLessThan(20);
  }
  await expect(ana.page.getByText('2 assistindo')).toBeVisible();
});

test('duas telas ao mesmo tempo, cada um escolhe qual ver, e ninguém recebe a que não vê', async () => {
  await bia.share('Jogo e vídeo');
  await expect(caio.page.getByText('Bia também está compartilhando a tela.')).toBeVisible();
  await caio.page.getByRole('tab', { name: 'Tela de Bia' }).click();
  await caio.plays('[data-screen="Bia"]');
  await ana.plays('[data-screen="Bia"]');
  await bia.plays('[data-screen="Ana"]');
  await expect(ana.page.getByText('1 assistindo')).toBeVisible();

  // Caio não vê mais a tela da Ana: os bytes daquela faixa param de crescer.
  const screensReceived = () => caio.page.evaluate(async () => {
    const out: number[] = [];
    for (const pc of (window as any).pcs as RTCPeerConnection[]) {
      if (pc.connectionState !== 'connected') continue;
      const stats = await pc.getTransceivers()[2]!.receiver.getStats();
      stats.forEach((s) => s.type === 'inbound-rtp' && out.push(s.bytesReceived));
    }
    return out;
  });
  await caio.page.waitForTimeout(1000);
  const a = await screensReceived();
  await caio.page.waitForTimeout(3000);
  const b = await screensReceived();
  expect(b.filter((v, i) => v > (a[i] ?? 0)), 'só uma tela chegando').toHaveLength(1);

  for (const p of [ana, bia, caio]) await p.hears(2);
  await bia.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
  await caio.plays('[data-screen="Ana"]');
  await ana.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
  await expect(caio.page.locator('[data-screen]')).toHaveCount(0);
  await caio.plays('[data-peer="Ana"]');
});

test('atalho M, que não vale enquanto se digita', async () => {
  await bia.page.locator('body').press('m');
  await expect(bia.page.getByRole('button', { name: 'Ligar microfone', exact: true })).toBeVisible();
  await expect(ana.tile('Bia').locator('svg')).toHaveCount(1);
  await bia.page.getByRole('textbox', { name: 'Mensagem' }).fill('');
  await bia.page.getByRole('textbox', { name: 'Mensagem' }).press('m');
  await expect(bia.page.getByRole('button', { name: 'Ligar microfone', exact: true })).toBeVisible();
  await bia.page.getByRole('textbox', { name: 'Mensagem' }).fill('');
  await bia.page.getByRole('button', { name: 'Ligar microfone', exact: true }).click();
  await expect(bia.page.getByRole('button', { name: 'Desligar microfone' })).toBeVisible();
});

test('adiciono quem está na chamada clicando na pessoa', async () => {
  await ana.tile('Bia').click();
  await ana.page.getByRole('button', { name: 'Adicionar amigo' }).click();
  await bia.page.getByRole('alert').getByRole('button', { name: 'Aceitar' }).click();
  await expect(ana.page.getByText('Bia aceitou seu pedido.')).toBeVisible();
  await expect(ana.page.getByRole('button', { name: 'Adicionar amigo' })).toHaveCount(0);
  await ana.page.getByRole('slider').fill('0.3');
  expect(await ana.page.evaluate(() => [...document.querySelectorAll('audio')].map((a) => a.volume))).toContain(0.3);
  await ana.page.getByRole('slider').fill('1');
  await ana.page.getByRole('button', { name: 'Fechar', exact: true }).click();
});

test('a chamada continua na tela inicial e o botão traz de volta', async () => {
  await bia.page.getByRole('navigation', { name: 'Servidores' }).getByRole('button', { name: 'Início' }).click();
  await expect(bia.page.getByRole('button', { name: 'Voltar para a chamada' })).toBeVisible();
  await bia.hears(2);
  await ana.share('Texto nítido');
  await caio.plays('[data-screen="Ana"]');
  await expect(ana.page.getByText('1 assistindo')).toBeVisible();
  await bia.page.getByRole('button', { name: 'Voltar para a chamada' }).click();
  await bia.plays('[data-screen="Ana"]');
  await ana.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
});

test('servidor reinicia no meio da chamada e todos continuam', async () => {
  await server.stop();
  await expect(ana.page.getByText('Sua internet caiu. Reconectando.')).toBeVisible();
  await server.start();
  await expect(ana.page.getByText('Sua internet caiu. Reconectando.')).toBeHidden({ timeout: 20_000 });
  for (const p of [ana, bia, caio]) {
    for (const other of [ana, bia, caio]) if (other !== p) await expect(p.tile(other.name)).toHaveAttribute('data-status', 'connected');
  }
  await caio.plays('[data-peer="Bia"]');
  await ana.hears(2);
});

test('sair, entrar de novo pelas recentes e ligar para um amigo', async () => {
  await caio.page.getByRole('button', { name: 'Sair da chamada' }).click();
  await expect(ana.tile('Caio')).toHaveCount(0);
  await expect(caio.page.getByRole('button', { name: `Apelidar ${code}` })).toBeVisible();
  await caio.page.getByRole('button', { name: `Apelidar ${code}` }).click();
  await caio.page.getByLabel(`Apelido de ${code}`).fill('Jogatina');
  await caio.page.getByRole('button', { name: 'Salvar' }).click();
  await caio.page.getByRole('button', { name: /Jogatina/ }).click();
  await caio.join();
  await ana.plays('[data-peer="Caio"]');
  await caio.page.getByRole('button', { name: 'Sair da chamada' }).click();
  await caio.page.getByRole('button', { name: 'Ligar para Ana' }).click();
  await expect(ana.page.getByText('Caio te chamou')).toBeVisible();
  await ana.page.getByRole('button', { name: 'Agora não' }).click();
  await expect(caio.page.getByText('Ana não pode agora.')).toBeVisible();
});

test('nenhum erro no console durante tudo isso', () => {
  // "GPU stall" é aviso de desempenho do Chrome sem placa de vídeo, não erro da página.
  const real = [ana, bia, caio].flatMap((p) => p.errors).filter((e) => !/GPU stall due to ReadPixels|WebSocket (connection to|is already in CLOSING)|Failed to load resource: (the server responded with a status of 401|net::)/.test(e));
  expect(real).toEqual([]);
});
