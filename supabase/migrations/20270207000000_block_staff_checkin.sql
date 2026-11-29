-- ---------------------------------------------------------------------------
-- Lecturers are staff, not students.
--
-- Two rules, both derived from the same "elevated persona" test used by
-- `maybe_grant_ketua_on_join`:
--   1. Staff never appear in the attendance roster/recap (sheet + exports).
--   2. Staff cannot check in as a student, on any path (direct, offline
--      sync, legacy session flow).
--
-- A lecturer visiting a class at another university stays a student there,
-- because the membership is only counted at the class's own university.
--
-- Supersedes 20261120120000_exclude_lecturers_from_attendance_roster.sql,
-- which carried the same two definitions with an inline predicate.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_class_staff (p_class_id uuid, p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.class_members m
    JOIN public.classes c ON c.id = m.class_id
    WHERE m.class_id = p_class_id
      AND m.user_id = p_user_id
      AND (
        m.joined_via = 'lecturer_assignment'
        OR (
          c.university_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.university_memberships um
            WHERE um.user_id = m.user_id
              AND um.status = 'active'
              AND um.role IN ('lecturer', 'university_admin')
              AND um.university_id = c.university_id
          )
        )
      )
  );
$$;


-- ---------------------------------------------------------------------------
-- Roster and recap: one definition of "staff", shared with the check-in guard.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.class_attendance_roster (p_class_id uuid) RETURNS TABLE (
  user_id uuid,
  full_name text,
  nim text,
  display_name text,
  joined_at timestamptz
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
BEGIN
  IF NOT public.can_manage_class (p_class_id) THEN
    RAISE EXCEPTION 'Not allowed to view the class roster' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    m.user_id,
    COALESCE(NULLIF(BTRIM(p.full_name), ''), p.display_name, 'Member') AS full_name,
    p.nim,
    p.display_name,
    m.joined_at
  FROM public.class_members m
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.class_id = p_class_id
    AND NOT public.is_class_staff (m.class_id, m.user_id)
  ORDER BY
    LOWER(COALESCE(NULLIF(BTRIM(p.full_name), ''), p.display_name, 'Member')) ASC,
    p.nim ASC NULLS LAST,
    m.user_id ASC;
END;
$$;


CREATE OR REPLACE FUNCTION public.class_attendance_recap (p_class_id uuid, p_subject_id uuid) RETURNS TABLE (
  session_id uuid,
  meeting_number integer,
  meeting_date date,
  starts_at timestamptz,
  ends_at timestamptz,
  title text,
  location text,
  attendance_opens_at timestamptz,
  attendance_closes_at timestamptz,
  attendance_opened_at timestamptz,
  attendance_closed_at timestamptz,
  attendance_finalized_at timestamptz,
  user_id uuid,
  full_name text,
  nim text,
  joined_at timestamptz,
  eligible boolean,
  status text
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
BEGIN
  IF NOT public.can_manage_class (p_class_id) THEN
    RAISE EXCEPTION 'Not allowed to view the attendance recap' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.class_subjects s
    WHERE s.id = p_subject_id
      AND s.class_id = p_class_id
  ) THEN
    RAISE EXCEPTION 'The subject does not belong to this class' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.meeting_number,
    s.meeting_date,
    s.starts_at,
    s.ends_at,
    s.title,
    s.location,
    s.attendance_opens_at,
    s.attendance_closes_at,
    s.attendance_opened_at,
    s.attendance_closed_at,
    s.attendance_finalized_at,
    m.user_id,
    COALESCE(NULLIF(BTRIM(p.full_name), ''), p.display_name, 'Member') AS full_name,
    p.nim,
    m.joined_at,
    m.joined_at <= s.starts_at AS eligible,
    -- Not-recorded policy, in one place for every consumer of the sheet.
    -- Finalization backfills an absent row (method = 'system') for everyone
    -- without a check-in, but for one hour that row is provisional: the
    -- lecturer can still record a late arrival. Until the window closes the
    -- cell reads not_recorded; afterwards it reads absent. A record the
    -- lecturer made on purpose is authoritative immediately.
    CASE
      WHEN m.joined_at > s.starts_at THEN 'not_applicable'
      WHEN c.id IS NOT NULL
        AND NOT (
          c.status = 'absent'
          AND c.method = 'system'
          AND s.attendance_finalized_at > now() - INTERVAL '1 hour'
        ) THEN c.status
      WHEN s.attendance_finalized_at IS NOT NULL
        AND s.attendance_finalized_at <= now() - INTERVAL '1 hour' THEN 'absent'
      ELSE 'not_recorded'
    END AS status
  FROM public.discussion_sessions s
  JOIN public.class_subject_members em
    ON em.class_id = s.class_id
    AND em.subject_id = s.subject_id
  JOIN public.class_members m
    ON m.class_id = em.class_id
    AND m.user_id = em.user_id
  LEFT JOIN public.profiles p ON p.id = m.user_id
  LEFT JOIN public.discussion_session_checkins c
    ON c.session_id = s.id
    AND c.user_id = m.user_id
  WHERE s.class_id = p_class_id
    AND s.subject_id = p_subject_id
    AND s.meeting_number IS NOT NULL
    AND s.status <> 'cancelled'
    AND NOT public.is_class_staff (m.class_id, m.user_id)
  ORDER BY
    s.meeting_number ASC,
    LOWER(COALESCE(NULLIF(BTRIM(p.full_name), ''), p.display_name, 'Member')) ASC,
    p.nim ASC NULLS LAST;
END;
$$;


-- ---------------------------------------------------------------------------
-- Check-in guard. One BEFORE INSERT trigger covers every path (direct
-- check-in, offline sync replay, legacy session flow), because each of those
-- RPCs ultimately inserts into discussion_session_checkins.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_staff_checkin () RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
DECLARE
  v_class_id uuid;
BEGIN
  -- `method = 'system'` is the finalization backfill, not a check-in claim:
  -- `close_attendance_meeting` writes those rows for every enrolled member
  -- (staff included, because they are class members) and is already gated by
  -- `can_organize_class_sessions`. Blocking it here would abort finalization
  -- for every class that has a lecturer member.
  IF coalesce(NEW.method, '') = 'system' THEN
    RETURN NEW;
  END IF;

  SELECT s.class_id INTO v_class_id
  FROM public.discussion_sessions s
  WHERE s.id = NEW.session_id;

  IF v_class_id IS NOT NULL
     AND public.is_class_staff (v_class_id, NEW.user_id) THEN
    RAISE EXCEPTION 'Lecturers and university admins record attendance; they cannot check in as students'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;


DROP TRIGGER IF EXISTS discussion_checkins_reject_staff ON public.discussion_session_checkins;


CREATE TRIGGER discussion_checkins_reject_staff
BEFORE INSERT ON public.discussion_session_checkins FOR EACH ROW
EXECUTE FUNCTION public.reject_staff_checkin ();


-- No client grants: only the SECURITY DEFINER functions and the check-in
-- trigger call this, and they run as the function owner. Exposing it would let
-- any signed-in user probe another account's staff status per class.
REVOKE ALL ON FUNCTION public.is_class_staff (uuid, uuid)
FROM
  PUBLIC,
  anon,
  authenticated;


COMMENT ON FUNCTION public.is_class_staff (uuid, uuid) IS 'True when the user administers the class as a lecturer or university admin of its university, or joined through the lecturer path. Such users are staff: excluded from the student attendance roster and blocked from student check-in.';


COMMENT ON FUNCTION public.reject_staff_checkin () IS 'BEFORE INSERT guard on discussion_session_checkins. Blocks staff rows so no check-in path (direct, offline sync, legacy session) can record a lecturer as a student.';
