jest.mock('kysely', () => ({
  sql: () => ({}),
}));

import { OutboxService } from './outbox.service';

function makeExecutor() {
  const execute = jest.fn(async () => []);
  const values = jest.fn((_rows: unknown) => ({ execute }));
  const insertInto = jest.fn(() => ({ values }));
  return { executor: { insertInto } as never, insertInto, values, execute };
}

describe('OutboxService.enqueueBatch', () => {
  it('skips DB insert when batch is empty', async () => {
    const svc = new OutboxService({} as never);
    const { executor, insertInto } = makeExecutor();

    await svc.enqueueBatch(executor, []);

    expect(insertInto).not.toHaveBeenCalled();
    expect(svc.enqueueSeq).toBe(0);
  });

  it('inserts all batch rows in a single INSERT and bumps enqueueSeq when immediate', async () => {
    const svc = new OutboxService({} as never);
    const { executor, insertInto, values, execute } = makeExecutor();

    await svc.enqueueBatch(executor, [
      { topic: 'realtime.publish', payload: { ok: true } },
      { topic: 'push.user', payload: { userId: 'u1' } },
      { topic: 'job.schedule', payload: { name: 'dispatch.offer-timeout' }, delaySeconds: 30 },
    ]);

    expect(insertInto).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledTimes(1);
    expect(values.mock.calls[0][0]).toHaveLength(3);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(svc.enqueueSeq).toBe(1);
  });

  it('does not bump enqueueSeq when every item in the batch is delayed', async () => {
    const svc = new OutboxService({} as never);
    const { executor, insertInto } = makeExecutor();

    await svc.enqueueBatch(executor, [
      { topic: 'dispatch.start', payload: { orderId: 'o1' }, delaySeconds: 60 },
      { topic: 'job.schedule', payload: { name: 'order.accept-timeout' }, delaySeconds: 180 },
    ]);

    expect(insertInto).toHaveBeenCalledTimes(1);
    expect(svc.enqueueSeq).toBe(0);
  });
});
