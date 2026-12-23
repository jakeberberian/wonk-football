-- Two new weekly markets: low_games (the fewest points in any one game, both teams added) and blowouts
-- (how many games are decided by 30 or more). Both are over/under on a half-point number.
-- Patches the live functions in place: adds the two names beside 'highest_game', 'high_scores' wherever the
-- weekly markets are listed, and adds their settlement to book_result. Each function is checked against the
-- version it was tested against first, and the whole migration refuses to run twice or against anything else.

do $mig$
declare
  norm constant text := $n$md5(trim(regexp_replace(regexp_replace(%L,'--[^\n]*','','g'),'\s+',' ','g')))$n$;
  pat constant text := '''highest_game'', ''high_scores''';
  rep constant text := '''highest_game'', ''high_scores'', ''low_games'', ''blowouts''';
  anchor constant text := E's.pts >= 150)\n        else (select count(*) from games x, book_boards bd';
  settle constant text := E's.pts >= 150)\n        when ''low_games'' then (select min(x.score_a + x.score_b) from games x where x.id = any (ids))\n        when ''blowouts'' then (select count(*) from games x where x.id = any (ids) and abs(x.score_a - x.score_b) >= 30)\n        else (select count(*) from games x, book_boards bd';
  want jsonb := '{
    "book_api":           {"hash": "1a686bde9b7174b55e133bd026480fa5", "n": 3},
    "book_cashout_offer": {"hash": "09946ab9dcbd09a437e78dacbc0790f5", "n": 1},
    "book_live_lines":    {"hash": "b8d6e5909e060788893fa43a589dbe75", "n": 1},
    "book_post":          {"hash": "d4d66192ce809cb41524caa0bfd79828", "n": 1},
    "book_priced_lines":  {"hash": "c6a2d4ddcdaaf46355b197844e203a87", "n": 1},
    "book_result":        {"hash": "d194e0ab27107f90ad5909c54250d0ef", "n": 2},
    "book_risk_lines":    {"hash": "0530641e977e5279af7637cfc0553588", "n": 3}
  }';
  nm text;
  spec jsonb;
  def text;
  src text;
  got text;
  hits int;
  patched text;
begin
  -- Check everything before changing anything.
  for nm, spec in select * from jsonb_each(want) loop
    select prosrc into src from pg_proc where proname = nm and pronamespace = 'public'::regnamespace;
    if src is null then raise exception '% is missing', nm; end if;
    if position('''low_games''' in src) > 0 then raise exception '% already knows low_games; nothing to do', nm; end if;
    execute format('select ' || norm, src) into got;
    if got is distinct from spec ->> 'hash' then
      raise exception '% is not the tested version (%), refusing to patch', nm, got;
    end if;
    hits := (length(src) - length(replace(src, pat, ''))) / length(pat);
    if hits <> (spec ->> 'n')::int then
      raise exception '% has % places to patch, expected %', nm, hits, spec ->> 'n';
    end if;
    if nm = 'book_result' and (length(src) - length(replace(src, anchor, ''))) <> length(anchor) then
      raise exception 'book_result does not have the settlement anchor exactly once';
    end if;
  end loop;

  for nm, spec in select * from jsonb_each(want) loop
    select pg_get_functiondef(p.oid) into def from pg_proc p where p.proname = nm and p.pronamespace = 'public'::regnamespace;
    patched := replace(def, pat, rep);
    if nm = 'book_result' then patched := replace(patched, anchor, settle); end if;
    if patched = def then raise exception 'patching % changed nothing', nm; end if;
    execute patched;
    select prosrc into src from pg_proc where proname = nm and pronamespace = 'public'::regnamespace;
    hits := (length(src) - length(replace(src, rep, ''))) / length(rep);
    if hits <> (spec ->> 'n')::int or (nm = 'book_result' and position('''blowouts'' then' in src) = 0) then
      raise exception '% did not patch cleanly (% places)', nm, hits;
    end if;
    -- Undoing the edit must give back exactly the tested body.
    src := replace(replace(src, settle, anchor), rep, pat);
    execute format('select ' || norm, src) into got;
    if got is distinct from spec ->> 'hash' then
      raise exception '% changed more than intended (%)', nm, got;
    end if;
  end loop;
end
$mig$;
