-- Live scoring safety: one active scorekeeper device per game, and goals/penalties saved one at a time
-- so two devices can never overwrite each other. Run once in Supabase: SQL Editor > New query > paste > Run.
-- (Also included in schema.sql for new setups.)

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
