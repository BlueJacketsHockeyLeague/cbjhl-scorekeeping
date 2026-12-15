-- Blue Jackets Hockey League scorekeeping: "Take over scoring" becomes a request.
-- The device scoring gets 30 seconds to hand over (or keep scoring). If nobody answers,
-- scoring passes over after 30 seconds. Safe to run more than once.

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
