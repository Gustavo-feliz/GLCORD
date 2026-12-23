import { expect, test } from '@playwright/test';
import path from 'node:path';
import { Person, Server } from './kit.ts';

// O repetidor de verdade, nesta máquina: serve para conferir "Passar sempre pelo repetidor".
const server = new Server(3216, { RELAY_PUBLIC: '127.0.0.1:3478', RELAY_PORT: '3478' });
let ana: Person, bia: Person, id = '';

test.describe.configure({ mode: 'serial' });
test.setTimeout(60_000);
test.beforeAll(async () => {
  await server.start();
  [ana, bia] = [await Person.open('Ana Luz', server.url), await Person.open('Bia', server.url)];
});
test.afterAll(async () => {
  await Promise.all([ana, bia].map((p) => p?.close()));
  await server.stop();
});

const btn = (p: Person, name: string | RegExp) => p.page.getByRole('button', { name, exact: true });
const item = (p: Person, name: string) => p.page.getByRole('menuitem', { name });
const api = (p: Person, method: string, url: string, body?: unknown) => p.page.evaluate(async ([m, u, b]) =>
  (await fetch(u as string, { method: m as string, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [method, url, body] as const);
const say = async (p: Person, text: string) => {
  const box = p.page.getByRole('textbox', { name: 'Mensagem' });
  await box.fill(text);
  await box.press('Enter');
  await expect(box).toHaveValue('');
};
const people = (p: Person) => p.page.getByRole('complementary', { name: 'Pessoas' });
const settings = async (p: Person, page: string) => {
  await btn(p, 'Configurações').click();
  await p.page.getByRole('navigation', { name: 'Configurações' }).getByRole('button', { name: page, exact: true }).click();
};

test('aviso de quem chegou e apelido pelo botão direito', async () => {
  id = (await api(ana, 'POST', '/api/servers', { name: 'Turma', color: '#4fb39a', template: 'amigos' })).id;
  await ana.page.goto(`${server.url}/s/${id}`);
  await ana.page.getByRole('navigation', { name: 'Servidores' }).getByRole('button', { name: 'Turma' }).click({ button: 'right' });
  await item(ana, 'Copiar link do convite').click();
  await expect(ana.page.getByText('Link copiado.')).toBeVisible();
  await bia.page.goto(await ana.page.evaluate(() => navigator.clipboard.readText()));
  await btn(bia, 'Entrar no servidor').click();
  await expect(ana.page.getByText('Bia entrou no servidor.')).toBeVisible();

  await people(ana).getByRole('button', { name: /Bia/ }).click({ button: 'right' });
  await item(ana, 'Mudar apelido').click();
  await ana.page.getByRole('dialog').getByRole('textbox').fill('Bibi');
  await ana.page.keyboard.press('Enter');
  await expect(people(bia).getByRole('button', { name: /Bibi/ })).toBeVisible();
  await say(ana, 'oi @Bibi :)');
  await expect(bia.page.locator('article').last()).toContainText('oi @Bibi 🙂');
});

test('emoji próprio aparece como imagem', async () => {
  await btn(ana, 'Opções de Turma').click();
  await btn(ana, 'Configurações do servidor').click();
  await ana.page.getByRole('dialog').getByRole('button', { name: 'Emojis', exact: true }).click();
  await ana.page.getByLabel('Imagem do emoji').setInputFiles(path.resolve('tests/e2e/.tmp/foto.png'));
  await ana.page.getByRole('textbox', { name: 'Nome' }).fill('festa');
  await btn(ana, 'Adicionar').click();
  await expect(ana.page.getByText(':festa:')).toBeVisible();
  await btn(ana, 'Fechar').click();
  await ana.page.getByRole('textbox', { name: 'Mensagem' }).pressSequentially('bora :fes');
  await ana.page.getByRole('option', { name: /festa/ }).click();
  await ana.page.keyboard.press('Enter');
  const image = bia.page.locator('article').last().getByRole('img', { name: ':festa:' });
  await expect(image).toBeVisible();
  expect(await image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
});

test('canal privado some, modo lento avisa e castigo fecha o campo', async () => {
  await btn(ana, 'vídeos').click({ button: 'right' });
  await item(ana, 'Editar canal').click();
  await ana.page.getByRole('switch', { name: /Canal privado/ }).check();
  await expect(btn(bia, 'vídeos')).toHaveCount(0);
  await btn(ana, 'Fechar').click();
  await btn(ana, 'geral').click({ button: 'right' });
  await item(ana, 'Editar canal').click();
  await ana.page.getByLabel(/^Modo lento/).selectOption({ label: '5 segundos' });
  await btn(ana, 'Fechar').click();
  await expect(bia.page.getByText('Modo lento, 5 s')).toBeVisible();

  await people(ana).getByRole('button', { name: /Bibi/ }).click({ button: 'right' });
  await item(ana, 'Colocar de castigo').click();
  await item(ana, '1 minuto').click();
  await expect(bia.page.getByText(/Você está de castigo aqui até/)).toBeVisible();
  await expect(bia.page.getByRole('textbox', { name: 'Mensagem' })).toHaveCount(0);
  await people(ana).getByRole('button', { name: /Bibi/ }).click({ button: 'right' });
  await item(ana, 'Tirar do castigo').click();
  await expect(bia.page.getByRole('textbox', { name: 'Mensagem' })).toBeVisible();
});

test('reação na chamada, levar para outro canal e tirar da voz', async () => {
  await btn(ana, 'Sala').click();
  await btn(bia, 'Sala').click();
  await expect(ana.tile('Bia')).toHaveAttribute('data-status', 'connected');
  await btn(bia, 'Reações e sons').click();
  await btn(bia, 'Buzina').click();
  await bia.page.getByRole('button', { name: /^Mandar/ }).first().click();
  await expect(ana.tile('Bia').locator('.flutua')).toBeVisible();
  await expect(ana.tile('Bia').locator('.flutua')).toHaveCount(0);
  await bia.page.keyboard.press('Escape');

  await ana.tile('Bia').click({ button: 'right' });
  await item(ana, 'Levar para outro canal').click();
  await item(ana, 'Cinema').click();
  await expect(bia.page.getByRole('heading', { name: 'Cinema' })).toBeVisible();
  await expect(ana.tile('Bia')).toHaveCount(0);
  await btn(ana, 'Cinema').click();
  await expect(ana.tile('Bia')).toHaveAttribute('data-status', 'connected');
});

test('passar pelo repetidor: troca no meio da chamada, com som dos dois lados', async () => {
  await expect.poll(() => ana.page.evaluate(() => (window as any).pcs.length)).toBeGreaterThan(0);
  await btn(ana, 'Detalhes da conexão').click();
  await expect(ana.page.getByText('Direto entre vocês')).toBeVisible();
  await ana.page.keyboard.press('Escape');
  await settings(ana, 'Voz e vídeo');
  await ana.page.getByRole('switch', { name: /Passar sempre pelo repetidor/ }).check();
  await btn(ana, 'Fechar').click();
  await btn(ana, 'Detalhes da conexão').click();
  await expect(ana.page.getByText('Pelo repetidor do site')).toBeVisible({ timeout: 20_000 });
  await ana.page.keyboard.press('Escape');
  await ana.hears(1);
  await bia.hears(1);
  await ana.tile('Bia').click({ button: 'right' });
  await item(ana, 'Tirar da voz').click();
  await expect(btn(bia, 'Sair da chamada')).toHaveCount(0);
  await btn(ana, 'Sair da chamada').click();
});

test('configurações: busca, streamer, voz alta, exportar e tema antigo', async () => {
  await btn(ana, 'geral').click();
  await btn(ana, 'Configurações').click();
  await ana.page.getByLabel('Buscar configuração').fill('ruido');
  await expect(ana.page.getByRole('navigation', { name: 'Configurações' }).getByRole('button')).toHaveCount(2);
  await ana.page.getByLabel('Buscar configuração').fill('');
  await ana.page.getByRole('button', { name: 'Acessibilidade', exact: true }).click();
  await ana.page.getByRole('radio', { name: 'Da conversa aberta' }).check();
  await ana.page.getByRole('button', { name: 'Avançado', exact: true }).click();
  const [file] = await Promise.all([ana.page.waitForEvent('download'), btn(ana, 'Baixar arquivo').click()]);
  await btn(ana, 'Voltar tudo ao padrão').click();
  await ana.page.getByRole('dialog', { name: 'Tem certeza?' }).getByRole('button', { name: 'Voltar tudo ao padrão' }).click();
  await ana.page.getByLabel('Arquivo de configurações').setInputFiles(await file.path());
  await expect(ana.page.getByText('Configurações aplicadas.')).toBeVisible();
  await ana.page.getByRole('button', { name: 'Modo streamer', exact: true }).click();
  await ana.page.getByRole('switch', { name: 'Modo streamer' }).check();
  await expect(ana.page.getByText('Está valendo agora.')).toBeVisible();
  await btn(ana, 'Fechar').click();
  await btn(ana, 'Opções de Turma').click();
  await btn(ana, 'Convidar pessoas').click();
  await expect(ana.page.getByText('SV-••••-••')).toBeVisible();
  await btn(ana, 'Fechar').click();
  await settings(ana, 'Modo streamer');
  await ana.page.getByRole('switch', { name: 'Modo streamer' }).uncheck();
  await btn(ana, 'Fechar').click();
  await ana.page.evaluate(() => {
    const spoken: string[] = ((window as any).spoken = []);
    speechSynthesis.speak = (u) => void spoken.push(u.text);
  });
  await btn(bia, 'geral').click();
  await say(bia, 'lê isso https://example.com');
  await expect.poll(() => ana.page.evaluate(() => (window as any).spoken)).toEqual([expect.stringMatching(/lê isso um link/)]);

  // Quem já usava o site com o visual antigo de fábrica recebe o novo; quem tinha escolhido outro tema, não.
  for (const [old, color] of [[{ theme: 'tinta' }, 'rgb(43, 44, 49)'], [{ theme: 'mar' }, 'rgb(15, 26, 28)']] as const) {
    await api(bia, 'PUT', '/api/me/settings', old);
    await bia.page.evaluate(() => localStorage.clear());
    await bia.page.reload();
    await expect(bia.page.locator('body')).toHaveCSS('background-color', color);
  }
});

test('nenhum erro no console', () => {
  expect([ana, bia].flatMap((p) => p.errors).filter((e) => !/WebSocket connection to|Failed to load resource|swiftshader|GPU stall|WebGL/i.test(e))).toEqual([]);
});
