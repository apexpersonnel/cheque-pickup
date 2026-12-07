-- Worker portal, step 1: worker accounts for email-code sign-in.
-- Workers sign in with Supabase Auth email OTP (6-digit code). Each auth user gets one row here
-- the first time they open the portal. Workers never read tables directly; they call worker_* functions.

create table if not exists public.workers (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid unique references auth.users(id) on delete set null,
  email         text not null unique check (email = lower(btrim(email)) and position('@' in email) > 1),
  status        text not null default 'signed_up' check (status in ('signed_up','active','deactivated')),
  first_name    text not null default '',
  last_name     text not null default '',
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  deactivated_at timestamptz,
  deactivated_by text
);

alter table public.workers enable row level security;
revoke all on public.workers from anon, authenticated;
grant select on public.workers to authenticated;
-- Admins can read worker rows (pages come in step 4). Workers read only through worker_me().
drop policy if exists workers_admin_read on public.workers;
create policy workers_admin_read on public.workers for select to authenticated using (public.is_admin());

-- The signed-in worker, or an error. Enforces the 30-day sign-in: the JWT's amr timestamp is the
-- moment the email code was entered, and it does not move when the session refreshes.
create or replace function public._worker_auth() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  em  text := lower(coalesce(auth.jwt()->>'email', ''));
  signed_at bigint;
begin
  if uid is null then raise exception 'Please sign in again.' using errcode = '28000'; end if;
  if public.is_admin() or em like '%@admins.jobsinbrantford.app'
     or coalesce(auth.jwt()->'app_metadata'->>'jib_admin', '') <> '' then
    raise exception 'This is a staff account. Staff use /admin.' using errcode = '42501';
  end if;
  select max((a->>'timestamp')::bigint) into signed_at
    from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) a;
  if signed_at is null or to_timestamp(signed_at) < now() - interval '30 days' then
    raise exception 'session_expired' using errcode = '28000';
  end if;
  return uid;
end $$;

-- Opens (or creates) the signed-in worker's account and returns what the home screen needs.
create or replace function public.worker_me() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public._worker_auth();
  em  text := lower(btrim(coalesce(auth.jwt()->>'email', '')));
  w   public.workers;
begin
  if em = '' then raise exception 'Your account has no email address.'; end if;
  select * into w from public.workers where auth_user_id = uid;
  if not found then
    -- Same email signed up before under a different auth user (for example after an admin reset): reattach.
    update public.workers set auth_user_id = uid where email = em and auth_user_id is null returning * into w;
    if not found then
      insert into public.workers (auth_user_id, email) values (uid, em)
      on conflict (email) do nothing returning * into w;
      if not found then raise exception 'This email is linked to another account. Please contact the office.'; end if;
    end if;
  end if;
  if w.status = 'deactivated' then
    raise exception 'This account is closed. Please contact the office.' using errcode = '42501';
  end if;
  update public.workers set last_seen_at = now(), email = em where id = w.id returning * into w;
  return jsonb_build_object(
    'id', w.id, 'email', w.email, 'status', w.status,
    'first_name', w.first_name, 'last_name', w.last_name,
    'steps', jsonb_build_object('about', false, 'documents', false, 'pay', false),
    'jig_id', null,
    'registration_url', 'https://registration.jobsingta.com/OHRM_BRANTFORD/sign-up');
end $$;

revoke all on function public._worker_auth(), public.worker_me() from public, anon;
grant execute on function public.worker_me() to authenticated;
