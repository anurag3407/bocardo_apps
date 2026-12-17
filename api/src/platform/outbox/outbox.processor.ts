import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import * as Sentry from '@sentry/node';
import { JOB_SCHEDULER, type JobName, type JobScheduler } from '../../infra/jobs/jobs';
import { RealtimePublisher, type RealtimeMessage } from '../../infra/realtime/realtime-publisher';
import type { ClientApp } from '../../infra/database/db.types';
import type { PushMessage } from '../../infra/push/push-sender';
import { NotificationsService } from '../notifications/notifications.service';
import { OutboxRegistry } from './outbox.registry';
import { OutboxService } from './outbox.service';

const MAX_ATTEMPTS = 12;
/** Fast polling period (the @Interval below). */
export const OUTBOX_BUSY_POLL_MS = 500;
/** Polling period once the outbox has been empty for a while. */
export const OUTBOX_IDLE_POLL_MS = 2_000;
/** Consecutive empty drains (~2 s at the fast rate) before slowing down. */
export const OUTBOX_EMPTY_DRAINS_BEFORE_IDLE = 4;

@Injectable()
export class OutboxProcessor implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxProcessor.name);
  private draining = false;
  private stopped = false;
  /** Back off while the database is unreachable instead of failing every tick. */
  private failures = 0;
  private pausedUntil = 0;
  /**
   * An empty outbox is the normal state, and polling it every 500 ms from every replica is a
   * steady write query against the database for nothing. After a few empty drains we poll every
   * 2 s instead, and go back to 500 ms as soon as this process enqueues something or a drain
   * finds work. poke() still drains immediately, and delayed rows are at most ~1.5 s later.
   */
  private emptyDrains = 0;
  private lastDrainAt = 0;
  private seenEnqueueSeq = 0;

  constructor(
    private readonly outbox: OutboxService,
    private readonly registry: OutboxRegistry,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimePublisher,
    @Inject(JOB_SCHEDULER) private readonly jobs: JobScheduler,
  ) {}

  /** Generic delivery topics owned by the platform layer. */
  onModuleInit() {
    this.registry.on('job.schedule', async (p) => {
      await this.jobs.schedule(
        p.name as JobName,
        p.payload as Record<string, unknown>,
        Number(p.delaySeconds),
        p.dedupeId as string | undefined,
      );
    });
    this.registry.on('push.user', async (p) => {
      await this.notifications.notifyUser(
        p.userId as string,
        p.app as ClientApp,
        p.message as PushMessage,
      );
    });
    this.registry.on('push.restaurant', async (p) => {
      await this.notifications.notifyRestaurantStaff(
        p.restaurantId as string,
        p.message as PushMessage,
      );
    });
    this.registry.on('realtime.publish', async (p) => {
      await this.realtime.publish(...(p.messages as RealtimeMessage[]));
    });
  }

  onApplicationShutdown() {
    this.stopped = true;
  }

  /** Drain on a short interval; `poke()` lets latency-sensitive callers skip the wait. */
  @Interval(OUTBOX_BUSY_POLL_MS)
  async tick() {
    if (process.env.OPENAPI_ONLY) return;
    if (!this.dueForDrain()) return;
    await this.drain();
  }

  /** Whether this tick should query the outbox (see `emptyDrains`). */
  dueForDrain(now = Date.now()) {
    if (this.outbox.enqueueSeq !== this.seenEnqueueSeq) {
      // fresh work on its way: stay fast long enough for the caller's transaction to commit
      this.seenEnqueueSeq = this.outbox.enqueueSeq;
      this.emptyDrains = 0;
      return true;
    }
    if (this.emptyDrains < OUTBOX_EMPTY_DRAINS_BEFORE_IDLE) return true;
    // the interval fires every 500 ms; allow a little jitter so idle drains land every ~2 s
    return now - this.lastDrainAt >= OUTBOX_IDLE_POLL_MS - OUTBOX_BUSY_POLL_MS / 2;
  }

  poke() {
    void this.drain();
  }

  private async drain() {
    if (this.draining || this.stopped || Date.now() < this.pausedUntil) return;
    this.draining = true;
    this.lastDrainAt = Date.now();
    try {
      let claimed = 0;
      for (let round = 0; round < 10; round++) {
        const batch = await this.outbox.claimBatch();
        if (!batch.length) break;
        claimed += batch.length;
        await Promise.all(batch.map((row) => this.deliver(row)));
      }
      this.emptyDrains = claimed ? 0 : this.emptyDrains + 1;
      this.failures = 0;
    } catch (err) {
      this.failures++;
      const backoffMs = Math.min(30_000, 500 * 2 ** this.failures);
      this.pausedUntil = Date.now() + backoffMs;
      this.logger.error(
        `outbox drain failed (retrying in ${backoffMs / 1000}s): ${(err as Error).message}`,
      );
    } finally {
      this.draining = false;
    }
  }

  private async deliver(row: {
    id: number;
    topic: Parameters<OutboxRegistry['handlersFor']>[0];
    payload: Record<string, unknown>;
    attempts: number;
  }) {
    try {
      // Run every handler even if one fails: a notification/push failure must
      // not stop the refund or ledger handler on the same event. All money
      // handlers are idempotent, so a retry is safe.
      const errors: Error[] = [];
      const handlers = this.registry.handlersFor(row.topic);
      if (!handlers.length) throw new Error('No handler registered for outbox topic');
      for (const handler of handlers) {
        try {
          await handler(row.payload);
        } catch (err) {
          errors.push(err as Error);
        }
      }
      if (errors.length) {
        throw errors.length === 1 ? errors[0] : new Error(errors.map((e) => e.message).join('; '));
      }
      await this.outbox.markProcessed(row.id);
    } catch (err) {
      const message = (err as Error).message;
      if (row.attempts >= MAX_ATTEMPTS) {
        this.logger.error(`outbox #${row.id} (${row.topic}) dead-lettered: ${message}`);
        Sentry.captureException(err, {
          tags: { outbox_topic: row.topic },
          extra: { outboxId: row.id, attempts: row.attempts },
        });
        await this.outbox.markDeadLetter(row.id, message);
        return;
      }
      this.logger.warn(
        `outbox #${row.id} (${row.topic}) attempt ${row.attempts} failed: ${message}`,
      );
      await this.outbox.markFailed(row.id, row.attempts, message);
    }
  }
}
