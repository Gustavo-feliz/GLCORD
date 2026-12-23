import type { IceServer } from '../shared/types.ts';
import type { Config } from './config.ts';
import { relayPassword } from './relay.ts';

const TURN_TTL_SECONDS = 12 * 60 * 60;

/** Credenciais temporárias no padrão do coturn (use-auth-secret): usuário = validade, senha = HMAC. */
export function iceServers(config: Config, userId: string, now = Date.now()): IceServer[] {
  const servers: IceServer[] = config.stunUrls.length ? [{ urls: config.stunUrls }] : [];
  const username = `${Math.floor(now / 1000) + TURN_TTL_SECONDS}:${userId}`;
  if (config.turnUrls.length) servers.push({ urls: config.turnUrls, username, credential: relayPassword(config.turnSecret, username) });
  if (config.relay) servers.push({ urls: [`turn:${config.relay.address}?transport=tcp`], username, credential: relayPassword(config.relay.secret, username) });
  return servers;
}
