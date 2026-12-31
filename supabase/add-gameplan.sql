-- Needs add-team-codes.sql as well: the Game Day page opens with a private code per team.
-- Blue Jackets Hockey League — Game Day Tri-Fold (team game-plan page).
-- Team-code access (the team's code like E10A, same as its name). No login.
-- Stores a saved line-up per team and a running playmaker-sticker count per player,
-- in the team's own row. Returns only roster names/numbers/positions — nothing else.
-- Safe to run more than once.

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

-- Playmaker stickers are kept as a running LOG that accumulates across games:
-- each entry is { id, p: player-id, d: 'YYYY-MM-DD' }. The per-player season total
-- is just how many entries name that player. The log is separate from the game
-- plan (which is overwritten each game), so saving a new plan never clears it.

-- Append one or more playmaker entries. Each input entry is { p, d }; the server
-- assigns the id and ignores any player not on this team. Returns the full log.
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

-- Remove one playmaker entry by its id. Returns the full log.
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

-- Retire the old counter-style function if it exists from an earlier version.
drop function if exists public.gp_playmaker(text, text, int);

revoke all on function public._team_by_code(text) from public, anon, authenticated;
grant execute on function public.gp_team(text) to anon, authenticated;
grant execute on function public.gp_save(text, jsonb) to anon, authenticated;
grant execute on function public.gp_playmaker_add(text, jsonb) to anon, authenticated;
grant execute on function public.gp_playmaker_remove(text, text) to anon, authenticated;
grant execute on function public.gp_goalie_add(text, jsonb) to anon, authenticated;
grant execute on function public.gp_goalie_remove(text, text) to anon, authenticated;
