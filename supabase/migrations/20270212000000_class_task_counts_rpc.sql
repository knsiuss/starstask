-- Grouped per-class task counts: 2 x N head counts -> 1 RPC roundtrip
-- (PERFORMANCE-AUDIT.md B2, dashboard fallback path).
--
-- A class shows its own published assignments plus the public catalog tasks of
-- the courses its subjects point at (assignments with no class and no subject,
-- matched by course_id). The app used to issue two head counts per class; this
-- returns the same numbers for every requested class in one statement.
--
-- Authorization is re-checked inside the function: a class is only counted
-- when the caller is a member, a class admin, or a platform admin. A caller
-- cannot probe classes it does not belong to by passing arbitrary ids, and
-- such ids are simply absent from the result (the app treats a missing row as
-- zero, exactly like the per-class queries did for an empty class).
CREATE OR REPLACE FUNCTION public.get_class_task_counts (p_class_ids UUID[]) RETURNS TABLE (class_id uuid, scoped_tasks bigint, public_tasks bigint) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = '' AS $$
  WITH requested AS (
    SELECT DISTINCT u.id
    FROM unnest(COALESCE(p_class_ids, ARRAY[]::uuid[])) AS u(id)
    WHERE public.is_class_member(u.id)
      OR public.is_class_admin(u.id)
      OR public.is_platform_admin()
  ),
  scoped AS (
    SELECT a.class_id, COUNT(*)::bigint AS cnt
    FROM public.assignments a
    JOIN requested r ON r.id = a.class_id
    WHERE a.status = 'published'
    GROUP BY a.class_id
  ),
  -- DISTINCT keeps the legacy semantics: a class counts a catalog course once
  -- even when two subjects point at the same course.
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
  public,
  anon;


GRANT
EXECUTE ON FUNCTION public.get_class_task_counts (UUID[]) TO authenticated;


COMMENT ON FUNCTION public.get_class_task_counts (UUID[]) IS 'Grouped published-task counts per class in 1 roundtrip; only classes the caller belongs to are returned.';
