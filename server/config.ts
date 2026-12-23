import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MAX_UPLOAD_MB } from '../shared/constants.ts';

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  webDir: string;
  signupCode: string;
  maxUploadBytes: number;
  stunUrls: string[];
  turnUrls: string[];
  turnSecret: string;
  /** Chave da API do YouTube, só para buscar música pelo nome. Vazia = só por link. */
  youtubeKey: string;
  /** O repetidor de chamadas que roda junto com o site. null = desligado. */
  relay: { port: number; address: string; secret: string } | null;
  /** Tempo que uma pessoa sem conexão continua na chamada antes de sair. */
  reconnectGraceMs: number;
}

const list = (value: string | undefined) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function positive(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} precisa ser um número maior que zero. Está "${raw}".`);
  return value;
}

/** No Railway, basta criar o TCP Proxy: o endereço dele chega sozinho por estas variáveis. */
function relayFromEnv(): Config['relay'] {
  const { RELAY_PUBLIC, RAILWAY_TCP_PROXY_DOMAIN: domain, RAILWAY_TCP_PROXY_PORT: port, RAILWAY_TCP_APPLICATION_PORT: inner } = process.env;
  const address = RELAY_PUBLIC?.trim() || (domain && port ? `${domain}:${port}` : '');
  if (!address) return null;
  if (!/^(\[[\da-f:]+\]|[\w.-]+):\d+$/i.test(address)) throw new Error(`RELAY_PUBLIC precisa ser endereço:porta. Está "${address}".`);
  return { address, port: positive('RELAY_PORT', Number(inner) || 3478), secret: randomBytes(24).toString('hex') };
}

export function loadConfig(): Config {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const turnUrls = list(process.env.TURN_URLS);
  const turnSecret = process.env.TURN_SECRET?.trim() ?? '';
  if (turnUrls.length > 0 && !turnSecret) throw new Error('TURN_URLS está preenchido, mas falta o TURN_SECRET no .env.');
  const relay = relayFromEnv();
  let port = positive('PORT', 3000);
  // Com o TCP Proxy criado, o Railway manda em PORT a porta do proxy, que é a do repetidor. O site fica na 8080, para onde aponta o domínio.
  if (relay?.port === port) port = port === 8080 ? 3000 : 8080;
  return {
    host: process.env.HOST?.trim() || '0.0.0.0',
    port,
    dataDir: path.resolve(process.env.DATA_DIR?.trim() || 'data'),
    webDir: path.resolve('dist/web'),
    signupCode: process.env.SIGNUP_CODE?.trim() ?? '',
    maxUploadBytes: Math.floor(positive('MAX_UPLOAD_MB', MAX_UPLOAD_MB) * 1024 * 1024),
    stunUrls: list(process.env.STUN_URLS ?? 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478'),
    turnUrls,
    turnSecret,
    youtubeKey: process.env.YOUTUBE_API_KEY?.trim() ?? '',
    relay,
    reconnectGraceMs: 30_000,
  };
}
