-- ════════════════════════════════════════════════════════════════════════════
-- Security and money hardening.
--
-- The apps never talk to PostgREST (only Auth, Storage and Realtime), so the
-- public schema no longer needs client grants. Revoking them closes the
-- row-vs-column level holes: self-promotion to admin, bank/KYC PII exposure on
-- restaurants, and delivery-OTP hashes readable by the assigned rider.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. Remove direct PostgREST access to application tables ────────────────
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- Defense in depth: with no policies, a future accidental grant still denies.
do $$
declare p record;
begin
  for p in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
  loop
    execute format('drop policy if exists %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;

-- Realtime channel authorization and Storage policies are intentionally not
-- touched: they live in the realtime/storage schemas and are still required.

-- ── 2. Payments: one payment attempt can be claimed at a time ──────────────
-- Condense any historical duplicate pending attempts (keep the newest) before
-- enforcing the invariant. Older duplicates were never payable in the app.
update public.payments p
set status = 'failed'
where p.status = 'pending'
  and exists (
    select 1
    from public.payments q
    where q.order_id = p.order_id
      and q.status = 'pending'
      and (q.created_at, q.id) > (p.created_at, p.id)
  );

-- (The API also takes an advisory lock; this is the durable backstop.)
create unique index if not exists payments_one_pending_per_order
  on public.payments (order_id)
  where status = 'pending';

-- A refund worker claims a row before calling the provider, so two workers can
-- never issue the same refund twice. The column is cleared on failure.
alter table public.refunds
  add column if not exists processing_started_at timestamptz;

create index if not exists refunds_processing_idx
  on public.refunds (processing_started_at)
  where status = 'pending';

-- A provider transfer id must map to exactly one local payout.
create unique index if not exists payouts_provider_ref_unique
  on public.payouts (provider_ref)
  where provider_ref is not null;

-- ── 3. Ledger: wider money columns and an enforced zero-sum invariant ──────
alter table public.ledger_entries alter column amount_paise type bigint;
alter table public.payouts alter column amount_paise type bigint;

create or replace function public.assert_ledger_balanced() returns trigger
language plpgsql as $$
declare
  affected_order uuid;
  total bigint;
begin
  if tg_op = 'DELETE' then
    affected_order := old.order_id;
  else
    affected_order := new.order_id;
  end if;
  if affected_order is null then
    return null;
  end if;
  select coalesce(sum(amount_paise), 0) into total
  from public.ledger_entries
  where order_id = affected_order;
  if total <> 0 then
    raise exception 'ledger imbalance for order %: % paise', affected_order, total
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

drop trigger if exists ledger_entries_balanced on public.ledger_entries;
create constraint trigger ledger_entries_balanced
  after insert or update or delete on public.ledger_entries
  deferrable initially deferred
  for each row execute function public.assert_ledger_balanced();

-- ── 4. Webhook delivery bookkeeping ────────────────────────────────────────
-- A provider retry must be able to re-run an event whose first processing
-- attempt failed. Events are only marked processed after the side effect.
alter table public.webhook_events
  add column if not exists processed_at timestamptz,
  add column if not exists attempts integer not null default 0,
  add column if not exists last_error text;

create index if not exists webhook_events_received_idx
  on public.webhook_events (received_at);
create index if not exists webhook_events_unprocessed_idx
  on public.webhook_events (received_at)
  where processed_at is null;

-- ── 5. Outbox: real dead-letter state instead of silently marking processed ─
alter table public.outbox
  add column if not exists failed_at timestamptz;

create index if not exists outbox_processed_idx
  on public.outbox (processed_at)
  where processed_at is not null;
create index if not exists outbox_failed_idx
  on public.outbox (failed_at)
  where failed_at is not null;

-- ── 6. Storage bucket limits ────────────────────────────────────────────────
-- KYC/proof/support buckets are opened by admins; unrestricted HTML/JS uploads
-- on the Supabase origin are a phishing primitive. Restrict type and size.
update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf']
where id = 'kyc-documents';

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg','image/png','image/webp']
where id = 'delivery-proofs';

update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf']
where id = 'support-attachments';

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg','image/png','image/webp']
where id = 'menu-images';

-- ── 7. Small schema hygiene ────────────────────────────────────────────────
drop trigger if exists app_config_updated_at on public.app_config;
create trigger app_config_updated_at before update on public.app_config
  for each row execute function public.set_updated_at();

-- ── 8. Housekeeping outside the breakfast peak ─────────────────────────────
-- The original jobs ran 03:15–03:45 UTC (08:45–09:15 IST), squarely in the
-- breakfast rush. Move them to ~01:00 IST.
select cron.unschedule('bocardo-prune-outbox')
where exists (select 1 from cron.job where jobname = 'bocardo-prune-outbox');
select cron.unschedule('bocardo-prune-pings')
where exists (select 1 from cron.job where jobname = 'bocardo-prune-pings');
select cron.unschedule('bocardo-prune-webhooks')
where exists (select 1 from cron.job where jobname = 'bocardo-prune-webhooks');
select cron.unschedule('bocardo-prune-otp-log')
where exists (select 1 from cron.job where jobname = 'bocardo-prune-otp-log');

select cron.schedule('bocardo-prune-outbox', '15 19 * * *',
  $$delete from public.outbox where processed_at < now() - interval '7 days' and failed_at is null$$);
select cron.schedule('bocardo-prune-pings', '30 19 * * *',
  $$delete from public.rider_location_pings where recorded_at < now() - interval '90 days'$$);
select cron.schedule('bocardo-prune-webhooks', '45 19 * * *',
  $$delete from public.webhook_events where received_at < now() - interval '30 days' and processed_at is not null$$);
select cron.schedule('bocardo-prune-otp-log', '0 20 * * *',
  $$delete from public.otp_send_log where created_at < now() - interval '90 days'$$);
