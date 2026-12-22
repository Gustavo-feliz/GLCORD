import { chromium, expect, test } from '@playwright/test';
import { launchOptions, Person, Server } from './kit.ts';

test('chamada cheia: 8 pessoas, cada uma ligada às outras 7, e a nona é avisada', async () => {
  test.setTimeout(240_000);
  const server = new Server(3214);
  await server.start();
  const browser = await chromium.launch(launchOptions);
  try {
    const people: Person[] = [];
    let code = '';
    for (let i = 1; i <= 8; i++) {
      const p = await Person.open(`Pessoa${i}`, server.url, { browser });
      people.push(p);
      if (i > 1) await p.enter(code);
      else {
        await p.page.getByRole('button', { name: 'Criar chamada' }).click();
        code = await p.code();
        await p.join();
      }
    }
    for (const p of people) await expect(p.page.locator('[data-status="connected"]')).toHaveCount(7, { timeout: 30_000 });
    await people[0]!.hears(7);
    await people[7]!.hears(7);
    const extra = await Person.open('Pessoa9', server.url, { browser });
    await extra.page.goto(`${server.url}/c/${code}`);
    await extra.page.getByRole('button', { name: 'Entrar na chamada' }).click();
    await expect(extra.page.getByText('A chamada está cheia. Cabem 8 pessoas.')).toBeVisible();
    await people[0]!.page.screenshot({ path: 'tests/e2e/.tmp/prints/17-oito-1440.png' });
  } finally {
    await browser.close();
    await server.stop();
  }
});
