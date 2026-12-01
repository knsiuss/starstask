-- Scores stay staff-only, but the read-only grades page keeps working.
--
-- 20270213000000 let the class manager read every academic record so the
-- representative's page was not empty. That also let a student read every
-- classmate's score, because `manage_grades` is granted to the ketua. A stored
-- score is the most sensitive row in the academic domain, so it is not exposed
-- to a student, representative or not:
--
--   * `grade_batches` keeps the class-manager read: it carries status and
--     timestamps, no score.
--   * `grade_entries` and `grade_history` go back to tenant staff only.
--   * `grade_batch_entry_counts` gives the page the two aggregate numbers it
--     renders (how many entries, how many published) without returning a score,
--     so a class manager still sees correct counts instead of a silent zero.
--
-- Attendance keeps the class-manager read from 20270213000000: the paper
-- attendance sheet is the ketua's own workflow.
DROP POLICY IF EXISTS grade_entries_academic_read ON public.grade_entries;


DROP POLICY IF EXISTS grade_history_academic_read ON public.grade_history;


CREATE POLICY grade_entries_staff_read ON public.grade_entries FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );


CREATE POLICY grade_history_staff_read ON public.grade_history FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );


CREATE OR REPLACE FUNCTION public.grade_batch_entry_counts (p_batch_ids UUID[]) returns TABLE (batch_id uuid, total integer, published integer) language sql stable security definer
SET
  search_path = '' AS $$
select
  e.batch_id,
  count(*)::integer as total,
  (count(*) filter (where e.published))::integer as published
from
  public.grade_entries e
where
  e.batch_id = any (p_batch_ids)
  and (
    public.is_platform_admin ()
    or public.is_university_admin (e.university_id)
    or public.is_lecturer (e.university_id)
    or public.can_manage_grade_batch (e.batch_id)
  )
group by
  e.batch_id;
$$;


REVOKE ALL ON FUNCTION public.grade_batch_entry_counts (UUID[])
FROM
  public;


GRANT
EXECUTE ON FUNCTION public.grade_batch_entry_counts (UUID[]) TO authenticated;
