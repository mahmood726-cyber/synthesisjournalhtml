-- Equations in the full text. An equation is a small tree of known parts
-- ({"math": {"t": "mfrac", "c": [...]}}, optionally "display": true), drawn by the
-- program from the tree alone. The full text's check now refuses a tree that is
-- not an object, is large, holds a part it does not know, or has a word that is
-- not a short string. The program checks again, with the number of parts each
-- holds, wherever it draws one.
do $change$
declare
  def text := pg_get_functiondef('app.full_text_problem(jsonb)'::regprocedure);
  marker text := E'  return null;\nend';
  added text := $block$
  if exists (select 1 from jsonb_path_query(p, 'strict $.** ? (exists(@.math)).math', silent => true) m
      where jsonb_typeof(m) <> 'object' or octet_length(m::text) > 40000
        or jsonb_path_exists(m, 'strict $.** ? (@.type() == "object" && (!exists(@.t) || @.t.type() != "string"
             || (@.t != "mi" && @.t != "mn" && @.t != "mo" && @.t != "mtext" && @.t != "mrow" && @.t != "msqrt"
                 && @.t != "mfrac" && @.t != "msup" && @.t != "msub" && @.t != "msubsup" && @.t != "mroot"
                 && @.t != "mover" && @.t != "munder" && @.t != "munderover")))', silent => true)
        or jsonb_path_exists(m, 'strict $.** ? (@.type() == "object" && exists(@.s) && (@.s.type() != "string"
             || !(@.s like_regex "^[\\s\\S]{1,80}$")))', silent => true)
        or jsonb_path_exists(m, 'strict $.** ? (@.type() == "object" && exists(@.c) && @.c.type() != "array")', silent => true)
        or jsonb_path_exists(m, 'strict $.** ? (@.type() == "object" && (@.t == "mi" || @.t == "mn" || @.t == "mo" || @.t == "mtext")
             && !exists(@.s))', silent => true)) then
    return 'the full text holds an equation that is not understood';
  end if;
  if exists (select 1 from jsonb_path_query(p, 'strict $.** ? (exists(@.display)).display', silent => true) d
      where jsonb_typeof(d) <> 'boolean') then
    return 'the full text holds an equation that is not understood';
  end if;
$block$;
begin
  if position(marker in def) = 0
     or length(def) - length(replace(def, marker, '')) <> length(marker) then
    raise exception 'the full text check is not in the form this change expects';
  end if;
  execute replace(def, marker, added || marker);
end $change$;
