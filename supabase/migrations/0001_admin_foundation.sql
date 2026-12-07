-- JobsInBrantford staff counter, sub-step 1: admins, PINs, approved devices, recovery code, audit log.
-- Every write goes through a function. Tables are read-only to signed-in admins (RLS) and closed to everyone else.

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table public.admins (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid unique,
  name          text not null check (length(btrim(name)) between 1 and 40),
  role          text not null check (role in ('super','admin')),
  pin_hash      text not null,
  added_at      timestamptz not null default now(),
  last_sign_in  timestamptz,
  removed_at    timestamptz
);
create unique index admins_one_super   on public.admins (role) where role = 'super' and removed_at is null;
create unique index admins_name_active on public.admins (lower(btrim(name))) where removed_at is null;

create table public.devices (
  id           uuid primary key default gen_random_uuid(),
  label        text not null,
  token_hash   text not null unique,          -- sha256 of the random device token kept in the browser
  approved_by  uuid references public.admins(id),
  approved_how text not null,                 -- 'setup' | 'code' | 'recovery'
  approved_at  timestamptz not null default now(),
  last_seen_at timestamptz,
  last_admin   uuid references public.admins(id),
  fails        int not null default 0,
  lock_until   timestamptz,
  removed_at   timestamptz
);

create table public.device_codes (
  id         uuid primary key default gen_random_uuid(),
  code_hash  text not null,
  made_by    uuid not null references public.admins(id),
  made_at    timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz,
  device_id  uuid references public.devices(id)
);

-- install code (first-run only) and the superadmin recovery code
create table public.secrets (
  kind     text primary key check (kind in ('install','recovery')),
  hash     text not null,
  made_at  timestamptz not null default now()
);

create table public.audit_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  admin_id    uuid references public.admins(id),
  admin_name  text not null,
  category    text not null check (category in ('money','payroll','admins','other')),
  action      text not null,
  detail      text not null default '',
  device_id   uuid references public.devices(id)
);
create index audit_log_at on public.audit_log (at desc);

-- ---------- helpers ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where a.auth_user_id = auth.uid() and a.removed_at is null)
$$;

create or replace function public.is_super() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where a.auth_user_id = auth.uid() and a.removed_at is null and a.role = 'super')
$$;

create or replace function public._sha(t text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(t, 'sha256'), 'hex')
$$;

create or replace function public._norm_code(c text) returns text
language sql immutable as $$ select upper(regexp_replace(coalesce(c,''), '[^A-Za-z0-9]', '', 'g')) $$;

create or replace function public._rand_code(n int) returns text
language plpgsql volatile set search_path = public, extensions as $$
declare al text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea := extensions.gen_random_bytes(n); r text := ''; i int;
begin
  for i in 0..n-1 loop r := r || substr(al, (get_byte(b, i) % 32) + 1, 1); end loop;
  return r;
end $$;

create or replace function public._group4(c text) returns text
language sql immutable as $$ select regexp_replace(c, '(.{4})(?!$)', '\1-', 'g') $$;

-- PIN rules: exactly 4 digits, not all the same, not a straight run, not used by another active admin.
create or replace function public._pin_problem(p text, except_id uuid) returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare d int[]; up bool := true; dn bool := true; i int;
begin
  if p is null or p !~ '^\d{4}$' then return 'The PIN must be exactly 4 digits.'; end if;
  if p ~ '^(\d)\1{3}$' then return 'All four digits are the same. Pick another PIN.'; end if;
  d := array[substr(p,1,1)::int, substr(p,2,1)::int, substr(p,3,1)::int, substr(p,4,1)::int];
  for i in 2..4 loop
    if d[i] <> d[i-1] + 1 then up := false; end if;
    if d[i] <> d[i-1] - 1 then dn := false; end if;
  end loop;
  if up or dn then return 'Straight runs like 1234 are too easy to guess. Pick another PIN.'; end if;
  if exists (select 1 from public.admins a where a.removed_at is null and a.id is distinct from except_id
             and a.pin_hash = extensions.crypt(p, a.pin_hash)) then
    return 'Another admin already uses that PIN.';
  end if;
  return null;
end $$;

create or replace function public._log(p_admin uuid, p_cat text, p_action text, p_detail text, p_device uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (admin_id, admin_name, category, action, detail, device_id)
  values (p_admin, coalesce((select name from public.admins where id = p_admin), '(not signed in)'), p_cat, p_action, coalesce(p_detail,''), p_device);
end $$;

-- ---------- server-only functions (called by the admin-auth Edge Function with the service key) ----------
create or replace function public.auth_device_state(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare dv public.devices;
begin
  select * into dv from public.devices where token_hash = _sha(coalesce(p_token,'')) and removed_at is null;
  return jsonb_build_object(
    'setup_needed', not exists (select 1 from public.admins),
    'device_ok', dv.id is not null,
    'device_id', dv.id, 'label', dv.label, 'fails', coalesce(dv.fails,0),
    'lock_until', dv.lock_until);
end $$;

create or replace function public.auth_setup(p_install text, p_name text, p_pin text, p_label text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.secrets; prob text; a public.admins; tok text := encode(gen_random_bytes(32),'hex'); rec text := _rand_code(16); dv uuid;
begin
  if exists (select 1 from public.admins) then return jsonb_build_object('error','The counter is already set up.'); end if;
  select * into s from public.secrets where kind = 'install';
  if s.hash is null or s.hash <> crypt(_norm_code(p_install), s.hash) then
    return jsonb_build_object('error','That install code does not match.');
  end if;
  if coalesce(btrim(p_name),'') = '' then return jsonb_build_object('error','Enter your name.'); end if;
  prob := _pin_problem(p_pin, null); if prob is not null then return jsonb_build_object('error',prob); end if;
  insert into public.admins (name, role, pin_hash) values (btrim(p_name), 'super', crypt(p_pin, gen_salt('bf', 8))) returning * into a;
  insert into public.devices (label, token_hash, approved_by, approved_how) values (coalesce(nullif(btrim(p_label),''),'This device'), _sha(tok), a.id, 'setup') returning id into dv;
  delete from public.secrets where kind = 'install';
  insert into public.secrets (kind, hash) values ('recovery', crypt(rec, gen_salt('bf', 8)));
  perform _log(a.id, 'admins', 'Superadmin created', a.name || ' set up the staff counter', dv);
  return jsonb_build_object('admin_id', a.id, 'device_token', tok, 'recovery_code', _group4(rec));
end $$;

create or replace function public.auth_enroll(p_code text, p_label text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c public.device_codes; tok text := encode(gen_random_bytes(32),'hex'); dv uuid; n text := _norm_code(p_code);
begin
  select * into c from public.device_codes where used_at is null and expires_at > now() and code_hash = _sha(n) limit 1;
  if c.id is null then return jsonb_build_object('error','That setup code is wrong, used or expired. Ask the Superadmin for a new one.'); end if;
  insert into public.devices (label, token_hash, approved_by, approved_how) values (coalesce(nullif(btrim(p_label),''),'New device'), _sha(tok), c.made_by, 'code') returning id into dv;
  update public.device_codes set used_at = now(), device_id = dv where id = c.id;
  perform _log(c.made_by, 'admins', 'Device approved', coalesce(nullif(btrim(p_label),''),'New device') || ' set up with a code', dv);
  return jsonb_build_object('device_token', tok);
end $$;

create or replace function public.auth_login(p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dv public.devices; a public.admins;
begin
  select * into dv from public.devices where token_hash = _sha(coalesce(p_token,'')) and removed_at is null for update;
  if dv.id is null then return jsonb_build_object('error','device','message','This device is not approved.'); end if;
  if dv.lock_until is not null and dv.lock_until > now() then
    return jsonb_build_object('error','locked','fails',dv.fails,'lock_until',dv.lock_until);
  end if;
  select * into a from public.admins where removed_at is null and p_pin ~ '^\d{4}$' and pin_hash = crypt(p_pin, pin_hash) limit 1;
  if a.id is null then
    update public.devices set fails = fails + 1,
      lock_until = case when fails + 1 > 10 then now() + interval '15 minutes' else null end
      where id = dv.id returning * into dv;
    return jsonb_build_object('error','wrong','fails',dv.fails,'lock_until',dv.lock_until);
  end if;
  update public.devices set fails = 0, lock_until = null, last_seen_at = now(), last_admin = a.id where id = dv.id;
  update public.admins set last_sign_in = now() where id = a.id;
  return jsonb_build_object('admin_id', a.id, 'auth_user_id', a.auth_user_id, 'device_id', dv.id);
end $$;

create or replace function public.auth_link_user(p_admin uuid, p_user uuid) returns void
language sql security definer set search_path = public as $$
  update public.admins set auth_user_id = p_user where id = p_admin;
$$;

-- recovery: stage 1 checks the code; stage 2 (with a PIN) resets the superadmin PIN, issues a new code
-- and approves this device if it is not approved yet.
create or replace function public.auth_recover(p_code text, p_pin text, p_token text, p_label text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.secrets; a public.admins; prob text; rec text; tok text; dv uuid;
begin
  select * into s from public.secrets where kind = 'recovery';
  if s.hash is null or s.hash <> crypt(_norm_code(p_code), s.hash) then
    perform pg_sleep(1);
    return jsonb_build_object('error','That code does not match. Check each character and try again.');
  end if;
  select * into a from public.admins where role = 'super' and removed_at is null;
  if p_pin is null then return jsonb_build_object('ok', true, 'name', a.name); end if;
  prob := _pin_problem(p_pin, a.id); if prob is not null then return jsonb_build_object('error',prob); end if;
  update public.admins set pin_hash = crypt(p_pin, gen_salt('bf', 8)) where id = a.id;
  rec := _rand_code(16);
  update public.secrets set hash = crypt(rec, gen_salt('bf', 8)), made_at = now() where kind = 'recovery';
  select id into dv from public.devices where token_hash = _sha(coalesce(p_token,'')) and removed_at is null;
  if dv is null then
    tok := encode(gen_random_bytes(32),'hex');
    insert into public.devices (label, token_hash, approved_by, approved_how) values (coalesce(nullif(btrim(p_label),''),'Recovered device'), _sha(tok), a.id, 'recovery') returning id into dv;
  else
    update public.devices set fails = 0, lock_until = null where id = dv;
  end if;
  perform _log(a.id, 'admins', 'Recovery code used', 'Superadmin PIN reset with the recovery code; new code issued', dv);
  return jsonb_build_object('ok', true, 'recovery_code', _group4(rec), 'device_token', tok);
end $$;

revoke all on function public.auth_device_state(text), public.auth_setup(text,text,text,text), public.auth_enroll(text,text),
  public.auth_login(text,text), public.auth_link_user(uuid,uuid), public.auth_recover(text,text,text,text),
  public._pin_problem(text,uuid), public._log(uuid,text,text,text,uuid), public._rand_code(int)
  from public, anon, authenticated;
grant execute on function public.auth_device_state(text), public.auth_setup(text,text,text,text), public.auth_enroll(text,text),
  public.auth_login(text,text), public.auth_link_user(uuid,uuid), public.auth_recover(text,text,text,text) to service_role;

-- ---------- admin functions (called from the browser by signed-in admins) ----------
create or replace function public._need_super() returns public.admins
language plpgsql stable security definer set search_path = public as $$
declare a public.admins;
begin
  select * into a from public.admins where auth_user_id = auth.uid() and removed_at is null and role = 'super';
  if a.id is null then raise exception 'Only the Superadmin can do this.' using errcode = '42501'; end if;
  return a;
end $$;

create or replace function public.pin_problem(p_pin text, p_except uuid default null) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  perform _need_super();
  return _pin_problem(p_pin, p_except);
end $$;

create or replace function public.admin_add(p_name text, p_pin text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare me public.admins := _need_super(); prob text; v_id uuid; n text := btrim(coalesce(p_name,''));
begin
  if n = '' then raise exception 'Enter a name.'; end if;
  if exists (select 1 from public.admins where removed_at is null and lower(btrim(name)) = lower(n)) then
    raise exception 'An admin with that name already exists. Add a last initial.';
  end if;
  prob := _pin_problem(p_pin, null); if prob is not null then raise exception '%', prob; end if;
  insert into public.admins (name, role, pin_hash) values (n, 'admin', crypt(p_pin, gen_salt('bf', 8))) returning admins.id into v_id;
  perform _log(me.id, 'admins', 'Admin added', n);
  return v_id;
end $$;

create or replace function public.admin_rename(p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); old text; n text := btrim(coalesce(p_name,''));
begin
  if n = '' then raise exception 'Enter a name.'; end if;
  if exists (select 1 from public.admins where removed_at is null and id <> p_id and lower(btrim(name)) = lower(n)) then
    raise exception 'Another admin has that name.';
  end if;
  select name into old from public.admins where id = p_id;
  if old is null then raise exception 'Admin not found.'; end if;
  if old <> n then
    update public.admins set name = n where id = p_id;
    perform _log(me.id, 'admins', 'Admin renamed', old || ' → ' || n);
  end if;
end $$;

create or replace function public.admin_set_pin(p_id uuid, p_pin text, p_restore boolean default false) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.admins := _need_super(); t public.admins; prob text;
begin
  select * into t from public.admins where id = p_id;
  if t.id is null then raise exception 'Admin not found.'; end if;
  if p_restore then
    if exists (select 1 from public.admins where removed_at is null and id <> p_id and lower(btrim(name)) = lower(btrim(t.name))) then
      raise exception 'An active admin already has that name. Rename them first.';
    end if;
  elsif t.removed_at is not null then raise exception 'That admin was removed.'; end if;
  prob := _pin_problem(p_pin, p_id); if prob is not null then raise exception '%', prob; end if;
  update public.admins set pin_hash = crypt(p_pin, gen_salt('bf', 8)),
    removed_at = case when p_restore then null else removed_at end,
    added_at = case when p_restore then now() else added_at end
    where id = p_id;
  perform _log(me.id, 'admins', case when p_restore then 'Admin added back' when p_id = me.id then 'Superadmin PIN changed' else 'Admin PIN reset' end, t.name);
end $$;

create or replace function public.admin_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); t public.admins;
begin
  select * into t from public.admins where id = p_id and removed_at is null;
  if t.id is null then raise exception 'Admin not found.'; end if;
  if t.role = 'super' then raise exception 'The Superadmin cannot be removed.'; end if;
  update public.admins set removed_at = now() where id = p_id;
  perform _log(me.id, 'admins', 'Admin removed', t.name);
end $$;

create or replace function public.recovery_new() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare me public.admins := _need_super(); rec text := _rand_code(16);
begin
  insert into public.secrets (kind, hash) values ('recovery', crypt(rec, gen_salt('bf', 8)))
    on conflict (kind) do update set hash = excluded.hash, made_at = now();
  perform _log(me.id, 'admins', 'Recovery code replaced', 'Old code no longer works');
  return _group4(rec);
end $$;

create or replace function public.recovery_made_at() returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when is_super() then (select made_at from public.secrets where kind = 'recovery') end
$$;

create or replace function public.device_code_new() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); c text := _rand_code(8); exp timestamptz := now() + interval '24 hours';
begin
  insert into public.device_codes (code_hash, made_by, expires_at) values (_sha(c), me.id, exp);
  perform _log(me.id, 'admins', 'Device setup code made', 'Works once, until ' || to_char(exp at time zone 'America/Toronto', 'Mon DD HH12:MI AM'));
  return jsonb_build_object('code', _group4(c), 'expires_at', exp);
end $$;

create or replace function public.device_clear(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); l text;
begin
  update public.devices set fails = 0, lock_until = null where id = p_id returning label into l;
  perform _log(me.id, 'admins', 'Device wrong tries cleared', coalesce(l,'?'), p_id);
end $$;

create or replace function public.device_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); l text;
begin
  update public.devices set removed_at = now() where id = p_id and removed_at is null returning label into l;
  if l is null then raise exception 'Device not found.'; end if;
  perform _log(me.id, 'admins', 'Device removed', l, p_id);
end $$;

create or replace function public.device_rename(p_id uuid, p_label text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); old text; n text := btrim(coalesce(p_label,''));
begin
  if n = '' then raise exception 'Enter a name.'; end if;
  select label into old from public.devices where id = p_id;
  update public.devices set label = n where id = p_id;
  if old is distinct from n then perform _log(me.id, 'admins', 'Device renamed', coalesce(old,'?') || ' → ' || n, p_id); end if;
end $$;

revoke all on function public._need_super(), public.pin_problem(text,uuid), public.admin_add(text,text), public.admin_rename(uuid,text),
  public.admin_set_pin(uuid,text,boolean), public.admin_remove(uuid), public.recovery_new(), public.recovery_made_at(),
  public.device_code_new(), public.device_clear(uuid), public.device_remove(uuid), public.device_rename(uuid,text)
  from public, anon;
grant execute on function public.pin_problem(text,uuid), public.admin_add(text,text), public.admin_rename(uuid,text),
  public.admin_set_pin(uuid,text,boolean), public.admin_remove(uuid), public.recovery_new(), public.recovery_made_at(),
  public.device_code_new(), public.device_clear(uuid), public.device_remove(uuid), public.device_rename(uuid,text)
  to authenticated;
revoke all on function public.is_admin(), public.is_super() from public, anon;
grant execute on function public.is_admin(), public.is_super() to authenticated;

-- ---------- row level security ----------
alter table public.admins       enable row level security;
alter table public.devices      enable row level security;
alter table public.device_codes enable row level security;
alter table public.secrets      enable row level security;
alter table public.audit_log    enable row level security;

revoke all on public.admins, public.devices, public.device_codes, public.secrets, public.audit_log from anon, authenticated;
grant select (id, name, role, added_at, last_sign_in, removed_at) on public.admins to authenticated;
grant select (id, label, approved_by, approved_how, approved_at, last_seen_at, last_admin, fails, lock_until, removed_at) on public.devices to authenticated;
grant select on public.audit_log to authenticated;

create policy admins_read  on public.admins    for select to authenticated using (public.is_admin());
create policy devices_read on public.devices   for select to authenticated using (public.is_super());
create policy audit_read   on public.audit_log for select to authenticated using (public.is_admin());

-- The project does not auto-grant new tables; the Edge Function (service role) reads admins during recovery.
grant select on public.admins to service_role;
