-- Reporting, date-ordered order lookup, and refunds for the selected orders.
-- On a busy existing installation, prebuild these same indexes CONCURRENTLY
-- outside a migration transaction before running this idempotent migration.
create index if not exists orders_created_id_idx
  on public.orders (created_at desc, id desc);
create index if not exists orders_city_created_id_idx
  on public.orders (city_id, created_at desc, id desc);
create index if not exists refunds_order_idx on public.refunds (order_id);
