import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { from, Observable, of, switchMap, tap, catchError, throwError } from 'rxjs';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/request-context';

type Stored =
  | { state: 'processing'; fingerprint: string }
  | { state: 'done'; body: unknown; fingerprint: string };

const PROCESSING_TTL_S = 180;
const RESULT_TTL_S = 24 * 60 * 60;

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(@Inject(KV_STORE) private readonly kv: KvStore) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = ctx.switchToHttp().getRequest<AppRequest>();
    const header = request.headers['idempotency-key'];
    const key = Array.isArray(header) ? header[0] : header;
    if (!key || key.length < 8 || key.length > 128) {
      throw AppError.badRequest(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Idempotency-Key header (8-128 chars) is required',
      );
    }

    // Bind the key to the concrete path *and* body: reusing one key for a
    // different order/action must error, never replay the first response.
    const fingerprint = createHash('sha256')
      .update(`${request.method}:${request.url}:${JSON.stringify(request.body ?? {})}`)
      .digest('hex')
      .slice(0, 24);
    const storeKey = `idem:${request.user?.id ?? 'anon'}:${request.method}:${request.url}:${key}`;

    let acquired: boolean;
    try {
      acquired = await this.kv.set(
        storeKey,
        { state: 'processing', fingerprint } satisfies Stored,
        { ttlSeconds: PROCESSING_TTL_S, onlyIfAbsent: true },
      );
    } catch (err) {
      // A cache outage must not take money/state mutations down.
      this.logger.warn(`idempotency store unavailable, executing without replay: ${(err as Error).message}`);
      return next.handle();
    }

    if (acquired) {
      return next.handle().pipe(
        tap((body) => {
          void this.kv
            .set(storeKey, { state: 'done', body, fingerprint } satisfies Stored, {
              ttlSeconds: RESULT_TTL_S,
            })
            .catch(() => undefined);
        }),
        catchError((err) =>
          from(this.kv.del(storeKey).catch(() => undefined)).pipe(
            switchMap(() => throwError(() => err)),
          ),
        ),
      );
    }

    const stored = await this.kv.get<Stored>(storeKey).catch(() => null);
    if (!stored) {
      // The claim expired or Redis lost it: fail open rather than blocking.
      return next.handle();
    }
    if (stored.state === 'done') {
      if (stored.fingerprint !== fingerprint)
        throw AppError.conflict(
          'IDEMPOTENCY_KEY_REUSED',
          'This Idempotency-Key was already used for a different request',
        );
      return of(stored.body);
    }
    throw AppError.conflict('REQUEST_IN_PROGRESS', 'This request is already being processed');
  }
}
