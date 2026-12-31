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
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'division', data->>'division')) from public.teams where coalesce(data->>'gp_only','') <> 'true'), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object(
        'id', g.id, 'status', g.status,
        'division', g.data->>'division', 'homeId', g.data->>'homeId', 'awayId', g.data->>'awayId',
        'homeName', g.data->>'homeName', 'awayName', g.data->>'awayName',
        'homeDiv', g.data->>'homeDiv', 'awayDiv', g.data->>'awayDiv',
        'date', g.data->>'date', 'time', g.data->>'time', 'rink', g.data->>'rink', 'gameNo', g.data->>'gameNo',
        'counts', g.data->'counts', 'period', g.data->>'period',
        'forfeit', case when g.data->'forfeit' is not null then jsonb_build_object('team', g.data->'forfeit'->>'team') else null end,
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
    where key in ('refs', 'scorekeeper', 'lineups', 'scratches', 'subs', 'coaches');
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
    data = (data - 'refs' - 'scorekeeper' - 'lineups' - 'scratches' - 'subs' - 'coaches' - 'lockReq' - 'lockDenied' - 'startedAt' - 'final' - 'finalAt')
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

-- ---------- Live scoring: one scoring device, one event at a time ----------

-- The scoring device "holds" the game until the game ends or another device presses "Take over scoring".
-- There is no time limit: a quiet stretch never hands the game to someone else.
create or replace function public._lock_ok(g public.games, p_device text) returns boolean
language sql stable as $$
  select g.data->'lock' is null
      or g.data->'lock'->>'device' = p_device;
$$;

create or replace function public._set_lock(p_id text, p_device text) returns void
language sql security definer set search_path = public as $$
  update public.games set data = jsonb_set(data, '{lock}', jsonb_build_object('device', p_device, 'at', extract(epoch from now()) * 1000)) where id = p_id;
$$;

-- Add, replace or remove one goal or penalty by its id, under a row lock.
create or replace function public._apply_event(p_id text, p_kind text, p_event jsonb, p_delete boolean) returns void
language plpgsql security definer set search_path = public as $$
declare k text; arr jsonb; eid text;
begin
  if p_kind = 'goal' then k := 'goals'; elsif p_kind = 'penalty' then k := 'penalties'; else raise exception 'Unknown event type.'; end if;
  eid := p_event->>'id';
  if eid is null or eid = '' then raise exception 'Missing event id.'; end if;
  if length(p_event::text) > 5000 then raise exception 'Event is too large.'; end if;
  select coalesce(data->k, '[]'::jsonb) into arr from public.games where id = p_id for update;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into arr from jsonb_array_elements(arr) x where x->>'id' <> eid;
  if not p_delete then arr := arr || jsonb_build_array(p_event); end if;
  update public.games set data = jsonb_set(data, array[k], arr), updated_at = now() where id = p_id;
end $$;

-- Scorekeeper: claim or renew the hold. p_force takes over from another device.
create or replace function public.sk_claim(p_code text, p_device text, p_force boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  if g.status = 'live' and (p_force or public._lock_ok(g, p_device)) then perform public._set_lock(g.id, p_device); return jsonb_build_object('holder', true); end if;
  return jsonb_build_object('holder', g.status = 'live' and public._lock_ok(g, p_device), 'lock', g.data->'lock');
end $$;

-- Scorekeeper: one goal or penalty.
create or replace function public.sk_event(p_code text, p_kind text, p_event jsonb, p_delete boolean, p_device text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  if not public._lock_ok(g, p_device) then raise exception 'This game is being scored on another device.'; end if;
  perform public._apply_event(g.id, p_kind, p_event, p_delete);
  perform public._set_lock(g.id, p_device);
end $$;

-- Scorekeeper: current period.
create or replace function public.sk_period(p_code text, p_period text, p_device text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  if not public._lock_ok(g, p_device) then raise exception 'This game is being scored on another device.'; end if;
  if p_period not in ('1', '2', '3') then raise exception 'Unknown period.'; end if;
  update public.games set data = jsonb_set(data, '{period}', to_jsonb(p_period)), updated_at = now() where id = g.id;
  perform public._set_lock(g.id, p_device);
end $$;

-- Start: the starting device becomes the scorer.
drop function if exists public.sk_start(text, jsonb);
create or replace function public.sk_start(p_code text, p jsonb, p_device text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; patch jsonb;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'scheduled' then raise exception 'This game has already started.'; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into patch from jsonb_each(p)
    where key in ('refs', 'scorekeeper', 'lineups', 'scratches', 'subs', 'coaches');
  update public.games set status = 'live',
    data = data || patch || jsonb_build_object('period', '1', 'startedAt', extract(epoch from now()) * 1000,
      'lock', jsonb_build_object('device', p_device, 'at', extract(epoch from now()) * 1000)),
    updated_at = now() where id = g.id;
end $$;

-- Finalize and reset: only from the scoring device.
drop function if exists public.sk_finalize(text);
create or replace function public.sk_finalize(p_code text, p_device text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; s jsonb; h int; a int;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  if not public._lock_ok(g, p_device) then raise exception 'This game is being scored on another device.'; end if;
  select data into s from public.signatures where game_id = g.id;
  if s is null or not (s ? 'home' and s ? 'away' and s ? 'ref') then raise exception 'All three signatures are needed first.'; end if;
  select count(*) filter (where x->>'team' = 'home'), count(*) filter (where x->>'team' = 'away') into h, a
    from jsonb_array_elements(coalesce(g.data->'goals', '[]'::jsonb)) x;
  update public.games set status = 'final',
    data = (data - 'lock') || jsonb_build_object('final', jsonb_build_object('home', h, 'away', a), 'finalAt', extract(epoch from now()) * 1000),
    updated_at = now() where id = g.id;
end $$;

drop function if exists public.sk_reset(text);
create or replace function public.sk_reset(p_code text, p_device text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  if g.status <> 'live' then raise exception 'Only a game in progress can be reset.'; end if;
  if not public._lock_ok(g, p_device) then raise exception 'This game is being scored on another device.'; end if;
  update public.games set status = 'scheduled',
    data = (data - 'refs' - 'scorekeeper' - 'lineups' - 'scratches' - 'subs' - 'coaches' - 'lockReq' - 'lockDenied' - 'startedAt' - 'final' - 'finalAt' - 'lock')
           || jsonb_build_object('period', '1', 'goals', '[]'::jsonb, 'penalties', '[]'::jsonb),
    updated_at = now()
  where id = g.id;
  delete from public.signatures where game_id = g.id;
end $$;

-- The old whole-list save is replaced by sk_event / sk_period.
drop function if exists public.sk_update(text, jsonb);

-- Admin: same rules as scorekeepers. Only the scoring device can save; an admin takes over like anyone else.
drop function if exists public.admin_event(text, text, jsonb, boolean);
drop function if exists public.admin_period(text, text);

create or replace function public.admin_claim(p_id text, p_device text, p_force boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into g from public.games where id = p_id;
  if g.id is null then raise exception 'Game not found.'; end if;
  if g.status = 'live' and (p_force or public._lock_ok(g, p_device)) then perform public._set_lock(g.id, p_device); return jsonb_build_object('holder', true); end if;
  return jsonb_build_object('holder', g.status = 'live' and public._lock_ok(g, p_device), 'lock', g.data->'lock');
end $$;

create or replace function public.admin_event(p_id text, p_kind text, p_event jsonb, p_delete boolean, p_device text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into g from public.games where id = p_id for update;
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  if not public._lock_ok(g, p_device) then raise exception 'This game is being scored on another device.'; end if;
  perform public._apply_event(p_id, p_kind, p_event, p_delete);
  perform public._set_lock(p_id, p_device);
end $$;

create or replace function public.admin_period(p_id text, p_period text, p_device text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_period not in ('1', '2', '3') then raise exception 'Unknown period.'; end if;
  select * into g from public.games where id = p_id for update;
  if g.status <> 'live' then raise exception 'This game is not in progress.'; end if;
  if not public._lock_ok(g, p_device) then raise exception 'This game is being scored on another device.'; end if;
  update public.games set data = jsonb_set(data, '{period}', to_jsonb(p_period)), updated_at = now() where id = p_id;
  perform public._set_lock(p_id, p_device);
end $$;

revoke all on function public._lock_ok(public.games, text) from public, anon, authenticated;
revoke all on function public._set_lock(text, text) from public, anon, authenticated;
revoke all on function public._apply_event(text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.sk_claim(text, text, boolean) to anon, authenticated;
grant execute on function public.sk_event(text, text, jsonb, boolean, text) to anon, authenticated;
grant execute on function public.sk_period(text, text, text) to anon, authenticated;
grant execute on function public.sk_start(text, jsonb, text) to anon, authenticated;
grant execute on function public.sk_finalize(text, text) to anon, authenticated;
grant execute on function public.sk_reset(text, text) to anon, authenticated;
revoke all on function public.admin_claim(text, text, boolean) from public, anon;
revoke all on function public.admin_event(text, text, jsonb, boolean, text) from public, anon;
revoke all on function public.admin_period(text, text, text) from public, anon;
grant execute on function public.admin_claim(text, text, boolean) to authenticated;
grant execute on function public.admin_event(text, text, jsonb, boolean, text) to authenticated;
grant execute on function public.admin_period(text, text, text) to authenticated;

-- ---------- Handing scoring to another device (30-second request) ----------

create or replace function public._claim(p_id text, p_device text, p_force boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.games; nowms numeric := floor(extract(epoch from now()) * 1000); req jsonb; age numeric;
begin
  select * into g from public.games where id = p_id for update;
  if g.id is null then raise exception 'Game not found.'; end if;
  if g.status <> 'live' then return jsonb_build_object('holder', false, 'now', nowms); end if;
  if public._lock_ok(g, p_device) then
    update public.games set data = (data - 'lockReq') || jsonb_build_object('lock', jsonb_build_object('device', p_device, 'at', nowms)) where id = p_id;
    return jsonb_build_object('holder', true, 'now', nowms);
  end if;
  req := g.data->'lockReq';
  if not p_force then return jsonb_build_object('holder', false, 'req', req, 'now', nowms); end if;
  if req is not null and req->>'device' = p_device then
    age := nowms - (req->>'at')::numeric;
    if age >= 30000 and age <= 180000 then -- 30 seconds passed with no answer: hand over
      update public.games set data = (data - 'lockReq' - 'lockDenied') || jsonb_build_object('lock', jsonb_build_object('device', p_device, 'at', nowms)) where id = p_id;
      return jsonb_build_object('holder', true, 'now', nowms);
    end if;
    if age < 30000 then return jsonb_build_object('holder', false, 'req', req, 'now', nowms); end if;
  end if;
  req := jsonb_build_object('device', p_device, 'at', nowms);
  update public.games set data = (data - 'lockDenied') || jsonb_build_object('lockReq', req) where id = p_id;
  return jsonb_build_object('holder', false, 'req', req, 'now', nowms);
end $$;

-- The scoring device answers: hand over now, or keep scoring.
create or replace function public._respond(p_id text, p_device text, p_handover boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; nowms numeric := floor(extract(epoch from now()) * 1000); req jsonb;
begin
  select * into g from public.games where id = p_id for update;
  if g.id is null or g.status <> 'live' then return; end if;
  if coalesce(g.data->'lock'->>'device', '') <> p_device then raise exception 'This device is not scoring this game.'; end if;
  req := g.data->'lockReq'; if req is null then return; end if;
  if p_handover then
    update public.games set data = (data - 'lockReq' - 'lockDenied') || jsonb_build_object('lock', jsonb_build_object('device', req->>'device', 'at', nowms)) where id = p_id;
  else
    update public.games set data = (data - 'lockReq') || jsonb_build_object('lockDenied', jsonb_build_object('device', req->>'device', 'at', nowms)) where id = p_id;
  end if;
end $$;

create or replace function public.sk_claim(p_code text, p_device text, p_force boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  return public._claim(g.id, p_device, p_force);
end $$;

create or replace function public.sk_respond(p_code text, p_device text, p_handover boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  g := public._game_by_code(p_code);
  perform public._respond(g.id, p_device, p_handover);
end $$;

create or replace function public.admin_claim(p_id text, p_device text, p_force boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return public._claim(p_id, p_device, p_force);
end $$;

create or replace function public.admin_respond(p_id text, p_device text, p_handover boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public._respond(p_id, p_device, p_handover);
end $$;

revoke all on function public._claim(text, text, boolean) from public, anon, authenticated;
revoke all on function public._respond(text, text, boolean) from public, anon, authenticated;
grant execute on function public.sk_claim(text, text, boolean) to anon, authenticated;
grant execute on function public.sk_respond(text, text, boolean) to anon, authenticated;
revoke all on function public.admin_claim(text, text, boolean) from public, anon;
revoke all on function public.admin_respond(text, text, boolean) from public, anon;
grant execute on function public.admin_claim(text, text, boolean) to authenticated;
grant execute on function public.admin_respond(text, text, boolean) to authenticated;

-- ---------- League-approved subs: read another team's roster with a game code ----------
create or replace function public.sk_roster(p_code text, p_team text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.games; t jsonb;
begin
  g := public._game_by_code(p_code);
  if g.status = 'final' then raise exception 'This game is already final.'; end if;
  select data into t from public.teams where id = p_team;
  if t is null then raise exception 'Team not found.'; end if;
  if substring(t->>'division' from '^(\d+)U') is distinct from substring(g.data->>'division' from '^(\d+)U') then
    raise exception 'Subs must come from a team in the same age group.';
  end if;
  return jsonb_build_object('name', t->>'name', 'division', t->>'division',
    'roster', coalesce((select jsonb_agg(jsonb_build_object('id', p->>'id', 'num', coalesce(p->>'num', ''), 'name', p->>'name', 'pos', coalesce(p->>'pos', '')))
                        from jsonb_array_elements(coalesce(t->'roster', '[]'::jsonb)) p), '[]'::jsonb));
end $$;

grant execute on function public.sk_roster(text, text) to anon, authenticated;

-- ---------- Game Day Tri-Fold (team game-plan page) ----------
create or replace function public._team_by_code(p_code text) returns public.teams
language plpgsql stable security definer set search_path = public as $$
declare t public.teams;
begin
  select x.* into t from public.teams x join public.team_codes c on c.team_id = x.id
    where c.code = upper(regexp_replace(coalesce(p_code,''),'[^A-Za-z0-9]','','g'));
  if not found then raise exception 'That team code was not found.' using errcode = 'P0002'; end if;
  return t;
end $$;

-- Load a team's roster, saved game plan, and playmaker counts.
create or replace function public.gp_team(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.teams;
begin
  t := public._team_by_code(p_code);
  return jsonb_build_object(
    'id', t.id, 'name', t.data->>'name', 'division', t.data->>'division',
    'roster', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p->>'id',
        'num', coalesce(nullif(t.data->'nums'->>(p->>'id'),''), p->>'num', ''),
        'name', p->>'name', 'pos', coalesce(p->>'pos','')))
      from jsonb_array_elements(coalesce(t.data->'roster','[]'::jsonb)) p), '[]'::jsonb),
    'plan', coalesce(t.data->'gameplan', '{}'::jsonb),
    'playmakers', case when jsonb_typeof(t.data->'playmakers') = 'array'
                       then t.data->'playmakers' else '[]'::jsonb end,
    'goalies', case when jsonb_typeof(t.data->'goalies_log') = 'array'
                    then t.data->'goalies_log' else '[]'::jsonb end);
end $$;

-- Save the team's game plan (line-up, officials, notes, opponent, date).
create or replace function public.gp_save(p_code text, p_plan jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare t public.teams;
begin
  t := public._team_by_code(p_code);
  if length(p_plan::text) > 20000 then raise exception 'Game plan is too large.'; end if;
  update public.teams set data = data || jsonb_build_object('gameplan', p_plan) where id = t.id;
end $$;

-- Playmaker stickers are a running LOG that accumulates across games: each entry
-- is { id, p: player-id, d: 'YYYY-MM-DD' }. Per-player season total = entry count.
create or replace function public.gp_playmaker_add(p_code text, p_entries jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.teams; cur jsonb; add jsonb;
begin
  t := public._team_by_code(p_code);
  cur := case when jsonb_typeof(t.data->'playmakers') = 'array'
              then t.data->'playmakers' else '[]'::jsonb end;
  add := coalesce((select jsonb_agg(jsonb_build_object(
      'id', gen_random_uuid()::text,
      'p',  e->>'p',
      'd',  left(coalesce(e->>'d',''), 10)))
    from jsonb_array_elements(p_entries) e
    where exists (select 1 from jsonb_array_elements(coalesce(t.data->'roster','[]'::jsonb)) r
                  where r->>'id' = e->>'p')), '[]'::jsonb);
  cur := cur || add;
  if jsonb_array_length(cur) > 2000 then raise exception 'Too many playmaker entries.'; end if;
  update public.teams set data = data || jsonb_build_object('playmakers', cur) where id = t.id;
  return cur;
end $$;

create or replace function public.gp_playmaker_remove(p_code text, p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.teams; cur jsonb;
begin
  t := public._team_by_code(p_code);
  cur := case when jsonb_typeof(t.data->'playmakers') = 'array'
              then t.data->'playmakers' else '[]'::jsonb end;
  cur := coalesce((select jsonb_agg(e) from jsonb_array_elements(cur) e
                   where e->>'id' <> p_id), '[]'::jsonb);
  update public.teams set data = data || jsonb_build_object('playmakers', cur) where id = t.id;
  return cur;
end $$;

drop function if exists public.gp_playmaker(text, text, int);

-- Goalie reps log (6U/8U goalie rotation), same shape as playmakers.
create or replace function public.gp_goalie_add(p_code text, p_entries jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.teams; cur jsonb; add jsonb;
begin
  t := public._team_by_code(p_code);
  cur := case when jsonb_typeof(t.data->'goalies_log') = 'array'
              then t.data->'goalies_log' else '[]'::jsonb end;
  add := coalesce((select jsonb_agg(jsonb_build_object(
      'id', gen_random_uuid()::text, 'p', e->>'p', 'd', left(coalesce(e->>'d',''), 10)))
    from jsonb_array_elements(p_entries) e
    where exists (select 1 from jsonb_array_elements(coalesce(t.data->'roster','[]'::jsonb)) r
                  where r->>'id' = e->>'p')), '[]'::jsonb);
  cur := cur || add;
  if jsonb_array_length(cur) > 2000 then raise exception 'Too many goalie entries.'; end if;
  update public.teams set data = data || jsonb_build_object('goalies_log', cur) where id = t.id;
  return cur;
end $$;

create or replace function public.gp_goalie_remove(p_code text, p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.teams; cur jsonb;
begin
  t := public._team_by_code(p_code);
  cur := case when jsonb_typeof(t.data->'goalies_log') = 'array'
              then t.data->'goalies_log' else '[]'::jsonb end;
  cur := coalesce((select jsonb_agg(e) from jsonb_array_elements(cur) e
                   where e->>'id' <> p_id), '[]'::jsonb);
  update public.teams set data = data || jsonb_build_object('goalies_log', cur) where id = t.id;
  return cur;
end $$;

revoke all on function public._team_by_code(text) from public, anon, authenticated;
grant execute on function public.gp_team(text) to anon, authenticated;
grant execute on function public.gp_save(text, jsonb) to anon, authenticated;
grant execute on function public.gp_playmaker_add(text, jsonb) to anon, authenticated;
grant execute on function public.gp_playmaker_remove(text, text) to anon, authenticated;
grant execute on function public.gp_goalie_add(text, jsonb) to anon, authenticated;
grant execute on function public.gp_goalie_remove(text, text) to anon, authenticated;

-- ---------- Starting settings (edit later on the Setup page) ----------
insert into public.config (id, data) values (1, '{
  "season": "2026–27",
  "divisions": ["10U Fantilli","10U Werenski","10U Sillinger","10U Coyle","12U Fantilli","12U Provorov","12U Werenski","12U Sillinger","14U Fantilli","14U Werenski"],
  "rinks": ["Dublin 1","Dublin 2","North 1","North 2","North 3","Easton 1","Easton 2","Ice Works","Fairgrounds"]
}'::jsonb) on conflict (id) do nothing;

-- ---------- Private Game Day codes ----------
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
