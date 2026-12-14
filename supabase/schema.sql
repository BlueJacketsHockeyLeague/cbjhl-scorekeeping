-- Blue Jackets Hockey League Scorekeeper: database setup for Supabase.
-- Run this whole file once in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- It is safe to run again; it replaces the functions and policies.

-- ---------- Tables ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.config (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.teams (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.games (
  id text primary key,
  code text not null unique,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'final')),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.signatures (
  game_id text primary key references public.games(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------- Table access for the app (row-level security below still limits it to admins) ----------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- ---------- Who is an admin ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ---------- Row-level security: admins only on every table ----------
alter table public.admins enable row level security;
alter table public.config enable row level security;
alter table public.teams enable row level security;
alter table public.games enable row level security;
alter table public.signatures enable row level security;

drop policy if exists "admins read own row" on public.admins;
create policy "admins read own row" on public.admins for select to authenticated using (user_id = auth.uid());

drop policy if exists "admin all config" on public.config;
create policy "admin all config" on public.config for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin all teams" on public.teams;
create policy "admin all teams" on public.teams for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin all games" on public.games;
create policy "admin all games" on public.games for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin all signatures" on public.signatures;
create policy "admin all signatures" on public.signatures for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Anyone who is not an admin reaches data only through the functions below.

-- ---------- Public board: standings and scores, no rosters, no penalties detail, no codes ----------
create or replace function public.public_board() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'config', coalesce((select jsonb_build_object('season', data->'season', 'divisions', data->'divisions') from public.config where id = 1), '{}'::jsonb),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'division', data->>'division')) from public.teams), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object(
        'id', g.id, 'status', g.status,
        'division', g.data->>'division', 'homeId', g.data->>'homeId', 'awayId', g.data->>'awayId',
        'homeName', g.data->>'homeName', 'awayName', g.data->>'awayName',
        'homeDiv', g.data->>'homeDiv', 'awayDiv', g.data->>'awayDiv',
        'date', g.data->>'date', 'time', g.data->>'time', 'rink', g.data->>'rink', 'gameNo', g.data->>'gameNo',
        'counts', g.data->'counts', 'period', g.data->>'period',
        'goals', (select coalesce(jsonb_agg(jsonb_build_object('team', x->>'team', 'period', x->>'period', 'clock', x->>'clock', 'secs', x->'secs')), '[]'::jsonb)
                  from jsonb_array_elements(coalesce(g.data->'goals', '[]'::jsonb)) x),
        'pim', jsonb_build_object(
          'home', (select coalesce(sum((x->>'min')::numeric), 0) from jsonb_array_elements(coalesce(g.data->'penalties', '[]'::jsonb)) x where x->>'team' = 'home'),
          'away', (select coalesce(sum((x->>'min')::numeric), 0) from jsonb_array_elements(coalesce(g.data->'penalties', '[]'::jsonb)) x where x->>'team' = 'away'))
      )) from public.games g), '[]'::jsonb)
  );
$$;

-- ---------- Scorekeeper functions: the game code is the key ----------
create or replace function public._game_by_code(p_code text) returns public.games
language plpgsql stable security definer set search_path = public as $$
declare g public.games;
begin
  select * into g from public.games where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then raise exception 'That game code was not found.' using errcode = 'P0002'; end if;
  return g;
end $$;

create or replace function public.sk_open(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  return jsonb_build_object(
    'id', g.id, 'code', g.code, 'status', g.status, 'game', g.data,
    'homeTeam', (select data from public.teams where id = g.data->>'homeId'),
    'awayTeam', (select data from public.teams where id = g.data->>'awayId'),
    'signatures', coalesce((select data from public.signatures where game_id = g.id), '{}'::jsonb));
end $$;

-- Start a scheduled game: officials, lineups, scratches, subs.
create or replace function public.sk_start(p_code text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; patch jsonb;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'scheduled' then raise exception 'This game has already started.'; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into patch from jsonb_each(p)
    where key in ('refs', 'scorekeeper', 'lineups', 'scratches', 'subs');
  update public.games set status = 'live', data = data || patch || jsonb_build_object('period', '1', 'startedAt', extract(epoch from now()) * 1000), updated_at = now() where id = g.id;
end $$;

-- Score a live game: current period, goals, penalties.
create or replace function public.sk_update(p_code text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; patch jsonb;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into patch from jsonb_each(p)
    where key in ('period', 'goals', 'penalties');
  update public.games set data = data || patch, updated_at = now() where id = g.id;
end $$;

-- Save one signature: role is home, away or ref.
create or replace function public.sk_sign(p_code text, p_role text, p_sig jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  if p_role not in ('home', 'away', 'ref') then raise exception 'Unknown signature.'; end if;
  if length(p_sig::text) > 200000 then raise exception 'Signature is too large.'; end if;
  insert into public.signatures (game_id, data) values (g.id, jsonb_build_object(p_role, p_sig))
    on conflict (game_id) do update set data = public.signatures.data || jsonb_build_object(p_role, p_sig), updated_at = now();
end $$;

-- Finalize: needs all three signatures; locks the game for scorekeepers.
create or replace function public.sk_finalize(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; s jsonb; h int; a int;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  select data into s from public.signatures where game_id = g.id;
  if s is null or not (s ? 'home' and s ? 'away' and s ? 'ref') then raise exception 'All three signatures are needed first.'; end if;
  select count(*) filter (where x->>'team' = 'home'), count(*) filter (where x->>'team' = 'away') into h, a
    from jsonb_array_elements(coalesce(g.data->'goals', '[]'::jsonb)) x;
  update public.games set status = 'final',
    data = data || jsonb_build_object('final', jsonb_build_object('home', h, 'away', a), 'finalAt', extract(epoch from now()) * 1000),
    updated_at = now() where id = g.id;
end $$;

-- Reset a game started by mistake: back to scheduled, nothing recorded.
create or replace function public.sk_reset(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'Only a game in progress can be reset.'; end if;
  update public.games set status = 'scheduled',
    data = (data - 'refs' - 'scorekeeper' - 'lineups' - 'scratches' - 'subs' - 'startedAt' - 'final' - 'finalAt')
           || jsonb_build_object('period', '1', 'goals', '[]'::jsonb, 'penalties', '[]'::jsonb),
    updated_at = now()
  where id = g.id;
  delete from public.signatures where game_id = g.id;
end $$;
grant execute on function public.sk_reset(text) to anon, authenticated;

-- ---------- Who may call what ----------
revoke all on function public._game_by_code(text) from public, anon, authenticated;
grant execute on function public.public_board() to anon, authenticated;
grant execute on function public.sk_open(text) to anon, authenticated;
grant execute on function public.sk_start(text, jsonb) to anon, authenticated;
grant execute on function public.sk_update(text, jsonb) to anon, authenticated;
grant execute on function public.sk_sign(text, text, jsonb) to anon, authenticated;
grant execute on function public.sk_finalize(text) to anon, authenticated;
grant execute on function public.is_admin() to authenticated;

-- ---------- Starting settings (edit later on the Setup page) ----------
insert into public.config (id, data) values (1, '{
  "season": "2026–27",
  "divisions": ["10U Fantilli","10U Werenski","10U Sillinger","10U Coyle","12U Fantilli","12U Provorov","12U Werenski","12U Sillinger","14U Fantilli","14U Werenski"],
  "rinks": ["Dublin 1","Dublin 2","North 1","North 2","North 3","Easton 1","Easton 2","Ice Works","Fairgrounds"]
}'::jsonb) on conflict (id) do nothing;
