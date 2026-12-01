-- Restores the class manager's read access to academic records after
-- 20270211010000 narrowed those policies to tenant staff.
--
-- A ketua holds `manage_grades` and opens the read-only grades page, which
-- reads through RLS with the user client; staff-only returned an empty page for
-- them. These rows stay academic records, not directory data: a plain
-- classmate still reads nothing, and nothing widens past the class that owns
-- the row.
--
-- The helpers are SECURITY DEFINER so a policy never depends on another
-- table's policies, which keeps the answer the same regardless of the caller's
-- own grants.
CREATE OR REPLACE FUNCTION public.can_manage_offering (p_offering_id uuid) returns boolean language sql stable security definer
SET
  search_path = '' AS $$
select
  exists (
    select
      1
    from
      public.course_offerings o
    where
      o.id = p_offering_id
      and public.can_manage_class (o.class_id)
  );
$$;


CREATE OR REPLACE FUNCTION public.can_manage_grade_batch (p_batch_id uuid) returns boolean language sql stable security definer
SET
  search_path = '' AS $$
select
  exists (
    select
      1
    from
      public.grade_batches b
    where
      b.id = p_batch_id
      and public.can_manage_offering (b.offering_id)
  );
$$;


CREATE OR REPLACE FUNCTION public.can_manage_grade_entry (p_entry_id uuid) returns boolean language sql stable security definer
SET
  search_path = '' AS $$
select
  exists (
    select
      1
    from
      public.grade_entries e
    where
      e.id = p_entry_id
      and public.can_manage_grade_batch (e.batch_id)
  );
$$;


CREATE OR REPLACE FUNCTION public.can_manage_attendance_record (p_record_id uuid) returns boolean language sql stable security definer
SET
  search_path = '' AS $$
select
  exists (
    select
      1
    from
      public.attendance_records r
      join public.attendance_meetings m on m.id = r.meeting_id
    where
      r.id = p_record_id
      and public.can_manage_offering (m.offering_id)
  );
$$;


REVOKE ALL ON FUNCTION public.can_manage_offering (uuid)
FROM
  public;


REVOKE ALL ON FUNCTION public.can_manage_grade_batch (uuid)
FROM
  public;


REVOKE ALL ON FUNCTION public.can_manage_grade_entry (uuid)
FROM
  public;


REVOKE ALL ON FUNCTION public.can_manage_attendance_record (uuid)
FROM
  public;


GRANT
EXECUTE ON FUNCTION public.can_manage_offering (uuid) TO authenticated;


GRANT
EXECUTE ON FUNCTION public.can_manage_grade_batch (uuid) TO authenticated;


GRANT
EXECUTE ON FUNCTION public.can_manage_grade_entry (uuid) TO authenticated;


GRANT
EXECUTE ON FUNCTION public.can_manage_attendance_record (uuid) TO authenticated;


DROP POLICY IF EXISTS attendance_meetings_staff_read ON public.attendance_meetings;


DROP POLICY IF EXISTS attendance_records_staff_read ON public.attendance_records;


DROP POLICY IF EXISTS attendance_corrections_staff_read ON public.attendance_corrections;


DROP POLICY IF EXISTS grade_batches_staff_read ON public.grade_batches;


DROP POLICY IF EXISTS grade_entries_staff_read ON public.grade_entries;


DROP POLICY IF EXISTS grade_history_staff_read ON public.grade_history;


CREATE POLICY attendance_meetings_academic_read ON public.attendance_meetings FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_offering (offering_id)
  );


CREATE POLICY attendance_records_academic_read ON public.attendance_records FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_attendance_record (id)
  );


CREATE POLICY attendance_corrections_academic_read ON public.attendance_corrections FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_attendance_record (record_id)
  );


CREATE POLICY grade_batches_academic_read ON public.grade_batches FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_offering (offering_id)
  );


CREATE POLICY grade_entries_academic_read ON public.grade_entries FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_grade_entry (id)
  );


CREATE POLICY grade_history_academic_read ON public.grade_history FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_grade_entry (entry_id)
  );
