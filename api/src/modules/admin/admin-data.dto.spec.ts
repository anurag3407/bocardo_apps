import { DataRowsQueryDto } from './admin-data.dto';

const parse = (q: Record<string, unknown>) => DataRowsQueryDto.schema.safeParse(q);

describe('DataRowsQueryDto', () => {
  it('parses JSON filters from the query string', () => {
    const r = parse({ filters: JSON.stringify([{ column: 'status', op: 'eq', value: 'PLACED' }]) });
    expect(r.success).toBe(true);
    expect(r.success && r.data.filters).toEqual([{ column: 'status', op: 'eq', value: 'PLACED' }]);
  });

  it('rejects malformed or unknown filter operators', () => {
    expect(parse({ filters: 'not json' }).success).toBe(false);
    expect(parse({ filters: JSON.stringify([{ column: 'x', op: 'drop table' }]) }).success).toBe(
      false,
    );
  });

  it('caps page size', () => {
    expect(parse({ limit: '20000' }).success).toBe(false);
    expect(parse({ limit: '50', dir: 'asc' }).success).toBe(true);
  });
});
