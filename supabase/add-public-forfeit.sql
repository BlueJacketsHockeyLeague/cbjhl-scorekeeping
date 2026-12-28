-- Blue Jackets Hockey League scorekeeping: expose which side forfeited (home/away only, no names)
-- on the public board, so the public game page can show the forfeit banner. Safe to run more than once.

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
        'forfeit', case when g.data->'forfeit' is not null then jsonb_build_object('team', g.data->'forfeit'->>'team') else null end,
        'goals', (select coalesce(jsonb_agg(jsonb_build_object('team', x->>'team', 'period', x->>'period', 'clock', x->>'clock', 'secs', x->'secs')), '[]'::jsonb)
                  from jsonb_array_elements(coalesce(g.data->'goals', '[]'::jsonb)) x),
        'pim', jsonb_build_object(
          'home', (select coalesce(sum((x->>'min')::numeric), 0) from jsonb_array_elements(coalesce(g.data->'penalties', '[]'::jsonb)) x where x->>'team' = 'home'),
          'away', (select coalesce(sum((x->>'min')::numeric), 0) from jsonb_array_elements(coalesce(g.data->'penalties', '[]'::jsonb)) x where x->>'team' = 'away'))
      )) from public.games g), '[]'::jsonb)
  );
$$;
