-- ════════════════════════════════════════════════════════════════════════════
-- Launch readiness (expand-only: safe to apply before or after the new API code)
--   1. Admin RBAC: two more admin roles (onboarding reviewer, read-only viewer)
--   2. In-app VoIP calling: per-user private realtime topic + call session columns
--   3. Recommendations: indexes behind the home-feed popularity / affinity queries
--   4. Approval queue: when an application was (re)submitted, for SLA ordering
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. Admin roles ──────────────────────────────────────────────────────────
-- New enum values can't be used in the same transaction they're added in; nothing below uses them.
alter type public.admin_role add value if not exists 'onboarding';
alter type public.admin_role add value if not exists 'viewer';

-- ── 2. VoIP calling ─────────────────────────────────────────────────────────
-- Call signalling is relayed by the API onto `user:<uid>`; only that user may subscribe.
drop policy if exists bocardo_realtime_read on realtime.messages;
create policy bocardo_realtime_read on realtime.messages for select to authenticated
using (
  realtime.messages.extension = 'broadcast' and (
       (split_part(realtime.topic(), ':', 1) = 'order'
          and public.can_view_order(split_part(realtime.topic(), ':', 2)))
    or (split_part(realtime.topic(), ':', 1) = 'restaurant'
          and public.is_restaurant_member_text(split_part(realtime.topic(), ':', 2)))
    or realtime.topic() = 'rider:' || auth.uid()::text
    or realtime.topic() = 'user:' || auth.uid()::text
    or (split_part(realtime.topic(), ':', 1) = 'admin' and public.is_admin())
  )
);

alter table public.call_logs
  add column if not exists callee_id   uuid references public.profiles (id),
  add column if not exists answered_at timestamptz,
  add column if not exists ended_at    timestamptz,
  add column if not exists end_reason  text;

-- ── 3. Recommendations ──────────────────────────────────────────────────────
-- "Popular near you" / "Trending dishes" scan recent delivered orders per restaurant set.
create index if not exists orders_delivered_recent_idx
  on public.orders (restaurant_id, delivered_at desc)
  where status = 'DELIVERED';
create index if not exists order_items_menu_item_idx
  on public.order_items (menu_item_id)
  where menu_item_id is not null;

-- ── 4. Approval queue ───────────────────────────────────────────────────────
alter table public.restaurants add column if not exists submitted_at timestamptz;
alter table public.riders      add column if not exists submitted_at timestamptz;
update public.restaurants set submitted_at = coalesce(submitted_at, updated_at) where status = 'pending';
update public.riders      set submitted_at = coalesce(submitted_at, updated_at) where kyc_status = 'pending';
create index if not exists restaurants_pending_idx on public.restaurants (submitted_at) where status = 'pending';
create index if not exists riders_pending_idx      on public.riders (submitted_at) where kyc_status = 'pending';
