-- The grouped count called three SECURITY DEFINER helpers once per requested
-- class. Those helpers cannot be inlined (the definer boundary forbids it), so a
-- lecturer with ten classes paid ten function calls before any counting began.
--
-- `caller_class_ids` answers the same question once, set-based, and is the single
-- place that translates "may this caller see this class" into row access. It
-- mirrors `is_class_member(x) OR is_class_admin(x)` exactly, including the
-- revocation rule in `is_class_admin`: a revoked assignment wins over a legacy
-- row unless the user also holds an active one.
--
-- Equivalence is checked rather than assumed: every class in the database is
-- compared against both forms for several callers (see the migration-adjacent
-- test tests/unit/... and the differential query in the commit message).
CREATE OR REPLACE FUNCTION public.caller_class_ids () returns TABLE (class_id uuid) language sql stable security definer
SET
  search_path = '' AS $$
select
  m.class_id
from
  public.class_members m
where
  m.user_id = (select auth.uid())
union
select
  cm.class_id
from
  public.class_memberships cm
  join public.student_identities i on i.id = cm.student_identity_id
  join public.university_memberships um on um.id = i.university_membership_id
where
  um.user_id = (select auth.uid())
  and cm.left_at is null
union
select
  a.class_id
from
  public.class_admin_assignments a
where
  a.user_id = (select auth.uid())
  and a.revoked_at is null
union
select
  ca.class_id
from
  public.class_admins ca
where
  ca.user_id = (select auth.uid())
  and not exists (
    select
      1
    from
      public.class_admin_assignments r
    where
      r.class_id = ca.class_id
      and r.user_id = ca.user_id
      and r.revoked_at is not null
  );
$$;


REVOKE ALL ON FUNCTION public.caller_class_ids ()
FROM
  public;


GRANT
EXECUTE ON FUNCTION public.caller_class_ids () TO authenticated;


CREATE OR REPLACE FUNCTION public.get_class_task_counts (p_class_ids UUID[]) returns TABLE (class_id uuid, scoped_tasks bigint, public_tasks bigint) language sql stable security definer
SET
  search_path = '' AS $$
  WITH requested AS (
    SELECT DISTINCT u.id
    FROM unnest(COALESCE(p_class_ids, ARRAY[]::uuid[])) AS u(id)
    WHERE public.is_platform_admin()
      OR u.id IN (SELECT class_id FROM public.caller_class_ids())
  ),
  scoped AS (
    SELECT a.class_id, COUNT(*)::bigint AS cnt
    FROM public.assignments a
    JOIN requested r ON r.id = a.class_id
    WHERE a.status = 'published'
    GROUP BY a.class_id
  ),
  class_courses AS (
    SELECT DISTINCT cs.class_id, cs.course_id
    FROM public.class_subjects cs
    JOIN requested r ON r.id = cs.class_id
    WHERE cs.course_id IS NOT NULL
  ),
  catalog AS (
    SELECT cc.class_id, COUNT(*)::bigint AS cnt
    FROM class_courses cc
    JOIN public.assignments a ON a.course_id = cc.course_id
    WHERE a.class_id IS NULL
      AND a.subject_id IS NULL
      AND a.status = 'published'
    GROUP BY cc.class_id
  )
  SELECT
    r.id,
    COALESCE(s.cnt, 0),
    COALESCE(c.cnt, 0)
  FROM requested r
  LEFT JOIN scoped s ON s.class_id = r.id
  LEFT JOIN catalog c ON c.class_id = r.id;
$$;


REVOKE ALL ON FUNCTION public.get_class_task_counts (UUID[])
FROM
  public;


GRANT
EXECUTE ON FUNCTION public.get_class_task_counts (UUID[]) TO authenticated;
