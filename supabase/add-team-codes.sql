-- Private Game Day codes. Run once in the Supabase SQL Editor; safe to re-run (existing codes are kept).
-- The Game Day page now opens with a random code per team instead of the team name (E10A).
-- Codes live in their own table that only signed-in admins can read. No rosters, plans or logs are changed.

create table if not exists public.team_codes (
  team_id text primary key references public.teams(id) on delete cascade,
  code text not null unique,
  created_at timestamptz not null default now()
);
alter table public.team_codes enable row level security;
revoke all on public.team_codes from public, anon, authenticated;
grant select on public.team_codes to authenticated;
drop policy if exists "admins read team codes" on public.team_codes;
create policy "admins read team codes" on public.team_codes for select to authenticated using (public.is_admin());

-- 8 random characters, leaving out look-alikes (I, L, O, 0, 1).
create or replace function public._new_team_code() returns text
language plpgsql volatile set search_path = public as $$
declare abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; c text; i int;
begin
  loop
    b := uuid_send(gen_random_uuid()); c := '';
    foreach i in array array[0,1,2,3,4,5,9,10] loop
      c := c || substr(abc, 1 + get_byte(b, i) % 31, 1);
    end loop;
    exit when not exists (select 1 from public.team_codes where code = c);
  end loop;
  return c;
end $$;

-- Every new team gets a code by itself.
create or replace function public._add_team_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.team_codes (team_id, code) values (new.id, public._new_team_code()) on conflict (team_id) do nothing;
  return new;
end $$;
drop trigger if exists team_code_on_insert on public.teams;
create trigger team_code_on_insert after insert on public.teams for each row execute function public._add_team_code();

-- Codes for the teams that already exist.
do $$
declare r record;
begin
  for r in select t.id from public.teams t where not exists (select 1 from public.team_codes c where c.team_id = t.id) loop
    insert into public.team_codes (team_id, code) values (r.id, public._new_team_code());
  end loop;
end $$;

-- Replace one team's code (admins only). The old code stops working right away.
create or replace function public.admin_new_team_code(p_team text) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  c := public._new_team_code();
  update public.team_codes set code = c, created_at = now() where team_id = p_team;
  if not found then raise exception 'Team not found.'; end if;
  return c;
end $$;

-- Every Game Day function finds its team through this one, so the team name no longer opens anything.
create or replace function public._team_by_code(p_code text) returns public.teams
language plpgsql stable security definer set search_path = public as $$
declare t public.teams;
begin
  select x.* into t from public.teams x join public.team_codes c on c.team_id = x.id
    where c.code = upper(regexp_replace(coalesce(p_code,''),'[^A-Za-z0-9]','','g'));
  if not found then raise exception 'That team code was not found.' using errcode = 'P0002'; end if;
  return t;
end $$;

revoke all on function public._team_by_code(text) from public, anon, authenticated;
revoke all on function public._new_team_code() from public, anon, authenticated;
revoke all on function public._add_team_code() from public, anon, authenticated;
revoke all on function public.admin_new_team_code(text) from public, anon;
grant execute on function public.admin_new_team_code(text) to authenticated;
-- Turns Game Day back on if it was switched off.
grant execute on function public.gp_team(text), public.gp_save(text, jsonb),
  public.gp_playmaker_add(text, jsonb), public.gp_playmaker_remove(text, text),
  public.gp_goalie_add(text, jsonb), public.gp_goalie_remove(text, text) to anon, authenticated;

-- Editing or importing a team in Setup rewrites its record. This keeps the coaches' plan and logs when that happens.
create or replace function public._keep_gameday() returns trigger
language plpgsql set search_path = public as $$
declare k text;
begin
  foreach k in array array['gameplan','playmakers','goalies_log','gp_only'] loop
    if old.data ? k and not new.data ? k then new.data := new.data || jsonb_build_object(k, old.data->k); end if;
  end loop;
  return new;
end $$;
drop trigger if exists keep_gameday on public.teams;
create trigger keep_gameday before update on public.teams for each row execute function public._keep_gameday();
revoke all on function public._keep_gameday() from public, anon, authenticated;
