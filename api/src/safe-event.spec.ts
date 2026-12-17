import type { Event } from '@sentry/node';
import { safeEvent, safeSpan } from './safe-event';

describe('Sentry privacy boundary', () => {
  it('keeps a useful failure location and correlation ID, not provider or customer data', () => {
    const marker = 'private-fixture';
    const id = '9e5ec140-4177-4b85-a934-c2b239cee011';
    const event: Event = {
      transaction: 'DELETE /me/devices/' + marker,
      request: { headers: { authorization: marker }, data: marker, cookies: { session: marker } },
      breadcrumbs: [{ message: marker }], message: marker, user: { id, email: marker },
      tags: { request_id: id, method: 'DELETE', untrusted: marker }, extra: { nested: { marker } },
      exception: { values: [{
        type: 'TypeError', value: marker,
        mechanism: { type: 'auto', handled: false, data: { marker } },
        stacktrace: { frames: [{
          filename: '/path/' + marker + '/main.js?key=' + marker, function: 'checkout',
          lineno: 47, vars: { marker }, context_line: marker,
        }] },
      }] },
    };
    const result = safeEvent(event);
    expect(JSON.stringify(result)).not.toContain(marker);
    expect(result.user).toBeUndefined();
    expect(result.tags).toEqual({ request_id: id, method: 'DELETE', area: 'me' });
    expect(result.exception?.values?.[0]).toMatchObject({
      type: 'TypeError', mechanism: { handled: false },
      stacktrace: { frames: [{ filename: 'main.js', function: 'checkout', lineno: 47 }] },
    });
  });

  it('retains timing and HTTP status but not URLs, database statements or links in streamed spans', () => {
    expect(safeSpan({
      name: 'POST /webhooks/private', start_timestamp: 101, end_timestamp: 102,
      attributes: { 'sentry.op': 'http.server', 'http.response.status_code': 503, 'db.statement': 'private' },
      links: [{ attributes: { url: 'private' } }],
    })).toEqual({
      name: 'http.server /webhooks', start_timestamp: 101, end_timestamp: 102,
      attributes: { 'sentry.op': 'http.server', 'http.response.status_code': 503 },
    });
  });
});
