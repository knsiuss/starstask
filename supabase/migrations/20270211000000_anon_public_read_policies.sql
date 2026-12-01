-- Anonymous visitors lost the public class and session directories.
--
-- A row-level security expression is evaluated with the privileges of the
-- caller, so a policy that lists `anon` cannot call a helper the caller may not
-- execute. The hardening passes revoked `EXECUTE` on `can_manage_class`,
-- `is_class_member`, and `can_view_session` from `anon` while `classes_read` and
-- `discussion_sessions_read` still applied to `anon`, which made every
-- anonymous read fail with "permission denied for function can_manage_class"
-- instead of returning the public rows.
--
-- Anonymous readers now get their own policy that names the public predicate
-- directly and calls no helper. Authenticated callers keep the full predicate,
-- so nothing is granted beyond what was already readable before the revoke, and
-- `anon` still gets no new function grant.
DROP POLICY IF EXISTS classes_read ON public.classes;


CREATE POLICY classes_read ON public.classes FOR
SELECT
  TO authenticated USING (
    status = 'active'
    OR (
      status = 'draft'
      AND public.can_manage_class (id)
    )
    OR (
      status = 'archived'
      AND (
        public.is_class_member (id)
        OR public.can_manage_class (id)
      )
    )
  );


CREATE POLICY classes_public_read ON public.classes FOR
SELECT
  TO anon USING (status = 'active');


DROP POLICY IF EXISTS discussion_sessions_read ON public.discussion_sessions;


CREATE POLICY discussion_sessions_read ON public.discussion_sessions FOR
SELECT
  TO authenticated USING (public.can_view_session (id));


CREATE POLICY discussion_sessions_public_read ON public.discussion_sessions FOR
SELECT
  TO anon USING (visibility = 'public');
