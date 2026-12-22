import { expect, test } from '@playwright/test';
import path from 'node:path';
import { Person, Server, launchOptions } from './kit.ts';

const server = new Server(3213);
const shots = path.resolve('tests/e2e/.tmp/prints');
const people: Person[] = [];
let ana: Person, bia: Person, cel: Person;

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => server.start());
test.afterAll(async () => {
  await Promise.all(people.map((p) => p.close()));
  await server.stop();
});

const shot = async (p: Person, name: string) => {
  await p.page.waitForTimeout(350);
  await p.page.screenshot({ path: `${shots}/${name}.png` });
  const overflow = await p.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow, `${name}: não rola para o lado`).toBeLessThanOrEqual(0);
};
/** Todo botão visível no celular tem pelo menos 44px de altura (menos os de reação já dada). */
const smallButtons = (p: Person) => p.page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>('button, a.btn, select, input:not([type=file]):not([hidden]), summary')]
    .filter((el) => el.offsetParent && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 43.5)
    .map((el) => `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent} ${Math.round(el.getBoundingClientRect().height)}px`));

test('entrada, início e sala vazia', async () => {
  const visitor = new Person('x', server.url);
  visitor.browser = await (await import('@playwright/test')).chromium.launch(launchOptions);
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    visitor.context = await visitor.browser.newContext({ viewport: { width: w, height: h } });
    visitor.page = await visitor.context.newPage();
    await visitor.page.goto(`${server.url}/c/GL-7K4M-Q2`);
    await expect(visitor.page.getByRole('heading')).toBeVisible();
    await shot(visitor, `1-entrar-${w}`);
  }
  await visitor.browser.close();

  ana = await Person.open('Ana Luz', server.url);
  bia = await Person.open('Bia', server.url);
  cel = await Person.open('Gustavo', server.url, { phone: true });
  people.push(ana, bia, cel);
  await shot(ana, '2-inicio-vazio-1440');
  await shot(cel, '2-inicio-vazio-390');
  expect(await smallButtons(cel)).toEqual([]);
});

test('início com amigos, pedido e convite', async () => {
  for (const name of ['Bia', 'Gustavo']) {
    await ana.page.getByLabel('Adicionar por nome').fill(name);
    await ana.page.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await expect(ana.page.getByText(`Pedido enviado para ${name}.`)).toBeVisible();
  }
  await expect(cel.page.getByText('Ana Luz quer ser seu amigo')).toBeVisible();
  await shot(cel, '3-pedido-390');
  for (const p of [bia, cel]) await p.page.getByRole('button', { name: 'Aceitar' }).click();
  await ana.page.getByRole('button', { name: 'Criar chamada' }).click();
  await ana.code();
  await shot(ana, '4-entrada-1440');
  await ana.page.getByRole('button', { name: 'Ligar câmera' }).or(ana.page.getByRole('button', { name: 'Câmera desligada' })).click();
  await ana.page.getByText('Opções da chamada').click();
  await ana.page.getByLabel('Apelido, só para você').fill('Jogatina');
  await ana.page.getByRole('button', { name: 'Salvar' }).click();
  await ana.page.getByRole('button', { name: 'Convidar Gustavo' }).click();
  await expect(cel.page.getByText('Ana Luz te chamou')).toBeVisible();
  await shot(cel, '5-convite-390');
  await ana.join();
  await shot(ana, '6-sozinha-1440');
  await cel.page.getByRole('alert').getByRole('button', { name: 'Entrar' }).click();
  await cel.code();
  await expect(cel.page.getByRole('listitem').filter({ hasText: 'Ana Luz' }).first()).toBeVisible();
  await shot(cel, '7-entrada-390');
  await cel.page.screenshot({ path: `${shots}/7-entrada-390-inteira.png`, fullPage: true });
  expect(await smallButtons(cel)).toEqual([]);
  await shot(bia, '8-inicio-1440');
});

test('chamada no celular e na tela grande', async () => {
  await cel.join();
  await bia.enter(await ana.code());
  await bia.page.getByRole('button', { name: 'Ligar câmera', exact: true }).click();
  await cel.plays('[data-peer="Bia"]');
  await shot(ana, '9-chamada-1440');
  await shot(cel, '9-chamada-390');
  await expect(cel.page.getByRole('button', { name: 'Compartilhar tela' })).toHaveCount(0);
  expect(await smallButtons(cel)).toEqual([]);
  await bia.share('Texto nítido');
  await cel.plays('[data-screen="Bia"]');
  for (const [p, text] of [[ana, 'Bora? Hoje tem final 🔥'], [bia, 'Entrando. Olha isso: https://example.com/partida'], [ana, 'Boa']] as const) {
    await p.page.getByRole('textbox', { name: 'Mensagem' }).fill(text);
    await p.page.getByRole('textbox', { name: 'Mensagem' }).press('Enter');
    await expect(p.page.getByRole('textbox', { name: 'Mensagem' })).toHaveValue('');
    await ana.page.waitForTimeout(200);
  }
  await ana.page.locator('aside input[type=file]').setInputFiles(['foto.png', 'iphone.mov'].map((f) => path.resolve('tests/e2e/.tmp', f)));
  await expect(bia.page.getByText('iphone.mov').first()).toBeVisible();
  await expect(cel.page.getByRole('button', { name: 'Chat, 5 novas' })).toBeVisible();
  await shot(ana, '10-tela-1440');
  await shot(bia, '10-compartilhando-1440');
  await shot(cel, '10-tela-390');
  await cel.page.getByRole('button', { name: /^Chat/ }).click();
  await shot(cel, '11-chat-390');
  await cel.page.getByRole('button', { name: /Opções da mensagem de Bia/ }).last().click();
  await shot(cel, '11-opcoes-390');
  await cel.page.getByRole('button', { name: 'Reagir com ❤️' }).click();
  // Teclado aberto: sobra metade da altura e o campo continua à vista.
  await cel.page.setViewportSize({ width: 390, height: 430 });
  await expect(cel.page.getByRole('textbox', { name: 'Mensagem' })).toBeInViewport({ ratio: 1 });
  await shot(cel, '12-teclado-390');
  await cel.page.setViewportSize({ width: 390, height: 844 });
  await cel.page.getByRole('button', { name: 'Fechar chat' }).click();
  await ana.page.getByRole('button', { name: 'Adicionar pessoas' }).click();
  await shot(ana, '13-adicionar-1440');
  await ana.page.keyboard.press('Escape');
  await ana.tile('Bia').click();
  await shot(ana, '14-pessoa-1440');
  await ana.page.keyboard.press('Escape');
  await bia.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
  await bia.page.getByRole('button', { name: 'Compartilhar tela' }).click();
  await shot(bia, '15-menu-tela-1440');
  await bia.page.keyboard.press('Escape');
});

test('escolha de tela cancelada não é erro; tela encerrada pelo navegador some para todos', async () => {
  await bia.page.evaluate(() => {
    const real = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia = async () => {
      navigator.mediaDevices.getDisplayMedia = async (o) => ((window as any).tela = await real(o));
      throw new DOMException('Permission denied', 'NotAllowedError');
    };
  });
  await bia.page.getByRole('button', { name: 'Compartilhar tela' }).click();
  await bia.page.getByRole('button', { name: 'Texto nítido' }).click();
  await bia.page.waitForTimeout(500);
  await expect(bia.page.getByText('Você está compartilhando a tela.')).toHaveCount(0);
  await expect(bia.page.getByText('Não consegui')).toHaveCount(0);
  await bia.share('Texto nítido');
  await expect(ana.page.locator('[data-screen="Bia"]')).toBeVisible();
  await bia.page.evaluate(() => (window as any).tela.getVideoTracks()[0].dispatchEvent(new Event('ended')));
  await expect(ana.page.locator('[data-screen]')).toHaveCount(0);
});

test('som bloqueado mostra "Ativar áudio"', async () => {
  await ana.page.evaluate(() => {
    const real = HTMLMediaElement.prototype.play;
    HTMLAudioElement.prototype.play = () => {
      HTMLAudioElement.prototype.play = real;
      return Promise.reject(new DOMException('', 'NotAllowedError'));
    };
  });
  await bia.page.getByRole('button', { name: 'Sair da chamada' }).click();
  await bia.enter(await ana.code());
  await ana.page.getByRole('button', { name: 'Ativar áudio' }).click();
  await expect(ana.page.getByRole('button', { name: 'Ativar áudio' })).toHaveCount(0);
});

test('sem permissão ou sem aparelho: explica e deixa entrar', async () => {
  const code = await ana.code();
  const none = await Person.open('Dri', server.url, { launch: { args: ['--use-fake-ui-for-media-stream'] } });
  people.push(none);
  await none.page.goto(`${server.url}/c/${code}`);
  await expect(none.page.getByText('Nenhum microfone encontrado.')).toBeVisible();
  await none.join();
  await expect(none.tile('Ana Luz')).toHaveAttribute('data-status', 'connected');
  await none.hears(3).catch((e) => { throw e; });

  const denied = await Person.open('Eli', server.url, { launch: { args: ['--use-fake-device-for-media-stream', '--deny-permission-prompts'] } });
  people.push(denied);
  await denied.context.clearPermissions();
  await denied.page.goto(`${server.url}/c/${code}`);
  await expect(denied.page.getByText('O navegador bloqueou o microfone.')).toBeVisible();
  await denied.join();
  await expect(denied.tile('Ana Luz')).toHaveAttribute('data-status', 'connected');
  await shot(denied, '16-sem-permissao-1440');
});
