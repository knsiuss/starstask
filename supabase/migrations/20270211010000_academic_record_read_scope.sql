-- Grades and normalized attendance were readable by every student in a tenant.
--
-- `attendance_meetings_member_read`, `attendance_records_member_read`,
-- `attendance_corrections_member_read`, `grade_batches_member_read`,
-- `grade_entries_member_read`, and `grade_history_member_read` all used
-- `is_university_member (university_id) OR is_platform_admin ()`. A plain
-- student therefore read every classmate's attendance record and every
-- classmate's score in the tenant, because `authenticated` holds `SELECT` on
-- every column of those tables.
--
-- These rows are academic records, not directory data: read them as the tenant's
-- staff. The owner of a record reaches it through the attendance and grading
-- pages, which resolve the class permission first and read with the service
-- role, so no working feature loses access. The predicate is narrower than the
-- one it replaces and stays inside the tenant.
DROP POLICY IF EXISTS attendance_meetings_member_read ON public.attendance_meetings;


CREATE POLICY attendance_meetings_staff_read ON public.attendance_meetings FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );


DROP POLICY IF EXISTS attendance_records_member_read ON public.attendance_records;


CREATE POLICY attendance_records_staff_read ON public.attendance_records FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );


DROP POLICY IF EXISTS attendance_corrections_member_read ON public.attendance_corrections;


CREATE POLICY attendance_corrections_staff_read ON public.attendance_corrections FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );


DROP POLICY IF EXISTS grade_batches_member_read ON public.grade_batches;


CREATE POLICY grade_batches_staff_read ON public.grade_batches FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );


DROP POLICY IF EXISTS grade_entries_member_read ON public.grade_entries;


CREATE POLICY grade_entries_staff_read ON public.grade_entries FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );


DROP POLICY IF EXISTS grade_history_member_read ON public.grade_history;


CREATE POLICY grade_history_staff_read ON public.grade_history FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
  );
