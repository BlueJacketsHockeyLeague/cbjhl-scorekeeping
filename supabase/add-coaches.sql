-- Blue Jackets Hockey League scorekeeping: record which coaches were at each game.
-- Keeps the coaches ticked on the Start game screen, and clears them if the game is reset. Safe to run more than once.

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
