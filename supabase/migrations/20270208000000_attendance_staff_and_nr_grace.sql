-- ---------------------------------------------------------------------------
-- Align the meeting-level attendance surfaces with the sheet.
--
-- `class_attendance_roster` and `class_attendance_recap` already exclude staff
-- and apply the one-hour not-recorded grace (20270207000000). The two
-- functions below produced the numbers the meeting header shows, and they
-- still counted every class member and treated a finalization backfill as a
-- real absence. A class with a lecturer member therefore reported one more
-- expected student than the sheet had rows, and the header counted an absence
-- the matrix showed as NR.
--
-- Both functions are redefined here with the same two rules:
--   1. staff (lecturer / university admin of the class university, or joined
--      through the lecturer path) are not students and never count;
--   2. an absent row written by the finalization backfill (method = 'system')
--      is provisional for one hour and counts as not recorded until then.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attendance_meeting_roster (p_session_id uuid) RETURNS TABLE (
  user_id uuid,
  full_name text,
  nim text,
  display_name text,
  joined_at timestamptz,
  eligible boolean,
  status text,
  method text,
  checked_in_at timestamptz,
  distance_m double precision,
  accuracy_m double precision,
  note text,
  reviewed_at timestamptz,
  identity_verified boolean
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
DECLARE
  v_class_id uuid;
  v_subject_id uuid;
  v_starts_at timestamptz;
  v_finalized_at timestamptz;
BEGIN
  SELECT s.class_id, s.subject_id, s.starts_at, s.attendance_finalized_at
  INTO v_class_id, v_subject_id, v_starts_at, v_finalized_at
  FROM public.discussion_sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.can_organize_class_sessions (v_class_id) THEN
    RAISE EXCEPTION 'Not allowed to view this attendance roster' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    m.user_id,
    coalesce(nullif(btrim(p.full_name), ''), p.display_name, 'Member') AS full_name,
    p.nim,
    p.display_name,
    m.joined_at,
    m.joined_at <= v_starts_at AS eligible,
    CASE
      WHEN m.joined_at > v_starts_at THEN 'not_applicable'
      WHEN c.id IS NOT NULL
        AND NOT (
          c.status = 'absent'
          AND c.method = 'system'
          AND v_finalized_at > now() - INTERVAL '1 hour'
        ) THEN c.status
      WHEN v_finalized_at IS NOT NULL
        AND v_finalized_at <= now() - INTERVAL '1 hour' THEN 'absent'
      ELSE 'not_recorded'
    END AS status,
    c.method,
    c.checked_in_at,
    c.distance_m,
    c.accuracy_m,
    c.note,
    c.reviewed_at,
    coalesce(c.identity_verified, FALSE) AS identity_verified
  FROM public.class_members m
  LEFT JOIN public.profiles p ON p.id = m.user_id
  LEFT JOIN public.class_subject_members em
    ON em.class_id = m.class_id
   AND em.user_id = m.user_id
   AND em.subject_id = v_subject_id
  LEFT JOIN public.discussion_session_checkins c
    ON c.session_id = p_session_id
   AND c.user_id = m.user_id
  WHERE m.class_id = v_class_id
    AND NOT public.is_class_staff (m.class_id, m.user_id)
    AND (
      v_subject_id IS NULL
      OR (
        em.user_id IS NOT NULL
        AND (
          m.course_scope = 'all'
          OR EXISTS (
            SELECT 1
            FROM public.class_member_courses cmc
            WHERE cmc.class_id = m.class_id
              AND cmc.user_id = m.user_id
              AND cmc.subject_id = v_subject_id
          )
        )
      )
    )
  ORDER BY
    lower(coalesce(nullif(btrim(p.full_name), ''), p.display_name, 'Member')) ASC,
    p.nim ASC NULLS LAST,
    m.user_id ASC;
END;
$$;


REVOKE ALL ON FUNCTION public.attendance_meeting_roster (uuid)
FROM
  PUBLIC,
  anon;


GRANT
EXECUTE ON FUNCTION public.attendance_meeting_roster (uuid) TO authenticated;


CREATE OR REPLACE FUNCTION public.class_attendance_meeting_list (p_class_id uuid) RETURNS TABLE (
  session_id uuid,
  subject_id uuid,
  subject_name text,
  subject_code text,
  meeting_number integer,
  meeting_date date,
  title text,
  location text,
  starts_at timestamptz,
  ends_at timestamptz,
  attendance_opens_at timestamptz,
  attendance_closes_at timestamptz,
  attendance_opened_at timestamptz,
  attendance_closed_at timestamptz,
  attendance_finalized_at timestamptz,
  radius_m integer,
  late_after_minutes integer,
  expected_count integer,
  present_count integer,
  late_count integer,
  excused_count integer,
  sick_count integer,
  absent_count integer,
  not_recorded_count integer,
  failed_count integer
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
BEGIN
  IF NOT public.can_manage_class (p_class_id) THEN
    RAISE EXCEPTION 'Not allowed to view attendance meetings' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.subject_id,
    sub.name,
    sub.code,
    s.meeting_number,
    s.meeting_date,
    s.title,
    s.location,
    s.starts_at,
    s.ends_at,
    s.attendance_opens_at,
    s.attendance_closes_at,
    s.attendance_opened_at,
    s.attendance_closed_at,
    s.attendance_finalized_at,
    s.checkin_radius_m,
    s.late_after_minutes,
    coalesce(t.expected, 0)::integer,
    coalesce(t.present_count, 0)::integer,
    coalesce(t.late_count, 0)::integer,
    coalesce(t.excused_count, 0)::integer,
    coalesce(t.sick_count, 0)::integer,
    coalesce(t.absent_count, 0)::integer,
    greatest(
      coalesce(t.expected, 0)
      - coalesce(t.present_count, 0)
      - coalesce(t.late_count, 0)
      - coalesce(t.excused_count, 0)
      - coalesce(t.sick_count, 0)
      - coalesce(t.absent_count, 0),
      0
    )::integer,
    coalesce(f.failed_count, 0)::integer
  FROM public.discussion_sessions s
  JOIN public.class_subjects sub ON sub.id = s.subject_id
  LEFT JOIN LATERAL (
    SELECT
      count(*) AS expected,
      count(*) FILTER (WHERE c.status = 'present') AS present_count,
      count(*) FILTER (WHERE c.status = 'late') AS late_count,
      count(*) FILTER (WHERE c.status = 'excused') AS excused_count,
      count(*) FILTER (WHERE c.status = 'sick') AS sick_count,
      count(*) FILTER (
        WHERE c.status = 'absent'
          AND NOT (
            c.method = 'system'
            AND s.attendance_finalized_at > now() - INTERVAL '1 hour'
          )
      ) AS absent_count
    FROM public.class_subject_members csm
    JOIN public.class_members cm
      ON cm.class_id = csm.class_id
     AND cm.user_id = csm.user_id
    LEFT JOIN public.discussion_session_checkins c
      ON c.session_id = s.id
     AND c.user_id = cm.user_id
    WHERE csm.class_id = s.class_id
      AND csm.subject_id = s.subject_id
      AND cm.joined_at <= s.starts_at
      AND NOT public.is_class_staff (cm.class_id, cm.user_id)
      AND (
        cm.course_scope = 'all'
        OR EXISTS (
          SELECT 1
          FROM public.class_member_courses cmc
          WHERE cmc.class_id = s.class_id
            AND cmc.user_id = cm.user_id
            AND cmc.subject_id = s.subject_id
        )
      )
  ) t ON TRUE
  LEFT JOIN LATERAL (
    SELECT count(DISTINCT a.user_id) AS failed_count
    FROM public.attendance_verification_attempts a
    WHERE a.session_id = s.id
      AND a.outcome NOT IN ('checked_in', 'already_checked_in')
  ) f ON TRUE
  WHERE s.class_id = p_class_id
    AND s.meeting_number IS NOT NULL
    AND s.status <> 'cancelled'
  ORDER BY s.meeting_number DESC;
END;
$$;


REVOKE ALL ON FUNCTION public.class_attendance_meeting_list (uuid)
FROM
  PUBLIC,
  anon;


GRANT
EXECUTE ON FUNCTION public.class_attendance_meeting_list (uuid) TO authenticated;


COMMENT ON FUNCTION public.attendance_meeting_roster (uuid) IS 'Per-meeting roster for the lecturer sheet. Staff are excluded and a finalization backfill stays not_recorded for one hour, matching class_attendance_recap.';


COMMENT ON FUNCTION public.class_attendance_meeting_list (uuid) IS 'Per-meeting counters for the lecturer console. expected and absent exclude staff; a finalization backfill inside the one-hour grace counts as not recorded, matching class_attendance_recap.';
