import { shouldPersist } from './persist-throttle';

describe('breadcrumb persist throttle', () => {
  const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();

  it('persists when nothing was saved yet, or the mark is unreadable', () => {
    expect(shouldPersist(undefined)).toBe(true);
    expect(shouldPersist('not a date')).toBe(true);
  });

  it('persists at most every 30 s', () => {
    expect(shouldPersist(ago(5))).toBe(false);
    expect(shouldPersist(ago(29))).toBe(false);
    expect(shouldPersist(ago(30))).toBe(true);
  });

  it('does not let a future-dated mark block persistence', () => {
    expect(shouldPersist(new Date(Date.now() + 3_600_000).toISOString())).toBe(true);
  });
});
