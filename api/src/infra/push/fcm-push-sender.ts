import { Logger } from '@nestjs/common';
import type { App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { PushMessage, PushSender } from './push-sender';

const FCM_MULTICAST_LIMIT = 500;

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

export class FcmPushSender implements PushSender {
  private readonly logger = new Logger(FcmPushSender.name);

  constructor(private readonly app: App) {}

  async send(tokens: string[], message: PushMessage) {
    const uniqueTokens = [...new Set(tokens.filter(Boolean))];
    if (!uniqueTokens.length) return { invalidTokens: [] };

    const channel = message.channel ?? 'updates';
    const ringing = channel === 'orders' || channel === 'offers';
    const call = channel === 'calls';
    const data = {
      ...message.data,
      channel,
      // data-only call pushes carry their own text for the app to render
      ...(call ? { title: message.title, body: message.body } : {}),
    };
    const ttl = message.ttlSeconds ? message.ttlSeconds * 1000 : undefined;
    const invalidTokens: string[] = [];
    const messaging = getMessaging(this.app);

    for (let offset = 0; offset < uniqueTokens.length; offset += FCM_MULTICAST_LIMIT) {
      const batch = uniqueTokens.slice(offset, offset + FCM_MULTICAST_LIMIT);
      const res = await messaging.sendEachForMulticast({
        tokens: batch,
        // Android incoming calls are data-only: the app's background handler draws a full
        // call notification with Answer/Decline instead of a plain banner.
        ...(call ? {} : { notification: { title: message.title, body: message.body } }),
        data,
        android: {
          priority: 'high',
          ...(ttl ? { ttl } : {}),
          ...(call
            ? {}
            : {
                notification: {
                  channelId: channel,
                  sound: ringing ? 'order_ring' : 'default',
                },
              }),
        },
        apns: {
          headers: { 'apns-priority': '10' },
          payload: {
            aps: {
              ...(call ? { alert: { title: message.title, body: message.body } } : {}),
              sound: ringing || call ? 'order_ring.wav' : 'default',
              ...(ringing || call ? { 'interruption-level': 'time-sensitive' } : {}),
            },
          },
        },
      });
      res.responses.forEach((r, i) => {
        if (!r.success && r.error && INVALID_TOKEN_CODES.has(r.error.code)) {
          invalidTokens.push(batch[i]);
        } else if (!r.success) {
          this.logger.warn(`push failed: ${r.error?.code} ${r.error?.message}`);
        }
      });
    }

    return { invalidTokens };
  }
}
