import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Observable, of, concatMap, catchError } from 'rxjs';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/request-context';

type Stored =
  | { state: 'processing'; fingerprint: string; nonce: string }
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

    const unavailable = () => new AppError(
      503, 'IDEMPOTENCY_UNAVAILABLE', 'Cannot safely confirm this request. Retry with the same key.',
    );
    const claim = { state: 'processing', fingerprint, nonce: randomUUID() } satisfies Stored;
    const acquired = await this.kv.set(storeKey, claim, {
      ttlSeconds: PROCESSING_TTL_S, onlyIfAbsent: true,
    }).catch(() => { throw unavailable(); });

    if (acquired) {
      return next.handle().pipe(
        catchError(async (err: unknown) => {
          // Only definite client rejections can immediately release the claim.
          // An unexpected failure may have happened after a database commit.
          if (err instanceof HttpException && err.getStatus() < 500)
            await this.kv.finishLease(storeKey, claim).catch(() => false);
          throw err;
        }),
        concatMap(async (body) => {
          const stored = await this.kv.finishLease(storeKey, claim, {
            value: { state: 'done', body, fingerprint } satisfies Stored,
            ttlSeconds: RESULT_TTL_S,
          }).catch(() => false);
          // Preserve the original success even if the cache failed after commit.
          if (!stored) this.logger.warn('Replay cache unavailable after request completed');
          return body;
        }),
      );
    }

    const stored = await this.kv.get<Stored>(storeKey).catch(() => null);
    if (!stored) throw unavailable();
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
