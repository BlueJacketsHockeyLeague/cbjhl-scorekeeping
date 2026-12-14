-- Adds the "Reset game" ability for scorekeepers. Run once in Supabase: SQL Editor > New query > paste > Run.
-- (Already included in schema.sql for new setups.)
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
