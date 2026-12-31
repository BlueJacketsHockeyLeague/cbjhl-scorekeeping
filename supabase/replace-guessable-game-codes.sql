-- Gives a random code to every game whose code could be worked out from the schedule (like NAEA-1215-10) or is a TEST code.
-- Scores, lineups and signatures are not changed. A game being scored right now is skipped. Safe to re-run.
do $$
declare g record; b bytea; c text; i int; abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  for g in select id from public.games where status <> 'live' and (code ~ '^[A-Z]{4}[0-9]{4}(10|12|14)' or code like 'TEST%') loop
    loop
      b := uuid_send(gen_random_uuid()); c := '';
      foreach i in array array[0,1,2,3,4,5,9,10] loop c := c || substr(abc, 1 + get_byte(b, i) % 31, 1); end loop;
      exit when not exists (select 1 from public.games where code = c);
    end loop;
    update public.games set code = c, updated_at = now() where id = g.id;
  end loop;
end $$;

-- Check: this should say 0.
select count(*) as guessable_codes_left from public.games where code ~ '^[A-Z]{4}[0-9]{4}(10|12|14)' or code like 'TEST%';
