-- JobsInBrantford staff counter, steps 3 to 6: shared carts, hand-over and void receipts, holds,
-- returns, recalls, undo, client settings, photos. Every money action is one transaction that
-- re-checks each cheque, so two counters can never hand out the same cheque.

-- ---------- cheque state on each payroll line ----------
alter table public.payroll_lines
  add column rc        text,          -- receipt code (R- or V-) that collected or voided it
  add column col_by    text,          -- admin who handed it out
  add column col_by_id uuid references public.admins(id),
  add column col_at    timestamptz,
  add column collector text,
  add column hold      jsonb,         -- {reason, by, at}
  add column hold_log  jsonb not null default '[]'::jsonb,
  add column returned  jsonb,         -- {id, reason, note, by, at, from}
  add column recalled  text,          -- RC- id
  add column rcl       text check (rcl in ('waiting','received','voided'));

-- ---------- receipts, returns, recalls ----------
create table public.receipts (
  code      text primary key check (code ~ '^[RV]-[A-Z0-9]{6}$'),
  kind      text not null check (kind in ('pickup','void')),
  at        timestamptz not null default now(),
  by_name   text not null,
  by_id     uuid references public.admins(id),
  cart_ref  text not null default '',
  col       jsonb,                      -- {name, phone, isWorker}
  reason    text not null default '',
  photos    jsonb not null default '[]'::jsonb,   -- [{id: storage path, label}]
  items     jsonb not null default '[]'::jsonb,   -- [{wid, lid, code, we, chq, nm, jig, emp, co, cl, rate, hrs, net, gk, own, undone?, returned?}]
  total     numeric(12,2) not null default 0,
  skipped   jsonb not null default '[]'::jsonb,
  device    text not null default ''
);
create index receipts_at on public.receipts (at desc);

create table public.returns (
  id      text primary key,
  at      timestamptz not null default now(),
  by_name text not null,
  reason  text not null,
  note    text not null default '',
  photo   text,
  items   jsonb not null default '[]'::jsonb
);

create table public.recalls (
  id      text primary key,
  at      timestamptz not null default now(),
  by_name text not null,
  reason  text not null,
  note    text not null default '',
  items   jsonb not null default '[]'::jsonb
);

-- one row per cart; a device keeps the ref of its open cart, and the share link opens the same row elsewhere
create table public.carts (
  ref        text primary key check (ref ~ '^C-[A-Z0-9]{4,8}$'),
  items      jsonb not null default '[]'::jsonb,   -- [{id: "wk-YYYY-MM-DD|chq", t}]
  mode       text not null default 'pickup' check (mode in ('pickup','void')),
  created_at timestamptz not null default now(),
  created_by text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default '',
  closed_at  timestamptz,
  closed_by  text
);

-- client settings: aliases map a sheet spelling to one client key; info holds display name and pay frequency
create table public.client_alias (raw text primary key, key text not null);
create table public.client_info  (key text primary key, name text, freq text check (freq in ('weekly','biweekly')));

alter table public.receipts     enable row level security;
alter table public.returns      enable row level security;
alter table public.recalls      enable row level security;
alter table public.carts        enable row level security;
alter table public.client_alias enable row level security;
alter table public.client_info  enable row level security;
revoke all on public.receipts, public.returns, public.recalls, public.carts, public.client_alias, public.client_info from anon, authenticated;
grant select on public.receipts, public.returns, public.recalls, public.carts, public.client_alias, public.client_info to authenticated;
grant all on public.receipts, public.returns, public.recalls, public.carts, public.client_alias, public.client_info to service_role;
create policy receipts_read on public.receipts     for select to authenticated using (public.is_admin());
create policy returns_read  on public.returns      for select to authenticated using (public.is_admin());
create policy recalls_read  on public.recalls      for select to authenticated using (public.is_admin());
create policy carts_read    on public.carts        for select to authenticated using (public.is_admin());
create policy alias_read    on public.client_alias for select to authenticated using (public.is_admin());
create policy info_read     on public.client_info  for select to authenticated using (public.is_admin());

-- ---------- helpers ----------
-- whole months since the pay date (or week ending), as the counter counts them
create or replace function public._months_old(w public.payroll_weeks) returns int
language sql stable as $$
  select (extract(year from age((now() at time zone 'America/Toronto')::date, coalesce(w.pay_date, w.week_ending)))*12
        + extract(month from age((now() at time zone 'America/Toronto')::date, coalesce(w.pay_date, w.week_ending))))::int
$$;
create or replace function public._wid(w public.payroll_weeks) returns text language sql immutable as $$ select 'wk-' || w.week_ending::text $$;
create or replace function public._grp_key(l public.payroll_lines) returns text language sql immutable as $$
  select case when l.jig <> '' then 'J' || ltrim(l.jig, '0')
    else 'N' || upper(btrim(regexp_replace(l.name, '\s+', ' ', 'g'))) || '|' || upper(btrim(regexp_replace(l.client, '\s+', ' ', 'g'))) || '|' || upper(btrim(regexp_replace(l.emp_no, '\s+', ' ', 'g'))) end
$$;
create or replace function public._loc(co text) returns text language sql immutable as $$
  select case when btrim(coalesce(co,'')) in ('', '0') then 'N/A' else upper(btrim(co)) end
$$;

-- ---------- carts ----------
create or replace function public.cart_save(p_ref text, p_items jsonb, p_mode text default 'pickup') returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin();
begin
  insert into public.carts (ref, items, mode, created_by, updated_by) values (p_ref, coalesce(p_items,'[]'), coalesce(p_mode,'pickup'), me.name, me.name)
  on conflict (ref) do update set items = excluded.items, mode = excluded.mode, updated_at = now(), updated_by = me.name
    where public.carts.closed_at is null;
end $$;

-- ---------- hand-over (pickup) and void ----------
-- p: {code, kind:'pickup'|'void', line_ids:[uuid], col:{name,phone,isWorker}, who: group key collecting (or 'other'),
--     reason, photos:[{id,label}], cart_ref, device}
create or replace function public.handover_confirm(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.admins := _need_admin();
  isv boolean := (p->>'kind') = 'void';
  lid uuid; l public.payroll_lines; w public.payroll_weeks;
  items jsonb := '[]'; skipped jsonb := '[]'; tot numeric := 0; n int := 0;
  others text; detail text;
begin
  if not ((p->>'code') ~ (case when isv then '^V-[A-Z0-9]{6}$' else '^R-[A-Z0-9]{6}$' end)) then raise exception 'Bad receipt code.'; end if;
  if not isv and (coalesce(btrim(p->'col'->>'name'),'') = '' or length(regexp_replace(coalesce(p->'col'->>'phone',''), '\D', '', 'g')) not in (10, 11)) then
    raise exception 'Collector name and phone are needed.';
  end if;
  if isv and coalesce(btrim(p->>'reason'),'') = '' then raise exception 'A void reason is needed.'; end if;
  if jsonb_array_length(coalesce(p->'photos','[]')) = 0 then raise exception 'Photos are needed.'; end if;

  for lid in select (jsonb_array_elements_text(p->'line_ids'))::uuid loop
    select * into l from public.payroll_lines where id = lid for update;
    select * into w from public.payroll_weeks where id = l.week_id;
    if l.id is null or l.status is distinct from 'uncollected' or l.mode <> 'CHQ' or _months_old(w) >= 6 then
      skipped := skipped || to_jsonb(coalesce(l.chq, '?')); continue;
    end if;
    if isv then
      update public.payroll_lines set status = 'void', void_reason = p->>'reason', void_by = me.name, void_at = now(), rc = p->>'code', updated_at = now() where id = l.id;
    else
      update public.payroll_lines set status = 'collected', rc = p->>'code', col_by = me.name, col_by_id = me.id, col_at = now(),
        collector = btrim(p->'col'->>'name'), updated_at = now() where id = l.id;
    end if;
    items := items || jsonb_build_object('wid', _wid(w), 'lid', l.id, 'code', w.code, 'we', w.week_ending, 'chq', l.chq, 'nm', l.name, 'jig', l.jig,
      'emp', l.emp_no, 'co', _loc(l.co), 'cl', btrim(l.client), 'rate', l.rate, 'hrs', l.hours, 'net', l.net, 'gk', _grp_key(l),
      'own', _grp_key(l) = (p->>'who'));
    tot := tot + l.net; n := n + 1;
  end loop;

  if n = 0 then return jsonb_build_object('code', null, 'skipped', skipped); end if;

  -- newest week first, then cheque number
  select coalesce(jsonb_agg(x order by x->>'we' desc, nullif(regexp_replace(x->>'chq','\D','','g'),'')::bigint nulls last), '[]') into items from jsonb_array_elements(items) x;

  insert into public.receipts (code, kind, by_name, by_id, cart_ref, col, reason, photos, items, total, skipped, device)
  values (p->>'code', case when isv then 'void' else 'pickup' end, me.name, me.id, coalesce(p->>'cart_ref',''),
    case when isv then null else jsonb_build_object('name', btrim(p->'col'->>'name'), 'phone', p->'col'->>'phone', 'isWorker', coalesce((p->'col'->>'isWorker')::boolean, false)) end,
    coalesce(p->>'reason',''), p->'photos', items, tot, skipped, coalesce(p->>'device',''));

  update public.carts set items = '[]', closed_at = now(), closed_by = me.name where ref = p->>'cart_ref';

  if isv then
    select string_agg('#' || (x->>'chq') || ' ' || (x->>'nm'), ', ') into detail from jsonb_array_elements(items) x;
    perform _log(me.id, 'money', 'Cheques voided', (p->>'code') || ': ' || detail || ' (' || _money(tot) || '), ' || (p->>'reason'));
  else
    select string_agg(distinct x->>'nm', ', ') into others from jsonb_array_elements(items) x where not (x->>'own')::boolean;
    perform _log(me.id, 'money', 'Cheques collected', (p->>'code') || ': ' || n || ' cheque' || case when n > 1 then 's' else '' end || ', ' || _money(tot)
      || ', to ' || btrim(p->'col'->>'name') || ' (' || (p->'col'->>'phone') || ')' || coalesce(', collecting for ' || others, ''));
  end if;
  return jsonb_build_object('code', p->>'code', 'skipped', skipped, 'count', n, 'total', tot);
end $$;

-- ---------- undo (staff mistakes): same admin same day, or the superadmin ----------
create or replace function public.receipt_undo(p_code text, p_line_ids uuid[], p_reason text) returns int
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin(); r public.receipts; it jsonb; l public.payroll_lines; n int := 0; tot numeric := 0; detail text := ''; newitems jsonb := '[]';
  want text; undone jsonb;
begin
  select * into r from public.receipts where code = p_code for update;
  if r.code is null then raise exception 'Receipt not found.'; end if;
  if not (me.role = 'super' or (r.by_id = me.id and (r.at at time zone 'America/Toronto')::date = (now() at time zone 'America/Toronto')::date)) then
    raise exception 'Only % can undo this, on the same day. After that, only the Superadmin can.', r.by_name;
  end if;
  if coalesce(btrim(p_reason),'') = '' then raise exception 'A reason is needed.'; end if;
  want := case when r.kind = 'void' then 'void' else 'collected' end;
  undone := jsonb_build_object('at', now(), 'by', me.name, 'reason', p_reason);
  for it in select * from jsonb_array_elements(r.items) loop
    if (it->>'lid')::uuid = any(p_line_ids) and it->'undone' is null and it->'returned' is null then
      select * into l from public.payroll_lines where id = (it->>'lid')::uuid for update;
      if l.id is not null and l.status = want and l.rc = r.code and l.recalled is null then
        update public.payroll_lines set status = 'uncollected', rc = null, col_by = null, col_by_id = null, col_at = null, collector = null,
          void_reason = null, void_by = null, void_at = null, updated_at = now() where id = l.id;
        it := it || jsonb_build_object('undone', undone);
        n := n + 1; tot := tot + l.net; detail := detail || case when detail = '' then '' else ', ' end || '#' || l.chq || ' ' || l.name;
      end if;
    end if;
    newitems := newitems || it;
  end loop;
  if n = 0 then raise exception 'Those cheques changed before you saved. Nothing was undone.'; end if;
  update public.receipts set items = newitems where code = r.code;
  perform _log(me.id, 'money', case when r.kind = 'void' then 'Void undone' else 'Pickup undone' end,
    r.code || ': ' || detail || ' (' || _money(tot) || ') back to uncollected. ' || p_reason);
  return n;
end $$;

-- ---------- holds ----------
create or replace function public.hold_set(p_line_ids uuid[], p_reason text, p_lift boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin(); l public.payroll_lines; w public.payroll_weeks; n int := 0; detail text := '';
begin
  if coalesce(btrim(p_reason),'') = '' then raise exception 'A reason is needed.'; end if;
  for l in select * from public.payroll_lines where id = any(p_line_ids) and status = 'uncollected' for update loop
    if p_lift then
      if l.hold is null then continue; end if;
      update public.payroll_lines set hold_log = hold_log || (hold || jsonb_build_object('liftedBy', me.name, 'liftedAt', now(), 'liftReason', p_reason)), hold = null, updated_at = now() where id = l.id;
    else
      if l.hold is not null then continue; end if;
      update public.payroll_lines set hold = jsonb_build_object('reason', btrim(p_reason), 'by', me.name, 'at', now()), updated_at = now() where id = l.id;
    end if;
    select * into w from public.payroll_weeks where id = l.week_id;
    n := n + 1; detail := detail || case when detail = '' then '' else ', ' end || '#' || l.chq || ' ' || w.code || ' ' || l.name;
  end loop;
  if n = 0 then raise exception 'Those cheques changed before you saved.'; end if;
  perform _log(me.id, 'money', case when p_lift then 'Hold lifted' else 'Hold placed' end, detail || ': ' || btrim(p_reason));
  return n;
end $$;

-- ---------- returns: a worker hands back a collected cheque ----------
create or replace function public.return_record(p_id text, p_line_ids uuid[], p_reason text, p_note text, p_photo text) returns int
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin(); l public.payroll_lines; w public.payroll_weeks; v_items jsonb := '[]'; n int := 0; tot numeric := 0; from_code text; detail text := '';
begin
  if p_id !~ '^RT-[A-Z0-9]{5}$' then raise exception 'Bad return id.'; end if;
  if p_reason not in ('Paid separately','Owes the company','Other') then raise exception 'Pick a reason.'; end if;
  if p_reason = 'Other' and coalesce(btrim(p_note),'') = '' then raise exception 'A note is needed.'; end if;
  if coalesce(p_photo,'') = '' then raise exception 'A photo is needed.'; end if;
  for l in select * from public.payroll_lines where id = any(p_line_ids) and status = 'collected' and recalled is null for update loop
    select * into w from public.payroll_weeks where id = l.week_id;
    from_code := l.rc;
    update public.payroll_lines set status = 'uncollected', rc = null, col_by = null, col_by_id = null, col_at = null, collector = null,
      returned = jsonb_build_object('id', p_id, 'reason', p_reason, 'note', btrim(coalesce(p_note,'')), 'by', me.name, 'at', now(), 'from', from_code),
      updated_at = now() where id = l.id;
    update public.receipts set items = (select jsonb_agg(case when (x->>'lid')::uuid = l.id then x || jsonb_build_object('returned', p_id) else x end) from jsonb_array_elements(public.receipts.items) x)
      where code = from_code;
    v_items := v_items || jsonb_build_object('wid', _wid(w), 'lid', l.id, 'code', w.code, 'chq', l.chq, 'nm', l.name, 'net', l.net, 'from', from_code);
    n := n + 1; tot := tot + l.net; detail := detail || case when detail = '' then '' else ', ' end || '#' || l.chq || ' ' || l.name;
  end loop;
  if n = 0 then raise exception 'Those cheques changed before you saved. Nothing was recorded.'; end if;
  insert into public.returns (id, by_name, reason, note, photo, items) values (p_id, me.name, p_reason, btrim(coalesce(p_note,'')), p_photo, v_items);
  perform _log(me.id, 'money', 'Cheque returned', p_id || ': ' || detail || ' (' || _money(tot) || '), ' || p_reason || coalesce(': ' || nullif(btrim(p_note),''), ''));
  return n;
end $$;

-- ---------- recalls: we ask for cheques back ----------
create or replace function public.recall_create(p_id text, p_line_ids uuid[], p_reason text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin(); l public.payroll_lines; w public.payroll_weeks; items jsonb := '[]'; nout int := 0; nvoid int := 0; tot numeric := 0;
  why text := p_reason || coalesce(': ' || nullif(btrim(p_note),''), ''); detail text := '';
begin
  if p_id !~ '^RC-[A-Z0-9]{4}$' then raise exception 'Bad recall id.'; end if;
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Pick a reason.'; end if;
  if p_reason = 'Other' and coalesce(btrim(p_note),'') = '' then raise exception 'A note is needed.'; end if;
  for l in select * from public.payroll_lines where id = any(p_line_ids) and mode = 'CHQ' for update loop
    select * into w from public.payroll_weeks where id = l.week_id;
    if l.status = 'collected' and l.recalled is null then
      update public.payroll_lines set recalled = p_id, rcl = 'waiting', updated_at = now() where id = l.id;
      items := items || jsonb_build_object('wid', _wid(w), 'lid', l.id, 'code', w.code, 'chq', l.chq, 'nm', l.name, 'net', l.net, 'was', 'collected', 'rc', l.rc, 'state', 'waiting');
      nout := nout + 1;
    elsif l.status = 'uncollected' then
      update public.payroll_lines set status = 'void', void_reason = 'Recalled (' || p_id || '): ' || why, void_by = me.name, void_at = now(),
        recalled = p_id, rcl = 'voided', updated_at = now() where id = l.id;
      items := items || jsonb_build_object('wid', _wid(w), 'lid', l.id, 'code', w.code, 'chq', l.chq, 'nm', l.name, 'net', l.net, 'was', 'uncollected', 'state', 'voided');
      nvoid := nvoid + 1;
    else continue; end if;
    tot := tot + l.net; detail := detail || case when detail = '' then '' else ', ' end || '#' || l.chq || ' ' || l.name;
  end loop;
  if nout + nvoid = 0 then raise exception 'Those cheques changed before you saved. Nothing was recalled.'; end if;
  insert into public.recalls (id, by_name, reason, note, items) values (p_id, me.name, p_reason, btrim(coalesce(p_note,'')), items);
  perform _log(me.id, 'money', 'Recall created', p_id || ': ' || detail || ' (' || _money(tot) || '), ' || why || '. ' || nout || ' to bring back, ' || nvoid || ' voided');
  return jsonb_build_object('out', nout, 'voided', nvoid);
end $$;

create or replace function public.recall_receive(p_line_id uuid, p_photo text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin(); l public.payroll_lines;
begin
  if coalesce(p_photo,'') = '' then raise exception 'A photo is needed.'; end if;
  select * into l from public.payroll_lines where id = p_line_id for update;
  if l.id is null or l.rcl is distinct from 'waiting' then raise exception 'That cheque is not waiting to come back.'; end if;
  update public.payroll_lines set rcl = 'received', updated_at = now() where id = l.id;
  update public.recalls set items = (select jsonb_agg(case when (x->>'lid')::uuid = l.id then x || jsonb_build_object('state','received','rat', now(),'rby', me.name,'photo', p_photo) else x end) from jsonb_array_elements(items) x)
    where id = l.recalled;
  perform _log(me.id, 'money', 'Recalled cheque received', l.recalled || ': #' || l.chq || ' ' || l.name || ' (' || _money(l.net) || ')');
end $$;

-- ---------- clients ----------
create or replace function public.client_set(p_key text, p_name text default null, p_freq text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin();
begin
  insert into public.client_info (key, name, freq) values (p_key, nullif(btrim(p_name),''), p_freq)
  on conflict (key) do update set name = coalesce(nullif(btrim(p_name),''), public.client_info.name), freq = coalesce(p_freq, public.client_info.freq);
  perform _log(me.id, 'other', 'Client changed', p_key || coalesce(' renamed to ' || nullif(btrim(p_name),''), '') || coalesce(' paid ' || p_freq, ''));
end $$;

create or replace function public.client_merge(p_keys text[], p_keep text, p_keep_name text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin(); k text;
begin
  foreach k in array p_keys loop
    if k = p_keep then continue; end if;
    update public.client_alias set key = p_keep where key = k;
    insert into public.client_alias (raw, key) values (k, p_keep) on conflict (raw) do update set key = p_keep;
  end loop;
  delete from public.client_alias where raw = p_keep;
  insert into public.client_info (key, name) values (p_keep, p_keep_name) on conflict (key) do update set name = coalesce(public.client_info.name, excluded.name);
  perform _log(me.id, 'other', 'Clients merged', array_to_string(p_keys, ', ') || ' → ' || p_keep_name);
end $$;

create or replace function public.client_split(p_key text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_admin();
begin
  delete from public.client_alias where key = p_key;
  perform _log(me.id, 'other', 'Client spellings split', p_key);
end $$;

-- ---------- deleting a week also takes its cheques off receipts, returns and recalls ----------
create or replace function public.payroll_delete_week(p_week uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); w public.payroll_weeks; n int; t numeric; wid text;
begin
  select * into w from public.payroll_weeks where id = p_week for update;
  if w.id is null then raise exception 'That week is not here.'; end if;
  wid := _wid(w);
  select count(*), coalesce(sum(net),0) into n, t from public.payroll_lines where week_id = w.id and status in ('uncollected','collected');
  update public.receipts set items = coalesce((select jsonb_agg(x) from jsonb_array_elements(items) x where x->>'wid' <> wid), '[]'),
    total = coalesce((select sum((x->>'net')::numeric) from jsonb_array_elements(items) x where x->>'wid' <> wid), 0)
    where items @> jsonb_build_array(jsonb_build_object('wid', wid));
  delete from public.receipts where items = '[]'::jsonb;
  update public.returns set items = coalesce((select jsonb_agg(x) from jsonb_array_elements(items) x where x->>'wid' <> wid), '[]') where items @> jsonb_build_array(jsonb_build_object('wid', wid));
  delete from public.returns where items = '[]'::jsonb;
  update public.recalls set items = coalesce((select jsonb_agg(x) from jsonb_array_elements(items) x where x->>'wid' <> wid), '[]') where items @> jsonb_build_array(jsonb_build_object('wid', wid));
  delete from public.recalls where items = '[]'::jsonb;
  delete from public.payroll_weeks where id = w.id;
  perform _log(me.id, 'payroll', 'Payroll week deleted', w.code || ' (week ending ' || w.week_ending || '): ' || n || ' cheques, ' || _money(t));
end $$;

revoke all on function public.cart_save(text,jsonb,text), public.handover_confirm(jsonb), public.receipt_undo(text,uuid[],text),
  public.hold_set(uuid[],text,boolean), public.return_record(text,uuid[],text,text,text), public.recall_create(text,uuid[],text,text),
  public.recall_receive(uuid,text), public.client_set(text,text,text), public.client_merge(text[],text,text), public.client_split(text),
  public.payroll_delete_week(uuid) from public, anon;
grant execute on function public.cart_save(text,jsonb,text), public.handover_confirm(jsonb), public.receipt_undo(text,uuid[],text),
  public.hold_set(uuid[],text,boolean), public.return_record(text,uuid[],text,text,text), public.recall_create(text,uuid[],text,text),
  public.recall_receive(uuid,text), public.client_set(text,text,text), public.client_merge(text[],text,text), public.client_split(text),
  public.payroll_delete_week(uuid) to authenticated;

-- ---------- photos (ID cards, VOID cheques, returns, recalls): private, admins only ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('photos', 'photos', false, 5242880, array['image/jpeg'])
  on conflict (id) do nothing;
create policy photos_read   on storage.objects for select to authenticated using (bucket_id = 'photos' and public.is_admin());
create policy photos_insert on storage.objects for insert to authenticated with check (bucket_id = 'photos' and public.is_admin());

-- ---------- live updates between counters ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.payroll_lines, public.payroll_weeks, public.receipts, public.returns, public.recalls, public.carts, public.client_alias, public.client_info;
  end if;
end $$;
