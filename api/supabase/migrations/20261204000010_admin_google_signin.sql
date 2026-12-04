-- ════════════════════════════════════════════════════════════════════════════
-- Google sign-in for the admin console, invited admins only.
--
-- Supabase links a Google login to an existing user that has the same confirmed email, and
-- admin invites create exactly such users (email_confirm = true). So the only Google logins
-- that would create a NEW auth user are people who were never invited: refuse those.
-- Phone OTP (customers, riders, restaurants) and every other provider pass straight through.
--
-- Enable in the dashboard: Authentication → Hooks → "Before User Created" →
-- Postgres function public.before_user_created_hook.
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.before_user_created_hook(event jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
begin
  if (event -> 'user' -> 'app_metadata' ->> 'provider') is distinct from 'google' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This Google account is not a Bocardo admin. Ask a super admin to invite this email first.'
  ));
end $$;

grant execute on function public.before_user_created_hook to supabase_auth_admin;
revoke execute on function public.before_user_created_hook from authenticated, anon, public;
