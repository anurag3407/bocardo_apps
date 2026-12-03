// the real modules pull in Kysely's ESM build, which Jest does not load
jest.mock('./outbox.service', () => ({ OutboxService: class {} }));
jest.mock('../notifications/notifications.service', () => ({ NotificationsService: class {} }));
jest.mock('../../infra/realtime/realtime-publisher', () => ({ RealtimePublisher: class {} }));

import {
  OUTBOX_EMPTY_DRAINS_BEFORE_IDLE,
  OUTBOX_IDLE_POLL_MS,
  OutboxProcessor,
} from './outbox.processor';
import type { OutboxService } from './outbox.service';

function setup() {
  const outbox = { enqueueSeq: 0, claimBatch: jest.fn().mockResolvedValue([]) };
  const processor = new OutboxProcessor(
    outbox as unknown as OutboxService,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { outbox, processor };
}

/** Run ticks every 500 ms of fake time and count how many hit the database. */
async function ticks(processor: OutboxProcessor, n: number) {
  for (let i = 0; i < n; i++) {
    jest.advanceTimersByTime(500);
    await processor.tick();
  }
}

describe('OutboxProcessor polling', () => {
  beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => jest.useRealTimers());

  it('slows to ~2 s polls after the outbox stays empty', async () => {
    const { outbox, processor } = setup();
    await ticks(processor, OUTBOX_EMPTY_DRAINS_BEFORE_IDLE);
    expect(outbox.claimBatch).toHaveBeenCalledTimes(OUTBOX_EMPTY_DRAINS_BEFORE_IDLE);

    outbox.claimBatch.mockClear();
    await ticks(processor, 40); // 20 s
    expect(outbox.claimBatch).toHaveBeenCalledTimes(20_000 / OUTBOX_IDLE_POLL_MS);
  });

  it('returns to fast polling on the next tick after this process enqueues', async () => {
    const { outbox, processor } = setup();
    await ticks(processor, OUTBOX_EMPTY_DRAINS_BEFORE_IDLE + 1);
    outbox.claimBatch.mockClear();

    outbox.enqueueSeq++;
    await ticks(processor, OUTBOX_EMPTY_DRAINS_BEFORE_IDLE);
    expect(outbox.claimBatch).toHaveBeenCalledTimes(OUTBOX_EMPTY_DRAINS_BEFORE_IDLE);
  });

  it('stays fast while drains keep finding work', async () => {
    const { outbox, processor } = setup();
    const deliver = jest
      .spyOn(processor as unknown as { deliver: () => Promise<void> }, 'deliver')
      .mockResolvedValue();
    outbox.claimBatch.mockImplementation(async () => {
      // one row per drain, then empty
      return outbox.claimBatch.mock.calls.length % 2 ? [{ id: 1 }] : [];
    });
    await ticks(processor, 10);
    expect(deliver).toHaveBeenCalledTimes(10);
  });
});
