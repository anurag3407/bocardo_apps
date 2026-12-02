import { createHmac } from 'node:crypto';
import type { Env } from '../../config/env';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

const DEV_STUN = ['stun:stun.l.google.com:19302'];

/**
 * ICE servers for one call participant. TURN credentials use coturn's REST scheme
 * (`use-auth-secret`): username = "<expiry>:<user>", password = base64(HMAC-SHA1(secret, username)),
 * so the relay needs no per-user state and leaked credentials expire on their own.
 */
export function iceServersFor(
  env: Pick<Env, 'TURN_URLS' | 'TURN_SECRET' | 'STUN_URLS' | 'TURN_CREDENTIAL_TTL_S'>,
  userId: string,
  nowMs = Date.now(),
): IceServer[] {
  const turn = split(env.TURN_URLS);
  const stun = split(env.STUN_URLS);
  const servers: IceServer[] = [];

  const stunUrls = stun.length ? stun : turn.length ? stunFromTurn(turn) : DEV_STUN;
  if (stunUrls.length) servers.push({ urls: stunUrls });

  if (turn.length && env.TURN_SECRET) {
    const expiry = Math.floor(nowMs / 1000) + env.TURN_CREDENTIAL_TTL_S;
    const username = `${expiry}:${userId}`;
    const credential = createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');
    servers.push({ urls: turn, username, credential });
  }
  return servers;
}

const split = (v?: string) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** turn:host:3478?transport=udp → stun:host:3478 (coturn answers STUN on the same port). */
function stunFromTurn(turn: string[]): string[] {
  const out = new Set<string>();
  for (const url of turn) {
    const m = /^turns?:([^?]+)/.exec(url);
    if (m && url.startsWith('turn:')) out.add(`stun:${m[1]}`);
  }
  return [...out];
}
