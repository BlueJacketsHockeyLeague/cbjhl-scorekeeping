-- Blue Jackets Hockey League — Game Day Tri-Fold (team game-plan page).
-- Team-code access (the team's code like E10A, same as its name). No login.
-- Stores a saved line-up per team and a running playmaker-sticker count per player,
-- in the team's own row. Returns only roster names/numbers/positions — nothing else.
-- Safe to run more than once.

create or replace function public._team_by_code(p_code text) returns public.teams
language plpgsql stable security definer set search_path = public as $$
declare t public.teams;
begin
  select * into t from public.teams
    where upper(regexp_replace(coalesce(data->>'name',''),'[^A-Za-z0-9]','','g'))
        = upper(regexp_replace(coalesce(p_code,''),'[^A-Za-z0-9]','','g'));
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
    'playmakers', coalesce(t.data->'playmakers', '{}'::jsonb));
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

-- Adjust a player's playmaker-sticker count (delta +1 / -1), floored at 0.
create or replace function public.gp_playmaker(p_code text, p_player text, p_delta int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.teams; cur int; nextv int; pm jsonb;
begin
  t := public._team_by_code(p_code);
  if not exists (select 1 from jsonb_array_elements(coalesce(t.data->'roster','[]'::jsonb)) p where p->>'id' = p_player)
    then raise exception 'That player is not on this team.'; end if;
  cur := coalesce((t.data->'playmakers'->>p_player)::int, 0);
  nextv := greatest(0, cur + p_delta);
  pm := coalesce(t.data->'playmakers','{}'::jsonb) || jsonb_build_object(p_player, nextv);
  update public.teams set data = data || jsonb_build_object('playmakers', pm) where id = t.id;
  return pm;
end $$;

revoke all on function public._team_by_code(text) from public, anon, authenticated;
grant execute on function public.gp_team(text) to anon, authenticated;
grant execute on function public.gp_save(text, jsonb) to anon, authenticated;
grant execute on function public.gp_playmaker(text, text, int) to anon, authenticated;
