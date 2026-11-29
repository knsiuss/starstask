-- ---------------------------------------------------------------------------
-- Representative self-grant is a bootstrap, not a promotion.
--
-- `become_class_representative` accepted any member of any active class and
-- wrote a `class_admins` row with `assigned_by = the caller`. `class_admins` is
-- what `is_class_admin()` / `can_manage_class()` read, so one request let an
-- ordinary student manage the class: read every classmate's leave-request
-- evidence, read and write grades, edit member course access, and delete the
-- class.
--
-- Two rules now apply, both checked in the database:
--   1. tenant match -- the caller must hold an active membership in the class's
--      own university, so nobody claims a class outside their tenant;
--   2. bootstrap only -- the grant is available while the class has no admin at
--      all (the legacy/self-organized case the feature exists for). Once a
--      class has an admin, further representatives are appointed by an admin
--      through the class admin flow, which is authorized, not self-declared.
--
-- Auto-ketua on join (`maybe_grant_ketua_on_join`) and the ketua election are
-- untouched: both already resolve the first representative without a
-- self-declared grant.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.become_class_representative (p_class_id uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
DECLARE
  v_user uuid := (SELECT auth.uid ());
  v_class_status text;
  v_university_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.class_ketua_assignments
    WHERE class_id = p_class_id
      AND user_id = v_user
      AND revoked_at IS NOT NULL
      AND removed_reason = 'recall_passed'
  ) THEN
    RETURN 'recalled';
  END IF;

  SELECT status, university_id
  INTO v_class_status, v_university_id
  FROM public.classes
  WHERE id = p_class_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'class_not_found';
  END IF;

  IF v_class_status IS DISTINCT FROM 'active' THEN
    RETURN 'class_inactive';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.class_members
    WHERE class_id = p_class_id
      AND user_id = v_user
      AND course_scope = 'all'
  ) THEN
    RETURN 'not_member';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.class_admins
    WHERE class_id = p_class_id
      AND user_id = v_user
  ) THEN
    RETURN 'already_representative';
  END IF;

  IF v_university_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.university_memberships um
       WHERE um.user_id = v_user
         AND um.status = 'active'
         AND um.university_id = v_university_id
     ) THEN
    RETURN 'tenant_mismatch';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.class_admins
    WHERE class_id = p_class_id
  ) THEN
    RETURN 'bootstrap_closed';
  END IF;

  INSERT INTO public.class_admins (class_id, user_id, assigned_by)
  VALUES (p_class_id, v_user, v_user);

  PERFORM public.record_audit (
    'class_representative_direct_grant',
    'class_admin',
    NULL,
    p_class_id,
    jsonb_build_object('granted_via', 'direct_bootstrap')
  );

  RETURN 'granted';
END;
$$;


REVOKE ALL ON FUNCTION public.become_class_representative (uuid)
FROM
  PUBLIC,
  anon;


GRANT
EXECUTE ON FUNCTION public.become_class_representative (uuid) TO authenticated;


COMMENT ON FUNCTION public.become_class_representative (uuid) IS 'Bootstrap grant of a class admin row for a class that has none yet, limited to the caller''s own university. Returns tenant_mismatch or bootstrap_closed instead of granting once an admin exists; later representatives are appointed by an admin.';
