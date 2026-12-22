import { createHmac } from 'node:crypto';
import type { IceServer } from '../shared/types.ts';
import type { Config } from './config.ts';

const TURN_TTL_SECONDS = 12 * 60 * 60;

/** Credencial temporária no padrão do coturn (use-auth-secret): usuário = validade, senha = HMAC. */
export function iceServers(config: Config, userId: string, now = Date.now()): IceServer[] {
  const servers: IceServer[] = config.stunUrls.length ? [{ urls: config.stunUrls }] : [];
  if (config.turnUrls.length) {
    const username = `${Math.floor(now / 1000) + TURN_TTL_SECONDS}:${userId}`;
    servers.push({ urls: config.turnUrls, username, credential: createHmac('sha1', config.turnSecret).update(username).digest('base64') });
  }
  return servers;
}
