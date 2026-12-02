import { createHmac } from 'node:crypto';
import { iceServersFor } from './ice-servers';

const base = { TURN_URLS: undefined, TURN_SECRET: undefined, STUN_URLS: undefined, TURN_CREDENTIAL_TTL_S: 3600 };

describe('iceServersFor', () => {
  it('falls back to a public STUN server in development', () => {
    expect(iceServersFor(base, 'u1')).toEqual([{ urls: ['stun:stun.l.google.com:19302'] }]);
  });

  it('issues coturn REST credentials that expire and derives STUN from the TURN host', () => {
    const env = {
      ...base,
      TURN_URLS: 'turn:turn.example.com:3478?transport=udp, turns:turn.example.com:5349',
      TURN_SECRET: 's3cret',
    };
    const [stun, turn] = iceServersFor(env, 'user-1', 1_000_000_000);
    expect(stun.urls).toEqual(['stun:turn.example.com:3478']);
    expect(turn.urls).toHaveLength(2);
    expect(turn.username).toBe(`${1_000_000 + 3600}:user-1`);
    expect(turn.credential).toBe(
      createHmac('sha1', 's3cret').update(turn.username!).digest('base64'),
    );
  });

  it('never hands out TURN without a secret', () => {
    const servers = iceServersFor({ ...base, TURN_URLS: 'turn:t.example.com:3478' }, 'u');
    expect(servers.every((s) => !s.credential)).toBe(true);
  });
});
