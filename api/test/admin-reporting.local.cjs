// Run from api/: PATH=/path/to/postgres/bin:$PATH node -r ts-node/register/transpile-only test/admin-reporting.local.cjs
// This builds its own private data directory and socket. No .env, existing database or network.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { Pool } = require('pg');
const { Kysely, PostgresDialect } = require('kysely');
const { AdminInsightsService } = require('../src/modules/admin/admin-insights.service');
const { AdminOpsService } = require('../src/modules/admin/admin-ops.service');
const { AnalyticsDto } = require('../src/modules/admin/admin.dto');
const { istDayStart } = require('../src/modules/admin/admin-analytics.service');

const city = '00000000-0000-4000-8000-000000000001';
const second = '00000000-0000-4000-8000-000000000002';
const fixture = `
  create type ledger_account as enum ('restaurant','rider','platform','tax','customer','cash');
  create table orders (
    id uuid primary key default gen_random_uuid(), city_id uuid default '${city}',
    status text not null, created_at timestamptz default now(), short_code text, dispatch_status text,
    customer_id int default 1, restaurant_id uuid default '${second}', rider_id int, payment_method text default 'cod',
    total_paise int default 10000, item_total_paise int default 8000, delivery_fee_paise int default 1500,
    tip_paise int default 200, platform_fee_paise int default 200, tax_paise int default 300,
    packaging_fee_paise int default 300, discount_paise int default 500, cancel_reason text,
    placed_at timestamptz, delivered_at timestamptz
  );
  create table ledger_entries(order_id uuid, account_type ledger_account, entry_type text, amount_paise int);
  create table refunds(order_id uuid, amount_paise int, status text);
  create table order_items(order_id uuid, quantity int, name text);
  create table profiles(id int, full_name text, phone text);
  insert into profiles values(1, 'Example', '0000000000');
  create table restaurants(id uuid, name text, logo_url text, rating_avg int, city_id uuid, status text, is_open boolean, busy_until timestamptz);
  insert into restaurants values('${second}', 'Test Kitchen', null, 4, '${city}', 'active', true, null);
  create table riders(city_id uuid, is_online boolean, kyc_status text, current_order_id uuid);
  create table support_tickets(status text);
  create table otp_send_log(created_at timestamptz, outcome text);
  insert into orders(short_code, status) values
    ('COD','DELIVERED'), ('ONLINE','DELIVERED'), ('NOLEDGER','DELIVERED'), ('CANCEL','CANCELLED'),
    ('NODROP','UNDELIVERED'), ('UNPAID','PAYMENT_PENDING'), ('FAILED','PAYMENT_FAILED');
  update orders set payment_method = 'online' where short_code <> 'COD';
  insert into orders(short_code, status, city_id) values ('OTHER','DELIVERED','${second}');
  insert into orders(short_code, status, created_at, dispatch_status) values ('YESTERDAY','READY', now() - interval '1 day','FAILED');
  insert into orders(short_code, status, created_at) values ('PAST','DELIVERED',now() - interval '8 days');
  insert into ledger_entries
    select id, account_type::ledger_account, entry_type,
      case when short_code='ONLINE' and entry_type='rider_earning' then 3000
           when short_code='ONLINE' and entry_type='platform_revenue' then -300 else amount end
    from orders cross join (values ('restaurant','restaurant_earning',7000),
      ('rider','rider_earning',1800),('tax','gst_collected',300),('platform','platform_revenue',900))
      as parts(account_type,entry_type,amount)
    where short_code in ('COD','ONLINE','PAST','OTHER');
  insert into ledger_entries select id,'rider','cod_cash_collected',-10000 from orders where short_code='COD';
  insert into ledger_entries values (null,'rider','cod_cash_deposit',10000);
  insert into refunds select id, v.amount, v.status from orders o join (values
    ('ONLINE',300,'processed'), ('ONLINE',400,'processed'),('ONLINE',500,'pending'),('ONLINE',200,'failed'),
    ('OTHER',600,'processed'), ('CANCEL',10000,'processed'), ('PAST',700,'processed')
  ) v(code,amount,status) on o.short_code = v.code;
`;

async function run() {
  const dir = mkdtempSync('/tmp/bocardo-analytics-pg-');
  const args = ['-D', dir + '/data'];
  const opts = { env: { PATH: process.env.PATH, LANG: 'C' }, stdio: 'pipe' };
  let started = false;
  let db;
  try {
    execFileSync(
      'initdb',
      [...args, '-U', 'fixture', '-A', 'trust', '--no-sync', '-E', 'UTF8'],
      opts,
    );
    execFileSync(
      'pg_ctl',
      [
        ...args,
        '-l',
        dir + '/postgres.log',
        '-o',
        `-h '' -k ${dir} -c unix_socket_permissions=0700`,
        '-w',
        'start',
      ],
      opts,
    );
    started = true;
    const pool = new Pool({ host: dir, user: 'fixture', database: 'postgres', port: 5432, max: 3 });
    db = new Kysely({ dialect: new PostgresDialect({ pool }) });
    await pool.query(fixture);
    const migration = readFileSync(
      resolve(__dirname, '../supabase/migrations/20261217000011_admin_reporting_indexes.sql'),
      'utf8',
    );
    await pool.query(migration);
    await pool.query(migration);

    const reports = new AdminInsightsService(db);
    const ops = new AdminOpsService(db);
    const params = { cityId: city, days: 7 };
    const first = reports.analytics(params);
    assert.equal(first, reports.analytics(params), 'coalesce duplicate requests');
    const a = AnalyticsDto.schema.parse(await first);
    assert.equal(a.totals.orders, 6);
    assert.equal(a.totals.delivered, 3);
    assert.equal(a.totals.cancelled, 2);
    assert.equal(a.totals.gmvPaise, 30000);
    assert.equal(a.daily.length, 7);
    assert.equal(
      a.daily.reduce((sum, day) => sum + day.orders, 0),
      6,
    );
    assert.equal(a.revenue.riderEarningsPaise, 4800);
    assert.equal(a.revenue.restaurantEarningsPaise, 14000);
    assert.equal(a.revenue.platformEarningsPaise, 600);
    assert.equal(a.previous.platformRevenuePaise, 900);
    assert.deepEqual(a.costs, {
      settledDeliveries: 2,
      previousSettledDeliveries: 1,
      deliveredRefundPaise: 700,
      otherRefundPaise: 10000,
      pendingRefundPaise: 500,
      failedRefundCount: 1,
    });
    assert.equal(
      (await reports.analytics({ cityId: second, days: 7 })).costs.deliveredRefundPaise,
      600,
    );
    assert.equal((await reports.analytics({ days: 7 })).costs.deliveredRefundPaise, 1300);
    const o = await ops.overview(city);
    assert.equal(o.ordersToday, 5);
    assert.equal(o.cancelledToday, 2);
    assert.equal(o.dispatchFailed, 1);
    assert.equal(o.activeByStatus.PAYMENT_PENDING, 1);
    const page = { cityId: city, status: 'all', limit: 2 };
    assert.equal((await ops.listOrders({ ...page, q: 'ZZZ' })).items.length, 0);
    assert.equal((await ops.listOrders({ ...page, q: '#online' })).items[0].shortCode, 'ONLINE');
    assert.equal((await ops.listOrders({ ...page, status: 'failed_dispatch' })).items.length, 1);
    const codes = [];
    do {
      const { items, nextCursor } = await ops.listOrders(page);
      codes.push(...items.map((o) => o.shortCode));
      page.cursor = nextCursor;
      assert.ok(codes.length <= 9);
    } while (page.cursor);
    assert.equal(new Set(codes).size, 9, 'equal timestamps page without omissions or duplicates');
    await assert.rejects(ops.listOrders({ ...page, cursor: 'bad-date' }), /first page/);
    await pool.query(
      "update ledger_entries set amount_paise=10 where entry_type='platform_revenue'",
    );
    const broken = await new AdminInsightsService(db).analytics(params);
    assert.equal(broken.costs.settledDeliveries, 0);
    assert.equal(
      istDayStart(new Date('2026-12-16T18:30:00Z'), 0).toISOString(),
      '2026-12-16T18:30:00.000Z',
    );
    assert.equal(
      istDayStart(new Date('2026-12-16T18:29:59Z'), 0).toISOString(),
      '2026-12-15T18:30:00.000Z',
    );
    console.log(
      'PASS: admin analytics, city/IST windows, COD, signed allocations, missing and broken settlements, refund states, dispatch, search, timestamp ties, migration replay',
    );
  } finally {
    if (db) await db.destroy();
    if (started) execFileSync('pg_ctl', [...args, '-m', 'immediate', '-w', 'stop'], opts);
    rmSync(dir, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
