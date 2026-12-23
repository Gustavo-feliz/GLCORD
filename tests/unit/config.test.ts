import { afterEach, expect, test } from 'vitest';
import { loadConfig } from '../../server/config.ts';

const before = { ...process.env };
afterEach(() => void (process.env = { ...before }));

test('no Railway com TCP Proxy, site e repetidor não disputam a mesma porta', () => {
  Object.assign(process.env, { PORT: '3478', RAILWAY_TCP_PROXY_DOMAIN: 'x.proxy.rlwy.net', RAILWAY_TCP_PROXY_PORT: '11820', RAILWAY_TCP_APPLICATION_PORT: '3478' });
  expect(loadConfig()).toMatchObject({ port: 8080, relay: { port: 3478, address: 'x.proxy.rlwy.net:11820' } });
  process.env.PORT = '8080';
  expect(loadConfig()).toMatchObject({ port: 8080, relay: { port: 3478 } });
});

test('sem repetidor, vale a porta pedida', () => {
  process.env.PORT = '3478';
  delete process.env.RELAY_PUBLIC;
  expect(loadConfig()).toMatchObject({ port: 3478, relay: null });
});
