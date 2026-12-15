-- Blue Jackets Hockey League scorekeeping: league-approved subs are picked from another team's roster.
-- A scorekeeper with a valid game code (before the game is final) can read the jersey numbers and names
-- of one team at a time, only for teams in the game's age group. Nothing else from the roster is returned. Safe to run more than once.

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
