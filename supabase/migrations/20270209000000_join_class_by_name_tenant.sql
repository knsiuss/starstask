-- ---------------------------------------------------------------------------
-- Join by name never crosses a tenant boundary.
--
-- `join_class_by_name` matched every active class by slug or name and joined
-- the single hit when `join_policy = 'open'`. The caller's university was
-- never compared to the class's, so a student at university A could join any
-- open class at university B by typing its name -- and the lookup endpoint
-- would even hand out the name.
--
-- The matches query now carries the tenant predicate, so a foreign class is
-- simply not a match: the caller sees `no_match` instead of another tenant's
-- class name, slug, or id. A class with no university (a self-organized class
-- created before classes carried `university_id`) has no tenant to violate and
-- stays joinable by name.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.join_class_by_name (p_class_name text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = public,
  pg_temp AS $$
DECLARE
  v_user uuid := (SELECT auth.uid ());
  v_key text;
  v_matches public.classes[];
  v_class public.classes;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  v_key := public.normalize_class_key (p_class_name);

  IF v_key IS NULL THEN
    RETURN jsonb_build_object('status', 'no_match');
  END IF;

  SELECT array_agg(c ORDER BY c.id) INTO v_matches
  FROM public.classes c
  WHERE c.status = 'active'
    AND (
      public.normalize_class_key (c.slug) = v_key
      OR public.normalize_class_key (c.name) = v_key
    )
    AND (
      c.university_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.university_memberships um
        WHERE um.user_id = v_user
          AND um.status = 'active'
          AND um.university_id = c.university_id
      )
    );

  IF v_matches IS NULL OR array_length(v_matches, 1) = 0 THEN
    RETURN jsonb_build_object('status', 'no_match');
  END IF;

  IF array_length(v_matches, 1) > 1 THEN
    RETURN jsonb_build_object(
      'status',
      'ambiguous',
      'candidates',
      (
        SELECT jsonb_agg(
            jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name) ORDER BY c.name
          )
        FROM unnest(v_matches) AS c
      )
    );
  END IF;

  v_class := v_matches[1];

  -- An existing member always gets the class back, before any policy check, so
  -- a retry or a re-submit is a no-op rather than an error.
  IF EXISTS (
    SELECT 1
    FROM public.class_members m
    WHERE m.class_id = v_class.id
      AND m.user_id = v_user
  ) THEN
    RETURN jsonb_build_object(
      'status',
      'already_member',
      'classId',
      v_class.id,
      'slug',
      v_class.slug,
      'name',
      v_class.name
    );
  END IF;

  IF v_class.join_policy <> 'open' THEN
    RETURN jsonb_build_object(
      'status',
      'blocked_by_policy',
      'classId',
      v_class.id,
      'slug',
      v_class.slug,
      'name',
      v_class.name
    );
  END IF;

  INSERT INTO public.class_members (class_id, user_id, joined_via)
  VALUES (v_class.id, v_user, 'name_match')
  ON CONFLICT (class_id, user_id) DO NOTHING;

  PERFORM public.record_audit (
    'class_member_joined_by_name',
    'class_member',
    v_user,
    v_class.id,
    jsonb_build_object('slug', v_class.slug)
  );

  RETURN jsonb_build_object(
    'status',
    'joined',
    'classId',
    v_class.id,
    'slug',
    v_class.slug,
    'name',
    v_class.name
  );
END;
$$;


COMMENT ON FUNCTION public.join_class_by_name (text) IS 'Joins an open class by normalized name or slug. Matches are limited to the caller''s own university (plus tenant-less self-organized classes); a foreign class is reported as no_match so nothing leaks across tenants.';
