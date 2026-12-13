import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  defaultAuthStorageKey,
  isOptionalAuthPath,
  isPermanentRefreshError,
  isPrimaryAuthStorageKey,
  isPublicNoAuthPath,
  isSessionExpiringSoon,
  isValidStoredSession,
  rolesFromToken,
} from './auth-policy';

function makeJwt(payload: Record<string, unknown>): string {
  const b64 = (obj: object) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;
}

describe('auth-policy', () => {
  it('decodes unpadded base64url JWT roles and falls back safely', () => {
    assert.deepEqual(rolesFromToken(makeJwt({ app_roles: ['restaurant', 'customer'] })), [
      'restaurant',
      'customer',
    ]);
    assert.deepEqual(rolesFromToken(makeJwt({ sub: 'u1' })), ['customer']);
    assert.deepEqual(rolesFromToken(undefined), []);
    assert.deepEqual(rolesFromToken('not-a-jwt'), []);
  });

  it('detects expiring and expired sessions accurately', () => {
    const now = 1_700_000_000_000;
    const nowSec = Math.floor(now / 1000);
    assert.equal(isSessionExpiringSoon({ expires_at: nowSec - 60 }, 90_000, now), true);
    assert.equal(isSessionExpiringSoon({ expires_at: nowSec + 30 }, 90_000, now), true);
    assert.equal(isSessionExpiringSoon({ expires_at: nowSec + 300 }, 90_000, now), false);
    assert.equal(isSessionExpiringSoon({ expires_at: null }, 90_000, now), false);
  });

  it('validates stored session shape before preserving signed-in state', () => {
    assert.equal(
      isValidStoredSession({ access_token: 'acc', refresh_token: 'ref', expires_at: 123 }),
      true,
    );
    assert.equal(isValidStoredSession({ access_token: 'acc', refresh_token: '' }), false);
    assert.equal(isValidStoredSession({ access_token: 'acc' }), false);
    assert.equal(isValidStoredSession(null), false);
  });

  it('distinguishes permanent token revocation from transient or missing-session errors', () => {
    assert.equal(
      isPermanentRefreshError({ name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' }),
      false,
    );
    assert.equal(
      isPermanentRefreshError({ name: 'AuthRetryableFetchError', status: 0, message: 'Network error' }),
      false,
    );
    assert.equal(isPermanentRefreshError({ status: 400, message: 'Bad request' }), false);
    assert.equal(isPermanentRefreshError({ status: 401, message: 'Unauthorized' }), false);
    assert.equal(
      isPermanentRefreshError({ status: 400, code: 'refresh_token_not_found', message: 'Invalid Refresh Token' }),
      true,
    );
    assert.equal(
      isPermanentRefreshError({ status: 400, code: 'refresh_token_already_used', message: 'Already used' }),
      true,
    );
    assert.equal(isPermanentRefreshError({ status: 400, code: 'session_not_found' }), true);
    assert.equal(isPermanentRefreshError({ status: 400, message: 'Invalid Refresh Token: Already Used' }), true);
  });

  it('classifies public, optional-auth, and protected endpoints', () => {
    assert.equal(isPublicNoAuthPath('/app-config/restaurant'), true);
    assert.equal(isPublicNoAuthPath('/auth/firebase-phone'), true);
    assert.equal(isPublicNoAuthPath('/partner/orders'), false);
    assert.equal(isOptionalAuthPath('/home-feed?lat=12.9'), true);
    assert.equal(isOptionalAuthPath('/consent'), true);
    assert.equal(isOptionalAuthPath('/me'), false);
  });

  it('derives the default Supabase auth storage key and filters auxiliary keys', () => {
    assert.equal(
      defaultAuthStorageKey('https://xjqexaikumyjchtiqcln.supabase.co'),
      'sb-xjqexaikumyjchtiqcln-auth-token',
    );
    assert.equal(isPrimaryAuthStorageKey('sb-xjqexaikumyjchtiqcln-auth-token'), true);
    assert.equal(isPrimaryAuthStorageKey('sb-xjqexaikumyjchtiqcln-auth-token-user'), false);
    assert.equal(isPrimaryAuthStorageKey('sb-xjqexaikumyjchtiqcln-auth-token-code-verifier'), false);
  });
});
