-- Consent for product analytics (DPDP Act 2023 / GDPR-style opt-in) and the admin data explorer.
--
-- Apps ask once (first launch / the console's cookie banner) and on every policy-version bump.
-- `consent_records` is the append-only proof of what each person agreed to and when; the latest
-- answer is denormalised onto `profiles` so server-side analytics can check it cheaply.

alter table public.profiles
  add column if not exists analytics_consent      boolean,
  add column if not exists consent_policy_version text,
  add column if not exists consent_updated_at     timestamptz;

create table if not exists public.consent_records (
  id              bigint generated always as identity primary key,
  user_id         uuid references public.profiles (id) on delete set null,
  -- the app's install / browser id, so answers given before sign-in are still attributable
  anonymous_id    text,
  app             public.client_app not null,
  analytics       boolean not null,
  policy_version  text not null,
  source          text not null default 'prompt' check (source in ('prompt', 'settings', 'banner', 'sign_in')),
  platform        text,
  app_version     text,
  -- salted hash, never the raw address
  ip_hash         text,
  created_at      timestamptz not null default now()
);
create index if not exists consent_records_user_idx on public.consent_records (user_id, created_at desc);
create index if not exists consent_records_time_idx on public.consent_records (created_at desc);
create index if not exists consent_records_anon_idx on public.consent_records (anonymous_id) where anonymous_id is not null;
-- service role only: no policies
alter table public.consent_records enable row level security;
