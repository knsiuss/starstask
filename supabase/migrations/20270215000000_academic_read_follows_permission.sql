-- Academic reads follow the permission the lecturer grants, default shown.
--
-- 20270214000000 hid every score from a student, including the class
-- representative. That was too strict: a ketua holds `manage_grades` and
-- `manage_attendance` by default (20270117000000) and is expected to be able to
-- enter and check them, with the lecturer able to take the right away.
--
-- So the read predicates now ask `has_class_permission`, which the lecturer
-- already controls from the class admin screen: grant or revoke `manage_grades`
-- on the representative's assignment. Default is shown, because the bootstrap
-- grants both permissions; revoking one hides that data and nothing else.
--
-- Tenant staff keep reading regardless, and the rows stay scoped to the class
-- that owns them.
CREATE OR REPLACE FUNCTION public.can_manage_offering_permission (p_offering_id uuid, p_permission text) returns boolean language sql stable security definer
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
      and public.has_class_permission (o.class_id, p_permission)
  );
$$;


CREATE OR REPLACE FUNCTION public.can_manage_grade_batch_permission (p_batch_id uuid, p_permission text) returns boolean language sql stable security definer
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
      and public.can_manage_offering_permission (b.offering_id, p_permission)
  );
$$;


CREATE OR REPLACE FUNCTION public.can_manage_grade_entry_permission (p_entry_id uuid, p_permission text) returns boolean language sql stable security definer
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
      and public.can_manage_grade_batch_permission (e.batch_id, p_permission)
  );
$$;


CREATE OR REPLACE FUNCTION public.can_manage_attendance_record_permission (p_record_id uuid, p_permission text) returns boolean language sql stable security definer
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
      and public.can_manage_offering_permission (m.offering_id, p_permission)
  );
$$;


REVOKE ALL ON FUNCTION public.can_manage_offering_permission (uuid, text)
FROM
  public;


REVOKE ALL ON FUNCTION public.can_manage_grade_batch_permission (uuid, text)
FROM
  public;


REVOKE ALL ON FUNCTION public.can_manage_grade_entry_permission (uuid, text)
FROM
  public;


REVOKE ALL ON FUNCTION public.can_manage_attendance_record_permission (uuid, text)
FROM
  public;


GRANT
EXECUTE ON FUNCTION public.can_manage_offering_permission (uuid, text) TO authenticated;


GRANT
EXECUTE ON FUNCTION public.can_manage_grade_batch_permission (uuid, text) TO authenticated;


GRANT
EXECUTE ON FUNCTION public.can_manage_grade_entry_permission (uuid, text) TO authenticated;


GRANT
EXECUTE ON FUNCTION public.can_manage_attendance_record_permission (uuid, text) TO authenticated;


DROP POLICY IF EXISTS grade_batches_academic_read ON public.grade_batches;


DROP POLICY IF EXISTS grade_entries_staff_read ON public.grade_entries;


DROP POLICY IF EXISTS grade_history_staff_read ON public.grade_history;


DROP POLICY IF EXISTS attendance_meetings_academic_read ON public.attendance_meetings;


DROP POLICY IF EXISTS attendance_records_academic_read ON public.attendance_records;


DROP POLICY IF EXISTS attendance_corrections_academic_read ON public.attendance_corrections;


CREATE POLICY grade_batches_permission_read ON public.grade_batches FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_offering_permission (offering_id, 'manage_grades')
  );


CREATE POLICY grade_entries_permission_read ON public.grade_entries FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_grade_batch_permission (batch_id, 'manage_grades')
  );


CREATE POLICY grade_history_permission_read ON public.grade_history FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_grade_entry_permission (entry_id, 'manage_grades')
  );


CREATE POLICY attendance_meetings_permission_read ON public.attendance_meetings FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_offering_permission (offering_id, 'manage_attendance')
  );


CREATE POLICY attendance_records_permission_read ON public.attendance_records FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_attendance_record_permission (id, 'manage_attendance')
  );


CREATE POLICY attendance_corrections_permission_read ON public.attendance_corrections FOR
SELECT
  TO authenticated USING (
    public.is_platform_admin ()
    OR public.is_university_admin (university_id)
    OR public.is_lecturer (university_id)
    OR public.can_manage_attendance_record_permission (record_id, 'manage_attendance')
  );


-- The counts must follow the same permission, otherwise a revoked lecturer
-- setting would still leak how many scores exist.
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
    or public.can_manage_grade_batch_permission (e.batch_id, 'manage_grades')
  )
group by
  e.batch_id;
$$;


REVOKE ALL ON FUNCTION public.grade_batch_entry_counts (UUID[])
FROM
  public;


GRANT
EXECUTE ON FUNCTION public.grade_batch_entry_counts (UUID[]) TO authenticated;


-- The is-class-admin helpers from 20270213000000 are superseded by the
-- permission-aware ones above; leaving them would be a second, weaker path.
DROP FUNCTION IF EXISTS public.can_manage_offering (uuid);


DROP FUNCTION IF EXISTS public.can_manage_grade_batch (uuid);


DROP FUNCTION IF EXISTS public.can_manage_grade_entry (uuid);


DROP FUNCTION IF EXISTS public.can_manage_attendance_record (uuid);
