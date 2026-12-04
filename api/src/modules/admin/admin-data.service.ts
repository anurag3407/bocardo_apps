import { Inject, Injectable } from '@nestjs/common';
import { sql, type RawBuilder } from 'kysely';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { DB, type Db } from '../../infra/database/database';
import { AuditService } from '../../platform/audit/audit.service';
import type { DataFilter, DataRowsDto, DataRowsQueryDto, DataTableListDto } from './admin-data.dto';

interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  redacted: boolean;
}
interface TableInfo {
  schema: 'public' | 'auth';
  name: string;
  /** What the console shows and the URL uses: `orders`, or `auth.users`. */
  key: string;
  group: string;
  columns: ColumnInfo[];
  primaryKey: string[];
  rowEstimate: number;
}

/**
 * Values never leave the database, whatever the caller's role: credentials, OTP material and
 * push tokens are useless for analysis and dangerous in a CSV.
 */
const REDACT =
  /(^|_)(secret|password|token|hash|otp|signature|encrypted|api_key|private_key)($|_)/i;
/** Supabase Auth: only the account fields worth looking at; never tokens or password hashes. */
const AUTH_USER_COLUMNS = [
  'id',
  'email',
  'phone',
  'created_at',
  'updated_at',
  'last_sign_in_at',
  'email_confirmed_at',
  'phone_confirmed_at',
  'banned_until',
  'deleted_at',
  'is_anonymous',
  'raw_app_meta_data',
];
const TABLE_GROUP: Record<string, string> = {
  profiles: 'People',
  addresses: 'People',
  device_tokens: 'People',
  consent_records: 'People',
  'auth.users': 'People',
  orders: 'Orders',
  order_items: 'Orders',
  order_events: 'Orders',
  ratings: 'Orders',
  rider_offers: 'Delivery',
  rider_location_pings: 'Delivery',
  riders: 'Delivery',
  call_logs: 'Delivery',
  restaurants: 'Restaurants',
  restaurant_members: 'Restaurants',
  restaurant_hours: 'Restaurants',
  menu_categories: 'Restaurants',
  menu_items: 'Restaurants',
  item_variants: 'Restaurants',
  addon_groups: 'Restaurants',
  addons: 'Restaurants',
  payments: 'Money',
  refunds: 'Money',
  payouts: 'Money',
  ledger_entries: 'Money',
  coupons: 'Money',
  coupon_redemptions: 'Money',
  support_tickets: 'Support',
  cities: 'Network',
  zones: 'Network',
};
const SCHEMA_TTL_MS = 5 * 60_000;
const MAX_TEXT = 4_000;

@Injectable()
export class AdminDataService {
  private schemaCache: { at: number; tables: Map<string, TableInfo> } | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async tables(): Promise<DataTableListDto> {
    const tables = await this.schema();
    return [...tables.values()]
      .sort((a, b) => a.group.localeCompare(b.group) || a.key.localeCompare(b.key))
      .map((t) => ({
        key: t.key,
        group: t.group,
        rowEstimate: t.rowEstimate,
        primaryKey: t.primaryKey,
        columns: t.columns,
      }));
  }

  async rows(
    key: string,
    q: DataRowsQueryDto,
    admin: AuthUser,
    exporting = false,
  ): Promise<DataRowsDto> {
    const table = (await this.schema()).get(key);
    if (!table) throw AppError.notFound('Table');
    const cols = new Map(table.columns.map((c) => [c.name, c]));
    const from = sql`${sql.id(table.schema, table.name)}`;

    const where: RawBuilder<unknown>[] = [];
    const term = q.q?.trim();
    if (term) {
      const searchable = table.columns
        .filter((c) => !c.redacted && isSearchable(c.type))
        .slice(0, 24);
      if (searchable.length) {
        const like = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        where.push(
          sql`(${sql.join(
            searchable.map((c) => sql`${sql.ref(c.name)}::text ilike ${like}`),
            sql` or `,
          )})`,
        );
      }
    }
    for (const f of q.filters ?? []) {
      const col = cols.get(f.column);
      if (!col) throw AppError.badRequest('UNKNOWN_COLUMN', `No column ${f.column} on ${key}`);
      if (col.redacted && f.op !== 'is_null' && f.op !== 'not_null')
        throw AppError.badRequest('REDACTED_COLUMN', `${f.column} cannot be filtered on`);
      where.push(filterSql(col, f));
    }
    const whereSql = where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``;

    const sortable = (name: string) => {
      const c = cols.get(name);
      return !!c && !c.redacted && !NOT_SORTABLE.test(c.type);
    };
    const sortCol =
      q.sort && sortable(q.sort)
        ? q.sort
        : cols.has('created_at')
          ? 'created_at'
          : (table.primaryKey[0] ?? table.columns[0]?.name);
    const dir = q.dir === 'asc' ? sql`asc` : sql`desc`;
    const orderSql = sortCol ? sql`order by ${sql.ref(sortCol)} ${dir} nulls last` : sql``;

    const select = sql.join(table.columns.map((c) => selectExpr(c)));
    const limit = exporting ? Math.min(q.limit ?? 5_000, 10_000) : Math.min(q.limit ?? 50, 500);
    const offset = exporting ? 0 : (q.offset ?? 0);

    const [result, total] = await Promise.all([
      sql<
        Record<string, unknown>
      >`select ${select} from ${from} ${whereSql} ${orderSql} limit ${limit} offset ${offset}`.execute(
        this.db,
      ),
      this.count(table, from, whereSql, where.length > 0),
    ]);

    if (exporting) {
      await this.audit.record(this.db, {
        actorId: admin.id,
        action: 'data.export',
        entityType: 'table',
        entityId: key,
        after: { rows: result.rows.length, q: term ?? null, filters: q.filters ?? [] },
      });
    }

    return {
      table: key,
      columns: table.columns,
      rows: result.rows.map(serializeRow),
      total: total.count,
      totalIsEstimate: total.estimate,
      limit,
      offset,
    };
  }

  /** Exact counts on big tables are slow; past 10k rows unfiltered, the planner estimate is enough. */
  private async count(
    table: TableInfo,
    from: RawBuilder<unknown>,
    whereSql: RawBuilder<unknown>,
    filtered: boolean,
  ) {
    if (!filtered && table.rowEstimate > 10_000)
      return { count: table.rowEstimate, estimate: true };
    const cap = 100_001;
    const r = await sql<{
      n: string;
    }>`select count(*) as n from (select 1 from ${from} ${whereSql} limit ${cap}) s`.execute(
      this.db,
    );
    const n = Number(r.rows[0]?.n ?? 0);
    return { count: n, estimate: n >= cap };
  }

  private async schema(): Promise<Map<string, TableInfo>> {
    if (this.schemaCache && Date.now() - this.schemaCache.at < SCHEMA_TTL_MS)
      return this.schemaCache.tables;
    const [columns, keys, estimates] = await Promise.all([
      sql<{
        table_schema: string;
        table_name: string;
        column_name: string;
        data_type: string;
        udt_name: string;
        is_nullable: string;
      }>`
        select c.table_schema, c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable
        from information_schema.columns c
        join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
        where t.table_type = 'BASE TABLE'
          and (c.table_schema = 'public' or (c.table_schema = 'auth' and c.table_name = 'users'))
        order by c.table_schema, c.table_name, c.ordinal_position`.execute(this.db),
      sql<{ table_schema: string; table_name: string; column_name: string }>`
        select kcu.table_schema, kcu.table_name, kcu.column_name
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
        where tc.constraint_type = 'PRIMARY KEY' and tc.table_schema in ('public', 'auth')
        order by kcu.ordinal_position`.execute(this.db),
      sql<{ nspname: string; relname: string; n: string }>`
        select n.nspname, c.relname, greatest(c.reltuples, 0)::bigint as n
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname = 'users'))`.execute(
        this.db,
      ),
    ]);

    const tables = new Map<string, TableInfo>();
    for (const c of columns.rows) {
      const schema = c.table_schema as 'public' | 'auth';
      const key = schema === 'public' ? c.table_name : `${schema}.${c.table_name}`;
      if (schema === 'auth' && !AUTH_USER_COLUMNS.includes(c.column_name)) continue;
      let t = tables.get(key);
      if (!t) {
        t = {
          schema,
          name: c.table_name,
          key,
          group: TABLE_GROUP[key] ?? 'Platform',
          columns: [],
          primaryKey: [],
          rowEstimate: 0,
        };
        tables.set(key, t);
      }
      t.columns.push({
        name: c.column_name,
        type:
          c.data_type === 'USER-DEFINED'
            ? c.udt_name
            : c.data_type === 'ARRAY'
              ? `${c.udt_name.replace(/^_/, '')}[]`
              : c.data_type,
        nullable: c.is_nullable === 'YES',
        redacted: REDACT.test(c.column_name),
      });
    }
    for (const k of keys.rows) {
      const key = k.table_schema === 'public' ? k.table_name : `${k.table_schema}.${k.table_name}`;
      tables.get(key)?.primaryKey.push(k.column_name);
    }
    for (const e of estimates.rows) {
      const key = e.nspname === 'public' ? e.relname : `${e.nspname}.${e.relname}`;
      const t = tables.get(key);
      if (t) t.rowEstimate = Number(e.n);
    }
    this.schemaCache = { at: Date.now(), tables };
    return tables;
  }
}

const NOT_SEARCHABLE =
  /^(integer|bigint|smallint|numeric|real|double precision|boolean|timestamp.*|date|time.*|interval|jsonb?|geography|geometry|bytea|.*\[\])$/;
const NOT_SORTABLE = /^(jsonb?|geography|geometry|bytea|.*\[\])$/;

function isSearchable(type: string) {
  return !NOT_SEARCHABLE.test(type);
}

function selectExpr(c: ColumnInfo) {
  if (c.redacted)
    return sql`case when ${sql.ref(c.name)} is null then null else '[redacted]' end as ${sql.id(c.name)}`;
  if (c.type === 'geography' || c.type === 'geometry')
    return sql`left(extensions.st_astext(${sql.ref(c.name)}::extensions.geometry), 500) as ${sql.id(c.name)}`;
  if (c.type === 'bytea') return sql`'(binary)' as ${sql.id(c.name)}`;
  return sql.ref(c.name);
}

function filterSql(col: ColumnInfo, f: DataFilter) {
  const ref = sql.ref(col.name);
  switch (f.op) {
    case 'is_null':
      return sql`${ref} is null`;
    case 'not_null':
      return sql`${ref} is not null`;
    case 'contains':
      return sql`${ref}::text ilike ${`%${(f.value ?? '').replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`;
    case 'eq':
      return sql`${ref}::text = ${f.value ?? ''}`;
    case 'neq':
      return sql`${ref}::text is distinct from ${f.value ?? ''}`;
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const op = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[f.op];
      // compare in the column's own type so numbers and timestamps order correctly
      return sql`${ref} ${sql.raw(op)} cast(${f.value ?? ''} as ${sql.raw(castType(col.type))})`;
    }
  }
}

/** Only fixed, known type names ever reach sql.raw. */
function castType(type: string) {
  if (/^(integer|bigint|smallint)$/.test(type)) return 'bigint';
  if (/^(numeric|real|double precision)$/.test(type)) return 'numeric';
  if (/^timestamp/.test(type)) return 'timestamptz';
  if (type === 'date') return 'date';
  return 'text';
}

function serializeRow(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else if (typeof v === 'bigint') out[k] = v.toString();
    else if (typeof v === 'string' && v.length > MAX_TEXT) out[k] = `${v.slice(0, MAX_TEXT)}…`;
    else if (Buffer.isBuffer(v)) out[k] = '(binary)';
    else out[k] = v;
  }
  return out;
}
