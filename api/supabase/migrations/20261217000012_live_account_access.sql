-- Keep Supabase Storage + Realtime aligned with the live account used by Nest.
-- Apply after 20261217000011. No existing account, order or payment data is changed.
-- On large, busy installations prebuild the three indexes CONCURRENTLY outside
-- a transaction before running this migration (these statements are idempotent).
create index if not exists refunds_payment_status_idx
  on public.refunds (payment_id, status);
create index if not exists refunds_provider_lookup_idx
  on public.refunds (provider_refund_id) where provider_refund_id is not null;
create index if not exists orders_payment_watchdog_idx
  on public.orders (created_at) where status = 'PAYMENT_PENDING';

-- The API schema has no end-user table grants. These helpers resolve only the
-- caller's access, never another subject's record, with no mutable search path.
create or replace function public.bocardo_account_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and not p.is_blocked and p.deleted_at is null
  )
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and not p.is_blocked and p.deleted_at is null
      and 'admin' = any(p.roles) and p.admin_role is not null
  )
$$;

-- Keep the role groups in sync with src/common/auth/permissions.ts.
create or replace function public.bocardo_admin_topic_allowed(topic_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and not p.is_blocked and p.deleted_at is null
      and 'admin' = any(p.roles)
      and (
        (topic_name = 'admin:approvals'
          and p.admin_role in ('super_admin', 'ops', 'onboarding', 'support', 'finance'))
        or ((topic_name = 'admin:security' or topic_name like 'admin:ops:%')
          and p.admin_role in ('super_admin', 'ops', 'support'))
      )
  )
$$;

-- Do not cast the indexed UUID columns to text. A malformed topic must yield
-- no access instead of raising a cast error.
create or replace function public.can_view_order(order_id_text text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.bocardo_account_active() and exists (
    select 1 from public.orders o
    where o.id = case when order_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then order_id_text::uuid end
      and (o.customer_id = auth.uid() or o.rider_id = auth.uid()
        or exists (select 1 from public.restaurant_members m
                   where m.restaurant_id = o.restaurant_id and m.user_id = auth.uid()))
  )
$$;

create or replace function public.is_restaurant_member_text(rid_text text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.bocardo_account_active() and exists (
    select 1 from public.restaurant_members m
    where m.user_id = auth.uid() and m.restaurant_id =
      case when rid_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then rid_text::uuid end
  )
$$;

revoke execute on function public.bocardo_account_active(), public.is_admin(),
  public.bocardo_admin_topic_allowed(text), public.can_view_order(text),
  public.is_restaurant_member_text(text), public.is_restaurant_member(uuid) from public, anon;
grant execute on function public.bocardo_account_active(), public.is_admin(),
  public.bocardo_admin_topic_allowed(text), public.can_view_order(text),
  public.is_restaurant_member_text(text), public.is_restaurant_member(uuid) to authenticated;

drop policy if exists bocardo_realtime_read on realtime.messages;
create policy bocardo_realtime_read on realtime.messages for select to authenticated using (
  extension = 'broadcast' and (select public.bocardo_account_active()) and (
    (split_part(realtime.topic(), ':', 1) = 'order'
      and public.can_view_order(split_part(realtime.topic(), ':', 2)))
    or (split_part(realtime.topic(), ':', 1) = 'restaurant'
      and public.is_restaurant_member_text(split_part(realtime.topic(), ':', 2)))
    or realtime.topic() = 'rider:' || auth.uid()::text
    or realtime.topic() = 'user:' || auth.uid()::text
    or (split_part(realtime.topic(), ':', 1) = 'admin'
      and public.bocardo_admin_topic_allowed(realtime.topic()))
  )
);

-- Private document access for reviewers is issued through the scoped API;
-- dashboard-view permissions should never grant blanket bucket access.
drop policy if exists storage_own_folder_read on storage.objects;
create policy storage_own_folder_read on storage.objects for select to authenticated using (
  (select public.bocardo_account_active())
  and bucket_id in ('kyc-documents', 'delivery-proofs', 'support-attachments', 'menu-images')
  and (storage.foldername(name))[1] = auth.uid()::text
);
drop policy if exists storage_own_folder_write on storage.objects;
create policy storage_own_folder_write on storage.objects for insert to authenticated with check (
  (select public.bocardo_account_active())
  and bucket_id in ('kyc-documents', 'delivery-proofs', 'support-attachments', 'menu-images')
  and (storage.foldername(name))[1] = auth.uid()::text
);
