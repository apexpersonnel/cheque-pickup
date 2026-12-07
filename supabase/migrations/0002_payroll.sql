-- JobsInBrantford staff counter, sub-step 2: weekly payroll uploads.
-- A week = one payroll sheet. Every row of the sheet is kept (including $0 rows) for the record and the hours report.
-- Rows that are real cheques (mode CHQ and net pay > 0) get a status: uncollected / collected / void.

create table public.payroll_weeks (
  id            uuid primary key default gen_random_uuid(),
  code          text not null,                 -- e.g. WE1121
  week_ending   date not null unique,
  pay_date      date,
  sheet_office  text not null default '',
  freq          text not null default '',
  period_text   text not null default '',
  created_at    timestamptz not null default now()
);

create table public.payroll_uploads (
  id        uuid primary key default gen_random_uuid(),
  week_id   uuid not null references public.payroll_weeks(id) on delete cascade,
  at        timestamptz not null default now(),
  admin_id  uuid references public.admins(id),
  admin_name text not null,
  file_name text not null default '',
  file_path text,                               -- copy of the Excel in storage (bucket payroll-files)
  cheques   int not null default 0,
  total     numeric(12,2) not null default 0
);
create index payroll_uploads_week on public.payroll_uploads (week_id, at);

create table public.payroll_lines (
  id        uuid primary key default gen_random_uuid(),
  week_id   uuid not null references public.payroll_weeks(id) on delete cascade,
  row_no    int not null default 0,
  co        text not null default '',
  client    text not null default '',
  last_name text not null default '',
  first_name text not null default '',
  emp_no    text not null default '',
  jig       text not null default '',
  jig_key   text generated always as (ltrim(jig, '0')) stored,
  name      text not null default '',
  info      text not null default '',
  pay_prd   text not null default '',
  start_week text not null default '',
  recruiter text not null default '',
  ts_hours  numeric(10,2) not null default 0,
  hours     numeric(10,2) not null default 0,
  rate      numeric(10,2) not null default 0,
  ot        numeric(10,2) not null default 0,
  missing   numeric(10,2) not null default 0,
  stat      numeric(10,2) not null default 0,
  gross     numeric(12,2) not null default 0,
  net       numeric(12,2) not null default 0,
  mode      text not null default '',             -- CHQ | DD | TP | ?<raw>
  chq       text not null default '',
  comments  text not null default '',
  status    text check (status in ('uncollected','collected','void')),
  void_reason text,
  void_at   timestamptz,
  void_by   text,
  updated_at timestamptz not null default now()
);
create index payroll_lines_week on public.payroll_lines (week_id);
create index payroll_lines_jig on public.payroll_lines (jig_key) where jig <> '';
create unique index payroll_lines_cheque on public.payroll_lines (week_id, chq) where status is not null;

alter table public.payroll_weeks   enable row level security;
alter table public.payroll_uploads enable row level security;
alter table public.payroll_lines   enable row level security;
revoke all on public.payroll_weeks, public.payroll_uploads, public.payroll_lines from anon, authenticated;
grant select on public.payroll_weeks, public.payroll_uploads, public.payroll_lines to authenticated;
grant all on public.payroll_weeks, public.payroll_uploads, public.payroll_lines to service_role;
create policy weeks_read   on public.payroll_weeks   for select to authenticated using (public.is_admin());
create policy uploads_read on public.payroll_uploads for select to authenticated using (public.is_admin());
create policy lines_read   on public.payroll_lines   for select to authenticated using (public.is_admin());

create or replace function public._need_admin() returns public.admins
language plpgsql stable security definer set search_path = public as $$
declare a public.admins;
begin
  select * into a from public.admins where auth_user_id = auth.uid() and removed_at is null;
  if a.id is null then raise exception 'Not signed in.' using errcode = '42501'; end if;
  return a;
end $$;
revoke all on function public._need_admin() from public, anon, authenticated;

create or replace function public._money(n numeric) returns text
language sql immutable as $$ select case when n < 0 then '-' else '' end || '$' || to_char(abs(n), 'FM999,999,990.00') $$;

-- Save (or re-save) a week. p_week: {code, week_ending, pay_date, sheet_office, freq, period_text}
-- p_lines: array of {r,co,cl,ln,fn,emp,jig,nm,info,prd,start,rec,ts,hrs,rate,ot,miss,stat,gross,net,mode,chq,cmt}
-- Re-upload rules: collected/voided cheques never change; uncollected cheques get the new values;
-- uncollected cheques missing from the new sheet are voided ("Removed in re-upload").
create or replace function public.payroll_save(p_week jsonb, p_lines jsonb, p_file text, p_file_path text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me public.admins := _need_admin();
  w public.payroll_weeks; existed boolean; l jsonb; o public.payroll_lines;
  is_chq boolean; n_add int := 0; n_chg int := 0; n_void int := 0; n_chq int := 0; tot numeric := 0; detail text;
  seen text[] := '{}';
begin
  if coalesce(p_week->>'code','') !~ '^WE\d{4}$' then raise exception 'Week code missing.'; end if;
  if (p_week->>'week_ending') is null then raise exception 'Week-ending date missing.'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'No payroll rows to save.'; end if;

  select * into w from public.payroll_weeks where week_ending = (p_week->>'week_ending')::date for update;
  existed := w.id is not null;
  if not existed then
    insert into public.payroll_weeks (code, week_ending, pay_date, sheet_office, freq, period_text)
    values (p_week->>'code', (p_week->>'week_ending')::date, nullif(p_week->>'pay_date','')::date,
            coalesce(p_week->>'sheet_office',''), coalesce(p_week->>'freq',''), coalesce(p_week->>'period_text',''))
    returning * into w;
  else
    update public.payroll_weeks set code = p_week->>'code', pay_date = nullif(p_week->>'pay_date','')::date,
      sheet_office = coalesce(p_week->>'sheet_office',''), freq = coalesce(p_week->>'freq',''), period_text = coalesce(p_week->>'period_text','')
      where id = w.id returning * into w;
    delete from public.payroll_lines where week_id = w.id and status is null;   -- non-cheque rows are simply replaced
  end if;

  for l in select * from jsonb_array_elements(p_lines) loop
    is_chq := (l->>'mode') = 'CHQ' and coalesce((l->>'net')::numeric, 0) > 0;
    if is_chq then
      if (l->>'chq') = any(seen) then raise exception 'Cheque number % is used twice in this sheet.', l->>'chq'; end if;
      seen := seen || (l->>'chq');
      n_chq := n_chq + 1; tot := tot + (l->>'net')::numeric;
    end if;
    o := null;
    if is_chq and existed then
      select * into o from public.payroll_lines where week_id = w.id and status is not null and chq = l->>'chq' for update;
    end if;
    if o.id is not null then
      if o.status = 'uncollected' then
        if (o.net, o.name, o.jig, o.client) is distinct from ((l->>'net')::numeric, coalesce(l->>'nm',''), coalesce(l->>'jig',''), coalesce(l->>'cl','')) then
          n_chg := n_chg + 1;
        end if;
        update public.payroll_lines set row_no = coalesce((l->>'r')::int,0), co = coalesce(l->>'co',''), client = coalesce(l->>'cl',''),
          last_name = coalesce(l->>'ln',''), first_name = coalesce(l->>'fn',''), emp_no = coalesce(l->>'emp',''), jig = coalesce(l->>'jig',''),
          name = coalesce(l->>'nm',''), info = coalesce(l->>'info',''), pay_prd = coalesce(l->>'prd',''), start_week = coalesce(l->>'start',''),
          recruiter = coalesce(l->>'rec',''), ts_hours = coalesce((l->>'ts')::numeric,0), hours = coalesce((l->>'hrs')::numeric,0),
          rate = coalesce((l->>'rate')::numeric,0), ot = coalesce((l->>'ot')::numeric,0), missing = coalesce((l->>'miss')::numeric,0),
          stat = coalesce((l->>'stat')::numeric,0), gross = coalesce((l->>'gross')::numeric,0), net = coalesce((l->>'net')::numeric,0),
          mode = coalesce(l->>'mode',''), comments = coalesce(l->>'cmt',''), updated_at = now()
          where id = o.id;
      end if;  -- collected or void: leave exactly as it was
    else
      if is_chq and existed then n_add := n_add + 1; end if;
      insert into public.payroll_lines (week_id, row_no, co, client, last_name, first_name, emp_no, jig, name, info, pay_prd, start_week, recruiter,
        ts_hours, hours, rate, ot, missing, stat, gross, net, mode, chq, comments, status)
      values (w.id, coalesce((l->>'r')::int,0), coalesce(l->>'co',''), coalesce(l->>'cl',''), coalesce(l->>'ln',''), coalesce(l->>'fn',''),
        coalesce(l->>'emp',''), coalesce(l->>'jig',''), coalesce(l->>'nm',''), coalesce(l->>'info',''), coalesce(l->>'prd',''),
        coalesce(l->>'start',''), coalesce(l->>'rec',''), coalesce((l->>'ts')::numeric,0), coalesce((l->>'hrs')::numeric,0),
        coalesce((l->>'rate')::numeric,0), coalesce((l->>'ot')::numeric,0), coalesce((l->>'miss')::numeric,0), coalesce((l->>'stat')::numeric,0),
        coalesce((l->>'gross')::numeric,0), coalesce((l->>'net')::numeric,0), coalesce(l->>'mode',''), coalesce(l->>'chq',''),
        coalesce(l->>'cmt',''), case when is_chq then 'uncollected' end);
    end if;
  end loop;

  if existed then
    update public.payroll_lines set status = 'void', void_reason = 'Removed in re-upload', void_at = now(), void_by = me.name, updated_at = now()
      where week_id = w.id and status = 'uncollected' and not (chq = any(seen));
    get diagnostics n_void = row_count;
    detail := w.code || ': ' || n_add || ' new, ' || n_chg || ' changed, ' || n_void || ' voided (removed in re-upload)';
  else
    detail := w.code || ': ' || n_chq || ' cheques, ' || _money(tot);
  end if;

  insert into public.payroll_uploads (week_id, admin_id, admin_name, file_name, file_path, cheques, total)
  values (w.id, me.id, me.name, coalesce(p_file,''), p_file_path, n_chq, tot);
  perform _log(me.id, 'payroll', case when existed then 'Payroll re-uploaded' else 'Payroll uploaded' end, detail);
  return jsonb_build_object('week_id', w.id, 'existed', existed, 'cheques', n_chq, 'added', n_add, 'changed', n_chg, 'voided', n_void);
end $$;

create or replace function public.payroll_delete_week(p_week uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.admins := _need_super(); w public.payroll_weeks; n int; t numeric;
begin
  select * into w from public.payroll_weeks where id = p_week for update;
  if w.id is null then raise exception 'That week is not here.'; end if;
  select count(*), coalesce(sum(net),0) into n, t from public.payroll_lines where week_id = w.id and status in ('uncollected','collected');
  delete from public.payroll_weeks where id = w.id;
  perform _log(me.id, 'payroll', 'Payroll week deleted', w.code || ' (week ending ' || w.week_ending || '): ' || n || ' cheques, ' || _money(t));
end $$;

revoke all on function public.payroll_save(jsonb,jsonb,text,text), public.payroll_delete_week(uuid), public._money(numeric) from public, anon;
grant execute on function public.payroll_save(jsonb,jsonb,text,text), public.payroll_delete_week(uuid) to authenticated;

-- Storage for the original Excel files (private; admins only).
insert into storage.buckets (id, name, public, file_size_limit) values ('payroll-files', 'payroll-files', false, 20971520)
  on conflict (id) do nothing;
create policy payroll_files_read   on storage.objects for select to authenticated using (bucket_id = 'payroll-files' and public.is_admin());
create policy payroll_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'payroll-files' and public.is_admin());
