import { expect, test } from '@playwright/test';
import path from 'node:path';
import { Person, Server } from './kit.ts';

const server = new Server(3215);
const shots = path.resolve('tests/e2e/.tmp/prints');
const people: Person[] = [];
let ana: Person, bia: Person, cel: Person;
let invite = '';

test.describe.configure({ mode: 'serial' });
test.setTimeout(60_000);
test.beforeAll(() => server.start());
test.afterAll(async () => {
  await Promise.all(people.map((p) => p.close()));
  await server.stop();
});
test.afterEach(async () => {
  if (test.info().status === test.info().expectedStatus) return;
  for (const p of people) {
    console.log(p.name, p.page.url(), p.errors.slice(-6).map((e) => e.slice(0, 300)));
    await p.page.screenshot({ path: `${shots}/falha-${p.name}.png` }).catch(() => {});
  }
});
const shot = async (p: Person, name: string) => {
  await p.page.waitForTimeout(350);
  await p.page.screenshot({ path: `${shots}/${name}.png` });
  expect(await p.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: não rola para o lado`).toBeLessThanOrEqual(0);
};
const say = async (p: Person, text: string) => {
  const box = p.page.getByRole('textbox', { name: 'Mensagem' });
  await box.fill(text);
  await box.press('Enter');
  await expect(box).toHaveValue('');
};
const btn = (p: Person, name: string | RegExp) => p.page.getByRole('button', { name, exact: true });
const smallButtons = (p: Person) => p.page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>('button, a.btn, select, summary')]
    .filter((el) => !el.closest('article p, [data-aviso]') && el.checkVisibility({ opacityProperty: true }) && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 35.5)
    .map((el) => `${el.getAttribute('aria-label') ?? el.textContent} ${Math.round(el.getBoundingClientRect().height)}px`));

test('criar servidor e entrar pelo link, mesmo sem conta', async () => {
  ana = await Person.open('Ana Luz', server.url);
  people.push(ana);
  await btn(ana, 'Criar ou entrar em um servidor').click();
  await ana.page.getByLabel('Nome do servidor').fill('Os de Sempre');
  await ana.page.getByRole('radio', { name: /^Jogos/ }).check();
  await shot(ana, 's1-criar-1440');
  await ana.page.getByRole('dialog').getByRole('button', { name: 'Criar servidor' }).click();
  await ana.page.waitForURL(/\/s\/.+\/.+/);
  await btn(ana, 'Opções de Os de Sempre').click();
  await btn(ana, 'Convidar pessoas').click();
  await btn(ana, 'Copiar link').click();
  invite = await ana.page.evaluate(() => navigator.clipboard.readText());
  expect(invite).toMatch(/\/convite\/SV-/);
  await shot(ana, 's2-convites-1440');
  await btn(ana, 'Fechar').click();

  bia = await Person.open('Bia', server.url, { path: new URL(invite).pathname });
  people.push(bia);
  await expect(bia.page.getByRole('heading', { name: 'Os de Sempre' })).toBeVisible();
  await shot(bia, 's3-convite-1440');
  await btn(bia, 'Entrar no servidor').click();
  await expect(bia.page.getByRole('heading', { name: 'geral', exact: true })).toBeVisible();
});

test('conversa no canal: citação, não lidas, formatação e quem está escrevendo', async () => {
  await say(ana, 'Bora hoje? **21h** no `Lobby`');
  await expect(bia.page.locator('article code')).toHaveText('Lobby');
  await btn(bia, 'clipes').click();
  await expect(bia.page.getByRole('heading', { name: 'clipes', exact: true })).toBeVisible();
  await ana.page.getByRole('textbox', { name: 'Mensagem' }).pressSequentially('@bi');
  await ana.page.getByRole('option', { name: '@Bia' }).click();
  await expect(ana.page.getByRole('textbox', { name: 'Mensagem' })).toHaveValue('@Bia ');
  await ana.page.getByRole('textbox', { name: 'Mensagem' }).pressSequentially('traz o Caio');
  await ana.page.keyboard.press('Enter');
  await expect(bia.page.getByRole('button', { name: /^geral/ })).toContainText('1');
  await expect(bia.page.getByRole('navigation', { name: 'Servidores' }).getByRole('button', { name: 'Os de Sempre' })).toContainText('1');
  await bia.page.getByRole('button', { name: /^geral/ }).click();
  await expect(bia.page.getByText('Novas')).toBeVisible();
  await expect(bia.page.getByRole('button', { name: /^geral/ })).not.toContainText('1');
  await bia.page.getByRole('textbox', { name: 'Mensagem' }).pressSequentially('já cha', { delay: 40 });
  await expect(ana.page.getByText('Bia está escrevendo')).toBeVisible();
  await bia.page.keyboard.press('Enter');
  await expect(bia.page.locator('article').filter({ hasText: 'já cha' })).toBeVisible();
  await bia.page.keyboard.press('ArrowUp');
  await bia.page.getByRole('textbox', { name: 'Editar mensagem' }).fill('já chamei ele e a turma toda');
  await bia.page.keyboard.press('Enter');
  await expect(ana.page.getByText('já chamei ele e a turma toda')).toBeVisible();
  await expect(ana.page.getByText('editada')).toBeVisible();
});

test('entrar na voz com um clique e trocar de canal sem cair', async () => {
  await btn(ana, 'Lobby').click();
  await expect(btn(ana, 'Sair da chamada')).toBeVisible();
  await expect(bia.page.getByRole('navigation', { name: /Canais de/ }).getByRole('button', { name: 'Ana Luz' })).toBeVisible();
  await btn(bia, 'Lobby').click();
  await expect(ana.tile('Bia')).toHaveAttribute('data-status', 'connected');
  await btn(bia, 'Ligar câmera').click();
  await ana.plays('[data-peer="Bia"]');
  await ana.hears(1);
  await shot(ana, 's4-voz-1440');
  await btn(ana, 'geral').click();
  await expect(btn(ana, 'Voltar para a chamada')).toBeVisible();
  await say(ana, 'to ouvindo daqui');
  await ana.hears(1);
  await shot(ana, 's5-canal-1440');
});

test('parar de ouvir, apertar para falar e volume geral', async () => {
  await btn(ana, 'Voltar para a chamada').click();
  await btn(ana, 'Parar de ouvir').click();
  expect(await ana.page.evaluate(() => [...document.querySelectorAll('audio')].every((a) => a.muted))).toBe(true);
  await expect(bia.tile('Ana Luz').locator('svg')).toHaveCount(1);
  await btn(ana, 'Voltar a ouvir').click();

  const sending = () => ana.page.evaluate(() => ((window as any).pcs as RTCPeerConnection[]).find((p) => p.connectionState === 'connected')!.getTransceivers()[0]!.sender.track!.enabled);
  expect(await sending()).toBe(true);
  await btn(ana, 'Configurações').click();
  await ana.page.getByRole('button', { name: 'Voz e vídeo' }).click();
  await ana.page.getByRole('radio', { name: 'Apertar para falar' }).check();
  await shot(ana, 's6-voz-config-1440');
  await btn(ana, 'Fechar').click();
  await ana.page.locator('body').click({ position: { x: 700, y: 20 } });
  expect(await sending()).toBe(false);
  await ana.page.keyboard.down('Space');
  await expect.poll(sending).toBe(true);
  await ana.page.keyboard.up('Space');
  await expect.poll(sending).toBe(false);
  await btn(ana, 'Configurações').click();
  await ana.page.getByRole('button', { name: 'Voz e vídeo' }).click();
  await ana.page.getByRole('radio', { name: 'Quando eu falo' }).check();
  await ana.page.getByRole('slider', { name: /Volume do microfone/ }).fill('0.5');
  await btn(ana, 'Fechar').click();
  await bia.hears(1);
  await btn(ana, 'Sair da chamada').click();
  await btn(bia, 'Sair da chamada').click();
});

test('cargos mudam o que a pessoa pode fazer na hora', async () => {
  await btn(bia, 'Opções de Os de Sempre').click();
  await expect(btn(bia, 'Criar canal')).toHaveCount(0);
  await bia.page.keyboard.press('Escape');
  await btn(ana, 'Opções de Os de Sempre').click();
  await btn(ana, 'Configurações do servidor').click();
  await ana.page.getByRole('button', { name: 'Cargos' }).click();
  await btn(ana, 'Criar cargo').click();
  await ana.page.getByRole('textbox', { name: 'Nome' }).fill('Capitã');
  await ana.page.keyboard.press('Enter');
  await ana.page.getByRole('switch', { name: /Cuidar dos canais/ }).check();
  await shot(ana, 's7-cargos-1440');
  await ana.page.getByRole('button', { name: 'Pessoas' }).click();
  await ana.page.getByRole('dialog').getByRole('button', { name: /^Bia/ }).click();
  await ana.page.getByRole('dialog').getByRole('button', { name: 'Capitã' }).click();
  await btn(ana, 'Fechar').click();
  await btn(bia, 'Opções de Os de Sempre').click();
  await btn(bia, 'Criar canal').click();
  await bia.page.getByRole('textbox', { name: 'Nome' }).fill('Receitas da Bia');
  await bia.page.getByRole('dialog').getByRole('button', { name: 'Criar canal' }).click();
  await expect(btn(ana, 'receitas-da-bia')).toBeVisible();
  await shot(bia, 's8-canais-1440');
  await btn(bia, 'Fechar').click();
});

test('perfil, conversa direta e ligação', async () => {
  await btn(bia, 'Configurações').click();
  await bia.page.getByRole('button', { name: 'Perfil', exact: true }).click();
  await bia.page.getByRole('textbox', { name: 'Recado' }).fill('no trabalho até as 18h');
  await bia.page.getByRole('textbox', { name: 'Bio' }).fill('Suporte principal. Só jogo depois do jantar.');
  await bia.page.getByRole('textbox', { name: 'Recado' }).focus();
  await expect(bia.page.getByText('Salvo').first()).toBeVisible();
  await shot(bia, 's9-perfil-1440');
  await btn(bia, 'Fechar').click();
  await btn(ana, 'geral').click();
  await ana.page.getByRole('complementary', { name: 'Pessoas' }).getByRole('button', { name: /Bia/ }).click();
  await expect(ana.page.getByText('Suporte principal.')).toBeVisible();
  await shot(ana, 's10-cartao-1440');
  await btn(ana, 'Mandar mensagem').click();
  await ana.page.waitForURL(/\/dm\//);
  await say(ana, 'tá podendo falar?');
  await expect(bia.page.getByRole('button', { name: 'Conversa com Ana Luz' })).toContainText('1');
  await btn(ana, 'Ligar para Bia').click();
  await btn(bia, 'Entrar').click();
  await expect(ana.tile('Bia')).toHaveAttribute('data-status', 'connected');
  await expect(bia.page.getByText('tá podendo falar?')).toBeVisible();
  await shot(ana, 's11-ligacao-1440');
  await btn(bia, 'Sair da chamada').click();
  await expect(bia.page.getByText('está na voz desta conversa.')).toBeVisible();
  await btn(ana, 'Sair da chamada').click();
});

test('aparência e atalhos valem depois de recarregar', async () => {
  await btn(ana, 'Configurações').click();
  await ana.page.getByRole('button', { name: 'Aparência' }).click();
  await shot(ana, 's12-aparencia-1440');
  await ana.page.getByRole('radio', { name: 'Papel' }).check({ force: true });
  await ana.page.getByRole('radio', { name: '#4fb39a' }).check({ force: true });
  await expect(ana.page.locator('body')).toHaveCSS('background-color', 'rgb(243, 240, 234)');
  await ana.page.getByRole('button', { name: 'Atalhos' }).click();
  await btn(ana, 'Mudar atalho: Ir para uma conversa ou canal').click();
  await ana.page.keyboard.press('Control+j');
  await ana.page.waitForTimeout(900);
  await btn(ana, 'Fechar').click();
  await ana.page.evaluate(() => localStorage.clear());
  await ana.page.reload();
  await expect(ana.page.locator('body')).toHaveCSS('background-color', 'rgb(243, 240, 234)');
  await ana.page.keyboard.press('Control+j');
  await ana.page.getByRole('textbox', { name: /Nome da pessoa/ }).fill('ger');
  await shot(ana, 's13-ir-para-1440');
  await ana.page.keyboard.press('Enter');
  await expect(ana.page.getByRole('heading', { name: 'geral', exact: true })).toBeVisible();
  await shot(ana, 's14-tema-papel-1440');
});

test('trocar o nome avisa todo mundo', async () => {
  await btn(bia, 'Configurações').click();
  await bia.page.getByRole('textbox', { name: 'Nome' }).fill('Bianca');
  await bia.page.keyboard.press('Enter');
  await expect(ana.page.getByRole('complementary', { name: 'Pessoas' }).getByRole('button', { name: /Bianca/ })).toBeVisible();
  await shot(bia, 's15-conta-1440');
  await btn(bia, 'Fechar').click();
});

test('no celular: lista de canais, canal, voz e configurações', async () => {
  cel = await Person.open('Gustavo', server.url, { phone: true, path: new URL(invite).pathname });
  people.push(cel);
  await btn(cel, 'Entrar no servidor').click();
  await expect(cel.page.getByRole('navigation', { name: /Canais de/ })).toBeVisible();
  await shot(cel, 'm1-servidor-390');
  await btn(cel, 'geral').click();
  await say(cel, 'cheguei 🙌');
  await shot(cel, 'm2-canal-390');
  expect(await smallButtons(cel)).toEqual([]);
  await btn(cel, 'Pessoas do servidor').click();
  await shot(cel, 'm3-pessoas-390');
  await btn(cel, 'Pessoas do servidor').click();
  await btn(cel, 'Voltar para os canais').click();
  await btn(cel, 'Lobby').click();
  await expect(btn(cel, 'Sair da chamada')).toBeVisible();
  await shot(cel, 'm4-voz-390');
  await cel.page.getByRole('button', { name: /Voltar para o início/ }).click();
  await shot(cel, 'm5-voz-minimizada-390');
  await btn(cel, 'Sair da chamada').click();
  await btn(cel, 'Configurações').click();
  await shot(cel, 'm6-config-390');
  await cel.page.getByRole('button', { name: 'Aparência' }).click();
  await shot(cel, 'm7-aparencia-390');
  await btn(cel, 'Fechar').or(btn(cel, 'Voltar')).first().click();
  await btn(cel, 'Fechar').click();
  await btn(cel, 'Início').click();
  await shot(cel, 'm8-inicio-390');
});

test('nenhum erro no console', () => {
  expect(people.flatMap((p) => p.errors).filter((e) => !/WebSocket connection to|Failed to load resource|swiftshader|GPU stall|WebGL/i.test(e))).toEqual([]);
});
