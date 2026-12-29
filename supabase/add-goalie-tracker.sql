-- Blue Jackets Hockey League — add Goalie Reps tracker (6U/8U). Safe to re-run.
-- Updates gp_team to also return the goalie log, and adds gp_goalie_add / gp_goalie_remove.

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

-- Goalie reps are a running LOG like playmakers: each entry { id, p, d }.
-- Per-player season total = how many entries name that player (6U/8U goalie rotation).
create or replace function public.gp_goalie_add(p_code text, p_entries jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.teams; cur jsonb; add jsonb;
begin
  t := public._team_by_code(p_code);
  cur := case when jsonb_typeof(t.data->'goalies_log') = 'array'
              then t.data->'goalies_log' else '[]'::jsonb end;
  add := coalesce((select jsonb_agg(jsonb_build_object(
      'id', gen_random_uuid()::text,
      'p',  e->>'p',
      'd',  left(coalesce(e->>'d',''), 10)))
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

grant execute on function public.gp_team(text) to anon, authenticated;
grant execute on function public.gp_goalie_add(text, jsonb) to anon, authenticated;
grant execute on function public.gp_goalie_remove(text, text) to anon, authenticated;
