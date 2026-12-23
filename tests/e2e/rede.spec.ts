import { expect, test } from '@playwright/test';
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Person, Server, launchOptions } from './kit.ts';

/**
 * Redes de verdade, separadas: cada navegador roda no próprio namespace do Linux, com o próprio IP,
 * e o teste corta os pacotes no firewall. Precisa de root. Rode: REDE=1 npx playwright test rede
 */
test.skip(!process.env.REDE, 'só no Linux, como root, com REDE=1');
test.describe.configure({ mode: 'serial' });

const sh = (command: string) => execSync(command, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const quiet = (command: string) => {
  try { sh(command); } catch { /* já não existia */ }
};
const HOST = '10.77.0.1';
const HTTPS = 8443;
const dir = process.env.REDE ? mkdtempSync(path.join(tmpdir(), 'rede-')) : '';
const server = new Server(3212, { TURN_URLS: '', STUN_URLS: '' });
let proxy: https.Server;
let turn: ChildProcess | undefined;
const people: Person[] = [];

function cleanup() {
  for (const n of [1, 2, 3]) {
    quiet(`ip netns del gl${n}`);
    quiet(`ip link del glv${n}`);
    for (const chain of ['INPUT', 'FORWARD']) for (let i = 0; i < 4; i++) quiet(`iptables -D ${chain} -s 10.77.${n}.0/24 -j DROP`);
  }
  for (let i = 0; i < 4; i++) quiet('iptables -D FORWARD -s 10.77.0.0/16 -d 10.77.0.0/16 -j DROP');
  quiet('ip addr del 10.77.0.1/32 dev lo');
}

test.beforeAll(async () => {
  if (!process.env.REDE) return;
  cleanup();
  sh(`ip addr add ${HOST}/32 dev lo`);
  sh('sysctl -qw net.ipv4.ip_forward=1');
  for (const n of [1, 2, 3]) {
    sh(`ip netns add gl${n} && ip link add glv${n} type veth peer name eth0 netns gl${n}`);
    sh(`ip addr add 10.77.${n}.1/24 dev glv${n} && ip link set glv${n} up`);
    sh(`ip netns exec gl${n} sh -c "ip link set lo up; ip addr add 10.77.${n}.2/24 dev eth0; ip link set eth0 up; ip route add default via 10.77.${n}.1"`);
    writeFileSync(`${dir}/chrome${n}`, `#!/bin/sh\nexec ip netns exec gl${n} ${launchOptions.executablePath} "$@"\n`);
    chmodSync(`${dir}/chrome${n}`, 0o755);
  }
  // Um proxy HTTPS na frente, no lugar do Tailscale ou do Caddy.
  sh(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${dir}/k.pem -out ${dir}/c.pem -days 2 -subj /CN=${HOST} -addext "subjectAltName=IP:${HOST}"`);
  const headers = (req: http.IncomingMessage) => ({ ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': req.socket.remoteAddress! });
  proxy = https.createServer({ key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) }, (req, res) => {
    const up = http.request({ port: 3212, path: req.url, method: req.method, headers: headers(req) }, (r) => (res.writeHead(r.statusCode!, r.headers), r.pipe(res)));
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  proxy.on('upgrade', (req, socket, head) => {
    const up = net.connect(3212, '127.0.0.1', () => {
      up.write(`GET ${req.url} HTTP/1.1\r\n${Object.entries(headers(req)).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const s of [up, socket]) s.on('error', () => (up.destroy(), socket.destroy()));
  });
  await new Promise<void>((r) => proxy.listen(HTTPS, HOST, r));
  await server.start();
  for (const [i, name] of ['Ana', 'Bia', 'Caio'].entries()) {
    people.push(await Person.open(name, `https://${HOST}:${HTTPS}`, {
      launch: { executablePath: `${dir}/chrome${i + 1}`, args: [...launchOptions.args!, '--ignore-certificate-errors'] },
    }));
  }
});
test.afterAll(async () => {
  if (!process.env.REDE) return;
  await Promise.all(people.map((p) => p.close()));
  turn?.kill();
  proxy.close();
  await server.stop().catch(() => {});
  cleanup();
});

const cut = (n: number) => sh(`iptables -I INPUT -s 10.77.${n}.0/24 -j DROP && iptables -I FORWARD -s 10.77.${n}.0/24 -j DROP`);
const mend = (n: number) => sh(`iptables -D INPUT -s 10.77.${n}.0/24 -j DROP && iptables -D FORWARD -s 10.77.${n}.0/24 -j DROP`);
const linked = async (p: Person, name: string, timeout = 20_000) => expect(p.tile(name)).toHaveAttribute('data-status', 'connected', { timeout });

async function gather(names: Person[]) {
  await names[0]!.page.goto(names[0]!.base);
  await names[0]!.page.getByRole('button', { name: 'Criar chamada' }).click();
  const code = await names[0]!.code();
  await names[0]!.join();
  for (const p of names.slice(1)) await p.enter(code);
}

test('cookie protegido funciona atrás de HTTPS e os três se conectam', async () => {
  const [ana, bia, caio] = people as [Person, Person, Person];
  const cookie = (await ana.context.cookies()).find((c) => c.name === 'glcord');
  expect(cookie).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax' });
  await gather(people);
  for (const p of people) for (const o of people) if (p !== o) await linked(p, o.name);
  await ana.page.getByRole('button', { name: 'Ligar câmera', exact: true }).click();
  await bia.plays('[data-peer="Ana"]');
  await caio.plays('[data-peer="Ana"]');
});

test('10 segundos sem internet: volta sozinho, com som e vídeo', async () => {
  const [ana, bia, caio] = people as [Person, Person, Person];
  await bia.share('Texto nítido');
  await ana.plays('[data-screen="Bia"]');
  cut(2);
  await expect(ana.tile('Bia')).not.toHaveAttribute('data-status', 'connected', { timeout: 12_000 });
  await caio.plays('[data-peer="Ana"]', 1000);
  await ana.page.waitForTimeout(4000);
  mend(2);
  const began = Date.now();
  await linked(ana, 'Bia', 25_000);
  await linked(bia, 'Ana', 25_000);
  await linked(bia, 'Caio', 25_000);
  console.log(`   voltou em ${((Date.now() - began) / 1000).toFixed(1)} s`);
  await bia.plays('[data-peer="Ana"]');
  await ana.plays('[data-screen="Bia"]');
  await bia.hears(2);
  await ana.hears(2);
});

test('45 segundos sem internet: a pessoa sai da lista e volta sozinha', async () => {
  test.setTimeout(180_000);
  const [ana, bia] = people as [Person, Person];
  cut(2);
  await expect(ana.tile('Bia')).toHaveCount(0, { timeout: 60_000 });
  await ana.page.waitForTimeout(3000);
  mend(2);
  await linked(ana, 'Bia', 40_000);
  await linked(bia, 'Ana', 40_000);
  await linked(bia, 'Caio', 40_000);
  await bia.plays('[data-peer="Ana"]');
  await ana.plays('[data-screen="Bia"]');
  await bia.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
});

test('troca de rede (cabo sai e volta com outro IP): reconecta', async () => {
  const [ana, bia] = people as [Person, Person];
  sh('ip netns exec gl2 sh -c "ip link set eth0 down; ip addr del 10.77.2.2/24 dev eth0; sleep 2; ip addr add 10.77.2.9/24 dev eth0; ip link set eth0 up; ip route add default via 10.77.2.1"');
  await expect(ana.tile('Bia')).not.toHaveAttribute('data-status', 'connected', { timeout: 15_000 });
  await linked(ana, 'Bia', 40_000);
  await linked(bia, 'Ana', 40_000);
  await bia.plays('[data-peer="Ana"]');
  await ana.hears(2);
});

test('conexão direta bloqueada e sem TURN: diz com quem falhou', async () => {
  const [ana, bia] = people as [Person, Person];
  sh('iptables -I FORWARD -s 10.77.0.0/16 -d 10.77.0.0/16 -j DROP');
  await gather([ana, bia]);
  await expect(ana.page.getByText(/^Você e Bia não conseguiram se conectar\./)).toBeVisible({ timeout: 40_000 });
  await expect(bia.page.getByText(/^Você e Ana não conseguiram se conectar\./)).toBeVisible({ timeout: 40_000 });
  await expect(ana.tile('Bia')).toContainText('não conectou com você');
  await bia.share('Texto nítido');
  await expect(ana.page.getByText('Você e Bia não conseguiram se conectar, então a tela não chega aqui.')).toBeVisible();
  await bia.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
});

const candidates = (p: Person) => p.page.evaluate(async () => {
  const pc = ((window as any).pcs as RTCPeerConnection[]).find((c) => c.connectionState === 'connected')!;
  const stats = await pc.getStats();
  let id = '';
  stats.forEach((s) => s.type === 'transport' && (id = s.selectedCandidatePairId));
  const pair = stats.get(id);
  return [stats.get(pair.localCandidateId).candidateType, stats.get(pair.remoteCandidateId).candidateType] as string[];
});

test('dois amigos que não se alcançam, um terceiro que alcança os dois: todo mundo se ouve', async () => {
  // O caso real: Ana fala com todos, mas a internet da Bia e a do Caio não deixam uma chegar na outra.
  quiet('iptables -D FORWARD -s 10.77.0.0/16 -d 10.77.0.0/16 -j DROP');
  sh('iptables -I FORWARD -s 10.77.2.0/24 -d 10.77.3.0/24 -j DROP && iptables -I FORWARD -s 10.77.3.0/24 -d 10.77.2.0/24 -j DROP');
  await server.stop();
  Object.assign((server as unknown as { env: Record<string, string> }).env, { RELAY_PUBLIC: `${HOST}:3479`, RELAY_PORT: '3479' });
  await server.start();
  const [ana, bia, caio] = people as [Person, Person, Person];
  await gather(people);
  for (const p of people) for (const o of people) if (p !== o) await linked(p, o.name, 30_000);
  for (const p of people) await p.hears(2);
  expect(await bia.page.evaluate(() => (window as any).pcs.filter((c: RTCPeerConnection) => c.connectionState === 'connected').length)).toBe(2);
  await bia.page.getByRole('button', { name: 'Ligar câmera', exact: true }).click({ timeout: 2000 }).catch(() => {});
  await caio.plays('[data-peer="Bia"]');
  await caio.share('Texto nítido');
  await bia.plays('[data-screen="Caio"]');
  await ana.plays('[data-screen="Caio"]');
  await caio.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
  for (const [a, b] of [[2, 3], [3, 2]]) quiet(`iptables -D FORWARD -s 10.77.${a}.0/24 -d 10.77.${b}.0/24 -j DROP`);
});

test('conexão direta bloqueada com TURN: conecta pelo servidor, com credencial temporária', async () => {
  turn = spawn('turnserver', ['-n', '--listening-ip', HOST, '--relay-ip', HOST, '-p', '3478', '--use-auth-secret', '--static-auth-secret', 'segredo-do-teste', '-r', 'glcord', '--no-tls', '--no-dtls', '--no-cli', '--log-file', `${dir}/turn.log`, '--simple-log'], { stdio: 'ignore' });
  quiet('iptables -D FORWARD -s 10.77.0.0/16 -d 10.77.0.0/16 -j DROP');
  sh('iptables -I FORWARD -s 10.77.0.0/16 -d 10.77.0.0/16 -j DROP');
  await server.stop();
  Object.assign((server as unknown as { env: Record<string, string> }).env, { TURN_URLS: `turn:${HOST}:3478?transport=udp`, TURN_SECRET: 'segredo-do-teste', RELAY_PUBLIC: '' });
  await server.start();
  const [ana, bia] = people as [Person, Person];
  await gather([ana, bia]);
  await linked(ana, 'Bia', 30_000);
  await ana.page.getByRole('button', { name: 'Ligar câmera', exact: true }).click({ timeout: 2000 }).catch(() => {});
  await bia.plays('[data-peer="Ana"]');
  await ana.hears(1);
  const types = await candidates(ana);
  expect(types).toContain('relay');
});
