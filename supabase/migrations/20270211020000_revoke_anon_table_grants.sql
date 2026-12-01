-- `anon` still held the default table privileges on tenant tables it has no
-- policy for, plus ALL on one reporting view.
--
-- The 20261119 hardening pass revoked `anon` from the functions it could call,
-- but six tables and one view kept the blanket grant that `supabase init` writes
-- (`GRANT ALL ... TO anon`). Nothing leaks today - each of those tables has
-- row-level security on and no policy that names `anon`, so a read returns zero
-- rows and a write raises - but a role that cannot use a table should not hold
-- `INSERT`, `UPDATE`, `DELETE`, or `TRUNCATE` on it. One mistaken policy change
-- would then expose the table outright.
--
-- These tables are read and written by authenticated clients only, so removing
-- the anonymous grant changes no working query: the same request now fails
-- closed with 42501 instead of returning an empty page.
REVOKE ALL ON public.assignment_reports
FROM
  anon;


REVOKE ALL ON public.assignment_revisions
FROM
  anon;


REVOKE ALL ON public.class_member_courses
FROM
  anon;


REVOKE ALL ON public.course_comments
FROM
  anon;


REVOKE ALL ON public.leave_lecturer_outcomes
FROM
  anon;


REVOKE ALL ON public.native_push_tokens
FROM
  anon;


-- The view is `security_invoker`, so its rows are already filtered by the base
-- tables; the grant is only surface area.
REVOKE ALL ON public.offering_bap_progress
FROM
  anon;
