/**
 * Run from api/ with: node test/release-fixtures.cjs
 * Requires local initdb + pg_ctl (Postgres 15+). Never uses an existing database
 * or .env file. No TCP listener; only a new private temporary Unix socket.
 * The fixture substitutes Supabase-managed schemas, PostGIS columns and pg_cron.
 * It exercises local SQL and service transactions, not hosted Supabase services.
 */
'use strict';
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { Kysely, PostgresDialect } = require('kysely');
require('ts-node/register/transpile-only');
const { RefundsService } = require('../src/modules/payments/refunds.service');
const { UsersService } = require('../src/modules/users/users.service');
const { OutboxService } = require('../src/platform/outbox/outbox.service');
const { PartnerRestaurantService } = require('../src/modules/partner/partner-restaurant.service');

const schema = `
create role anon;
create role authenticated;
create role supabase_auth_admin;
create schema auth;
create table auth.users(id uuid primary key, email text, phone text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('fixture.subject',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create schema realtime;
create table realtime.messages(extension text);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$
  select current_setting('fixture.topic',true) $$;
create schema storage;
create table storage.objects(bucket_id text, name text);
alter table storage.objects enable row level security;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create function storage.foldername(text) returns text[] language sql immutable as $$
  select string_to_array($1, '/') $$;
grant usage on schema auth,storage,realtime to authenticated;
grant select on storage.objects,realtime.messages to authenticated;
create schema cron;
create table cron.job(jobname text);
create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;
create function cron.unschedule(text) returns bool language sql as $$select true$$;
`;

const migrations = [
  '20261021000001_core_schema',
  '20261021000002_auth_rls_realtime',
  '20261022000004_pod_calls_otp',
  '20261109000005_restaurant_onboarding_compliance',
  '20261109000006_rider_onboarding_compliance',
  '20261201000007_security_and_money_hardening',
  '20261203000008_launch_rbac_voip_reco',
  '20261204000009_consent_and_telemetry',
  '20261204000010_admin_google_signin',
  '20261217000011_admin_reporting_indexes',
  '20261217000012_live_account_access',
];
async function verify(pool, db) {
  const query = (text, params = []) => pool.query(text, params);
  const one = async (text, params = []) => (await query(text, params)).rows[0];
  await query(schema);
  for (const name of migrations) {
    let sql = readFileSync(join(__dirname, '../supabase/migrations', name + '.sql'), 'utf8');
    if (name.endsWith('_core_schema')) {
      sql = sql.replace(/^create extension .*;$/gm, '')
        .replace(/^create index .* using (gist|gin) .*;$/gm, '')
        .replace(/geography\(Polygon, 4326\)/g, 'text')
        .replace(/^ +location +geography.*\n +generated always as .*stored,$/gm, '');
    }
    await query(sql);
  }
  console.log('PASS: migration fixtures including both 20261217 migrations');
  const buyer = randomUUID(), other = randomUUID(), staff = randomUUID();
  const city = randomUUID(), zone = randomUUID(), outlet = randomUUID(), shared = randomUUID();
  const orderId = randomUUID(), paymentId = randomUUID();
  await query('insert into auth.users(id) values ($1),($2),($3)',[buyer,other,staff]);
  await query("insert into cities(id,name) values ($1,'Sample city')",[city]);
  await query("insert into zones(id,city_id,name,boundary) values ($1,$2,'Zone','fixture')",[zone,city]);
  await query(`insert into restaurants
    (id,city_id,name,slug,address_line,lat,lng,status,is_open,pan_document_path,bank_account_number)
    values ($1,$3,'A','alpha','Local',1,1,'active',true,$4,'100000'),
           ($2,$3,'B','bravo','Local',1,1,'active',true,$5,'200000')`,
    [outlet,shared,city,buyer + '/outlet.jpg',other + '/shared.jpg']);
  await query(`insert into restaurant_members(restaurant_id,user_id,role)
    values ($1,$3,'owner'),($2,$3,'owner'),($2,$4,'owner'),($1,$5,'staff')`,
    [outlet,shared,buyer,other,staff]);
  await query(`insert into riders(id,vehicle_type,kyc_status,aadhaar_front_path)
    values ($1,'bicycle','approved',$2)`,[buyer,buyer+'/rider.jpg']);
  await query(`insert into orders(id,short_code,customer_id,restaurant_id,city_id,zone_id,status,payment_method,
    delivery_address,pickup_lat,pickup_lng,drop_lat,drop_lng,distance_m,item_total_paise,
    total_paise,pricing,delivery_otp_hash,payment_status)
    values ($1,'sample',$2,$3,$4,$5,'ACCEPTED','online','{}',1,1,1,1,100,1000,1000,'{}','sample','captured')`,
    [orderId,buyer,outlet,city,zone]);
  await query(`insert into payments(id,order_id,provider,provider_payment_id,provider_order_id,amount_paise,status)
    values ($1,$2,'mock','payment','order',1000,'captured')`,[paymentId,orderId]);
  await query(`insert into storage.objects values ('kyc-documents',$1),('kyc-documents',$2)`,
    [buyer + '/rider.jpg',other + '/shared.jpg']);
  await query("insert into realtime.messages values('broadcast')");

  async function access(subject, topic) {
    const conn = await pool.connect();
    try {
      await conn.query('begin');
      await conn.query('set local role authenticated');
      await conn.query("select set_config('fixture.subject',$1,true), set_config('fixture.topic',$2,true)",[subject,topic]);
      return (await conn.query(`select
        (select count(*)::int from storage.objects) as files,
        (select count(*)::int from realtime.messages) as events`)).rows[0];
    } finally { await conn.query('rollback'); conn.release(); }
  }
  assert.deepEqual(await access(buyer, 'order:'+orderId),{files:1,events:1});
  assert.deepEqual(await access(other, 'order:'+orderId),{files:1,events:0});
  assert.equal((await access(staff,'restaurant:'+outlet)).events,1);
  await query("update profiles set roles='{customer,admin}', admin_role='ops' where id=$1",[other]);
  assert.deepEqual(await access(other,'admin:ops:'+city),{files:1,events:1});
  await query("update profiles set admin_role='viewer' where id=$1",[other]);
  assert.equal((await access(other,'admin:ops:'+city)).events,0);
  console.log('PASS: live scoped realtime and private object policies');

  const outbox = new OutboxService(db);
  const users = new UsersService(db, {}, outbox);
  const partner = new PartnerRestaurantService(db);
  const [staffView] = await partner.list(staff);
  assert.equal(staffView.panDocumentPath,null);
  assert.equal(staffView.bankAccountNumber,null);
  assert.equal((await partner.get(buyer,outlet)).bankAccountNumber,'••••0000');
  await users.deleteAccount(staff);
  assert.equal((await one('select pan_document_path from restaurants where id=$1',[outlet])).pan_document_path,buyer+'/outlet.jpg');
  await assert.rejects(users.deleteAccount(buyer), {code:'ACTIVE_ORDER_EXISTS'});
  assert.equal((await one('select deleted_at from profiles where id=$1',[buyer])).deleted_at,null);
  await query("update orders set status='DELIVERED' where id=$1",[orderId]);
  await users.deleteAccount(buyer);
  await users.deleteAccount(buyer);
  assert.deepEqual(await access(buyer,'user:'+buyer),{files:0,events:0});
  assert.deepEqual(await one('select is_open, pan_document_path, status from restaurants where id=$1',[outlet]),
    {is_open:false,pan_document_path:null,status:'suspended'});
  assert.deepEqual(await one('select is_open, pan_document_path, status from restaurants where id=$1',[shared]),
    {is_open:true,pan_document_path:other+'/shared.jpg',status:'active'});
  const jobs = await query("select id,payload from outbox where topic='account.kyc.delete'");
  assert.equal(jobs.rowCount,1);
  assert.deepEqual(jobs.rows[0].payload.paths.sort(),[buyer+'/outlet.jpg',buyer+'/rider.jpg']);
  await outbox.markProcessed(jobs.rows[0].id);
  assert.deepEqual((await one('select payload from outbox where id=$1',[jobs.rows[0].id])).payload,{});
  console.log('PASS: active-order rollback, owner privacy, membership, identity/KYC outbox, scrubbed completion');

  const submitted = [];
  const provider = {
    name: 'mock',
    refund: async input => {
      submitted.push(input.idempotencyKey);
      return {status:'pending',providerRefundId:'refund'};
    },
    checkRefund: async () => ({status:'processed',providerRefundId:'refund'}),
  };
  const refunds = new RefundsService(db,provider,{},outbox,{});
  const create = (specific) => db.transaction().execute(tx => refunds.create(tx,{
    orderId, ...(specific ? { paymentId } : {}), amountPaise:600, reason:'fixture',
  }));
  const responses = await Promise.allSettled([create(true),create(false)]);
  const accepted = responses.filter(x=>x.status==='fulfilled');
  assert.equal(accepted.length,1);
  assert.equal(responses.find(x=>x.status==='rejected').reason.code,'REFUND_EXCEEDS_PAYMENT');
  const id = accepted[0].value;
  await refunds.process(id);
  assert.equal((await one('select refunded_paise from payments where id=$1',[paymentId])).refunded_paise,0);
  assert.equal((await one('select status from refunds where id=$1',[id])).status,'pending');
  const webhook = () => refunds.markFromWebhook('refund','processed','payment',600);
  await Promise.all([refunds.process(id),webhook(),webhook()]);
  assert.deepEqual(submitted,[id]);
  assert.deepEqual(await one('select status,refunded_paise from payments where id=$1',[paymentId]),
    {status:'partially_refunded',refunded_paise:600});
  console.log('PASS: competing refunds, pending reservation and simultaneous settlement callbacks');
}

async function main() {
  global.fetch = async () => { throw new Error('External requests are disabled'); };
  const socket = mkdtempSync('/tmp/bocardo-release-');
  const data = join(socket,'cluster');
  const run = (program,args) => execFileSync(program,args,{
    env: { PATH:process.env.PATH, LANG:'C', LC_ALL:'C', HOME:socket },
    cwd: socket, stdio:['ignore','ignore','inherit'],
  });
  let started = false, db;
  try {
    run('initdb',['-D',data,'-U','fixture','--auth-local=trust','--auth-host=reject','--encoding=UTF8','--no-sync']);
    run('pg_ctl',['-D',data,'-l',join(socket,'log'),'-o',`-F -h '' -k ${socket} -p 58170`,'-w','start']);
    started=true;
    const pool = new Pool({host:socket,user:'fixture',database:'postgres',port:58170,max:5,ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000});
    db=new Kysely({dialect:new PostgresDialect({pool})});
    await verify(pool,db);
  } finally {
    await db?.destroy();
    if (started) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
    rmSync(socket,{recursive:true,force:true});
  }
}
main().catch(err => { console.error(err); process.exitCode=1; });

