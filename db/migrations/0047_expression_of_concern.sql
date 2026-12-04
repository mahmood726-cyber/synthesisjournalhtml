-- A third kind of notice: an expression of concern.
--
-- Where doubt about an article cannot yet be settled, the journal may say so in a
-- notice linked to it, as a correction or a retraction is. It does not retract
-- the article, so the article is not marked retracted and a later correction or
-- retraction can still follow. PubMed Central asks for such notices within four
-- weeks of publication, tagged as an article of their own.
alter table public.article_notices drop constraint article_notices_kind_check;
alter table public.article_notices
  add constraint article_notices_kind_check
  check (kind in ('correction', 'retraction', 'expression_of_concern'));
