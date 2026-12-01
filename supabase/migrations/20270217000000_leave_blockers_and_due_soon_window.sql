-- Two blockers in the lecturer-outcome flow, one cross-class leak, and a
-- deadline window that disagreed with the badge.
--
-- 1. `leave_requests_forwarded_at_consistency` was a two-way check:
--    `(status = 'forwarded') = (forwarded_at IS NOT NULL)`. Forwarding sets
--    `forwarded_at`, so the lecturer's approve/reject afterwards violated the
--    constraint (23514) and the whole outcome feature was dead. One-way is the
--    real rule: a forwarded request has a timestamp.
-- 2. `leave_request_history_action_allowed` did not list 'awaiting', so
--    "mark awaiting" rolled back on the history insert while the UI and route
--    both offered it.
-- 3. `complete_leave_forwarding` matched the idempotency key globally, so an
--    admin of another class presenting a foreign key received that class's
--    reference and request count. Scoped to the caller's class, and a key from
--    another class is now refused.
-- 4. `get_dashboard_overview` counted due-soon with a 7-day end while
--    `packages/shared` builds an 8-day window, so a deadline exactly on day +7
--    was in neither bucket.
ALTER TABLE public.leave_requests
DROP CONSTRAINT leave_requests_forwarded_at_consistency;


ALTER TABLE public.leave_requests
ADD CONSTRAINT leave_requests_forwarded_at_consistency CHECK (
  status <> 'forwarded'
  OR forwarded_at IS NOT NULL
);


ALTER TABLE public.leave_request_history
DROP CONSTRAINT leave_request_history_action_allowed;


ALTER TABLE public.leave_request_history
ADD CONSTRAINT leave_request_history_action_allowed CHECK (
  action = ANY (
    ARRAY[
      'created',
      'updated',
      'submitted',
      'revision_requested',
      'resubmitted',
      'approved',
      'rejected',
      'forwarded',
      'cancelled',
      'evidence_added',
      'evidence_removed',
      'ocr_recorded',
      'awaiting'
    ]
  )
);


CREATE OR REPLACE FUNCTION public.complete_leave_forwarding (
  p_class_id uuid,
  p_request_ids UUID[],
  p_recipient_name text,
  p_recipient_email text,
  p_report_reference text,
  p_report_format text,
  p_idempotency_key text
) returns TABLE (id uuid, reference text, request_count integer) language plpgsql security definer
SET
  search_path = public,
  pg_temp AS $$
declare
  v_user_id uuid := auth.uid ();
  v_existing public.leave_request_forwardings;
  v_forwarding_id uuid;
  v_reference text;
  v_count integer;
  v_selected integer;
  v_eligible integer;
  v_request record;
  v_slug text;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if not public.can_manage_class (p_class_id) then
    raise exception 'not allowed to forward for this class' using errcode = '42501';
  end if;

  -- Idempotent replay: return the original record untouched, but scoped to
  -- this class. A key that belongs to another class must not hand back that
  -- class's reference and count.
  select
    * into v_existing
  from
    public.leave_request_forwardings f
  where
    f.idempotency_key = p_idempotency_key
    and f.class_id = p_class_id;

  if v_existing.id is not null then
    return query
    select
      v_existing.id,
      v_existing.reference,
      v_existing.request_count;

    return;
  end if;

  if exists (
    select
      1
    from
      public.leave_request_forwardings f
    where
      f.idempotency_key = p_idempotency_key
  ) then
    raise exception 'idempotency key belongs to another class'
    using
      errcode = 'SS015';
  end if;

  if p_request_ids is null or array_length(p_request_ids, 1) is null then
    raise exception 'select at least one request' using errcode = '22023';
  end if;

  if array_length(p_request_ids, 1) > 200 then
    raise exception 'at most 200 requests per forwarding' using errcode = '22023';
  end if;

  select
    count(distinct x) into v_count
  from
    unnest(p_request_ids) as x;

  if v_count <> array_length(p_request_ids, 1) then
    raise exception 'the selection contains duplicates' using errcode = 'SS015';
  end if;

  if p_recipient_name is null or char_length(btrim(p_recipient_name)) < 1 then
    raise exception 'a recipient is required' using errcode = '22023';
  end if;

  -- Lock the selection so two admins cannot forward the same request at once.
  -- The count is taken outside the locking subquery: Postgres rejects
  -- `FOR UPDATE` combined with an aggregate.
  select
    count(*) into v_selected
  from
    (
      select
        r.id
      from
        public.leave_requests r
      where
        r.id = any (p_request_ids)
      for
        update
    ) locked;

  if v_selected <> v_count then
    raise exception 'some selected requests no longer exist' using errcode = 'SS015';
  end if;

  select
    count(*) into v_eligible
  from
    public.leave_requests r
  where
    r.id = any (p_request_ids)
    and r.class_id = p_class_id
    and r.status = 'submitted';

  if v_eligible <> v_count then
    raise exception 'every selected request must belong to this class and be awaiting forwarding' using errcode = 'SS013';
  end if;

  insert into public.leave_request_forwardings (
    class_id,
    forwarded_by,
    recipient_name,
    recipient_email,
    report_reference,
    report_format,
    request_count,
    idempotency_key
  )
values (
    p_class_id,
    v_user_id,
    btrim(p_recipient_name),
    nullif(btrim(coalesce(p_recipient_email, '')), ''),
    btrim(p_report_reference),
    p_report_format,
    v_count,
    p_idempotency_key
  )
returning
  leave_request_forwardings.id,
  leave_request_forwardings.reference into v_forwarding_id,
  v_reference;

  -- Snapshot the student name and leave dates so a later edit cannot rewrite
  -- what a past package said.
  insert into public.leave_request_forwarding_items (
    forwarding_id,
    request_id,
    student_display_name,
    leave_start_date,
    leave_end_date
  )
select
  v_forwarding_id,
  r.id,
  coalesce(p.display_name, 'Student'),
  r.leave_start_date,
  r.leave_end_date
from
  public.leave_requests r
  left join public.profiles p on p.id = r.student_id
where
  r.id = any (p_request_ids);

  update public.leave_requests r
  set
    status = 'forwarded',
    forwarded_at = now()
  where
    r.id = any (p_request_ids);

  insert into public.leave_request_history (request_id, actor_id, action, metadata)
select
  r.id,
  v_user_id,
  'forwarded',
  jsonb_build_object('forwarding_reference', v_reference)
from
  public.leave_requests r
where
  r.id = any (p_request_ids);

  perform public.record_audit(
    'leave_request_forwarded',
    'leave_request_forwarding',
    v_forwarding_id,
    p_class_id,
    jsonb_build_object('request_count', v_count, 'report_format', p_report_format)
  );

  select
    c.slug into v_slug
  from
    public.classes c
  where
    c.id = p_class_id;

  -- One notification per student, keyed to this forwarding so a retry with the
  -- same idempotency key cannot notify twice.
  for v_request in
  select
    r.id,
    r.student_id
  from
    public.leave_requests r
  where
    r.id = any (p_request_ids)
  loop
    perform public.enqueue_notification_event(
      v_request.student_id,
      'leave_request_forwarded',
      'leave_request_forwarded:' || v_request.id || ':' || v_request.student_id || ':' || v_forwarding_id::text,
      jsonb_build_object(
        'title',
        'Leave request forwarded',
        'body',
        'Your leave request was included in a package sent to the lecturer.',
        'url',
        '/leave-requests/' || v_request.id::text
      )
    );
  end loop;

  return query
select
  v_forwarding_id,
  v_reference,
  v_count;
end;
$$;


CREATE OR REPLACE FUNCTION public.get_dashboard_overview (p_user_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = '' AS $$
DECLARE
  v_tz text;
  v_now timestamptz := now();
  v_due_start timestamptz;
  v_due_end timestamptz;
  v_new_since timestamptz;
  v_result jsonb;
BEGIN
  IF p_user_id IS DISTINCT FROM (SELECT auth.uid ())
     AND NOT public.is_platform_admin () THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT timezone INTO v_tz
  FROM public.notification_preferences
  WHERE user_id = p_user_id;

  IF v_tz IS NULL
     OR v_tz NOT IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'UTC') THEN
    v_tz := NULL;
  END IF;

  v_due_start := ((v_now AT TIME ZONE 'Asia/Jakarta')::date)::timestamp AT TIME ZONE 'Asia/Jakarta';
  -- The badge in packages/shared counts a full 7 calendar days plus the
  -- current day, so the database must widen to match or a deadline on day
  -- +7 lands in neither the due-soon count nor the overdue count.
  v_due_end := v_due_start + interval '8 days';
  v_new_since := v_now - interval '7 days';

  SELECT
    jsonb_build_object(
      'classes',
      coalesce(classes_json, '[]'::jsonb),
      'stats',
      jsonb_build_object(
        'totalTasks', coalesce(stats_json ->> 'totalTasks', '0')::int,
        'dueSoon', coalesce(stats_json ->> 'dueSoon', '0')::int,
        'pastDeadline', coalesce(stats_json ->> 'pastDeadline', '0')::int,
        'classCount', coalesce(jsonb_array_length(classes_json), 0),
        'newThisWeek', coalesce(stats_json ->> 'newThisWeek', '0')::int
      ),
      'recentTasks',
      coalesce(recent_json, '[]'::jsonb),
      'timeZone',
      v_tz,
      'nowIso',
      v_now
    )
  INTO v_result
  FROM (
    SELECT
      (
        SELECT jsonb_agg(row_to_json(t) ORDER BY t.name)
        FROM (
          SELECT
            cl.id,
            cl.slug,
            cl.name,
            cl.course_name,
            cl.semester,
            cl.academic_year,
            (
              SELECT count(*)
              FROM public.assignments a
              WHERE a.class_id = cl.id
                AND a.status = 'published'
                AND (
                  a.subject_id IS NULL
                  OR m.course_scope = 'all'
                  OR EXISTS (
                    SELECT 1
                    FROM public.class_member_courses cmc
                    WHERE cmc.class_id = cl.id
                      AND cmc.user_id = p_user_id
                      AND cmc.subject_id = a.subject_id
                  )
                )
            ) + (
              SELECT count(*)
              FROM public.assignments a
              JOIN public.class_subjects cs
                ON cs.class_id = cl.id
               AND cs.course_id = a.course_id
              WHERE a.class_id IS NULL
                AND a.subject_id IS NULL
                AND a.status = 'published'
                AND (
                  m.course_scope = 'all'
                  OR EXISTS (
                    SELECT 1
                    FROM public.class_member_courses cmc
                    WHERE cmc.class_id = cl.id
                      AND cmc.user_id = p_user_id
                      AND cmc.subject_id = cs.id
                  )
                )
            ) AS task_count,
            EXISTS (
              SELECT 1
              FROM public.class_admins ca
              WHERE ca.class_id = cl.id
                AND ca.user_id = p_user_id
            ) AS is_admin,
            (
              SELECT count(*)
              FROM public.class_subjects cs
              WHERE cs.class_id = cl.id
                AND (
                  m.course_scope = 'all'
                  OR EXISTS (
                    SELECT 1
                    FROM public.class_member_courses cmc
                    WHERE cmc.class_id = cl.id
                      AND cmc.user_id = p_user_id
                      AND cmc.subject_id = cs.id
                  )
                )
            ) AS subject_count,
            NULL::text AS admin_name
          FROM public.classes cl
          JOIN public.class_members m
            ON m.class_id = cl.id
           AND m.user_id = p_user_id
          WHERE cl.status = 'active'
        ) t
      ) AS classes_json,
      (
        SELECT jsonb_build_object(
          'totalTasks',
          (
            SELECT count(DISTINCT a.id)
            FROM public.assignments a
            WHERE a.status = 'published'
              AND (
                EXISTS (
                  SELECT 1
                  FROM public.class_members m
                  JOIN public.classes cl ON cl.id = m.class_id
                  WHERE m.user_id = p_user_id
                    AND cl.status = 'active'
                    AND a.class_id = cl.id
                    AND (
                      a.subject_id IS NULL
                      OR m.course_scope = 'all'
                      OR EXISTS (
                        SELECT 1
                        FROM public.class_member_courses cmc
                        WHERE cmc.class_id = cl.id
                          AND cmc.user_id = p_user_id
                          AND cmc.subject_id = a.subject_id
                      )
                    )
                )
                OR (
                  a.class_id IS NULL
                  AND a.subject_id IS NULL
                  AND EXISTS (
                    SELECT 1
                    FROM public.class_members m
                    JOIN public.classes cl ON cl.id = m.class_id
                    JOIN public.class_subjects cs ON cs.class_id = cl.id
                    WHERE m.user_id = p_user_id
                      AND cl.status = 'active'
                      AND cs.course_id = a.course_id
                      AND (
                        m.course_scope = 'all'
                        OR EXISTS (
                          SELECT 1
                          FROM public.class_member_courses cmc
                          WHERE cmc.class_id = cl.id
                            AND cmc.user_id = p_user_id
                            AND cmc.subject_id = cs.id
                        )
                      )
                  )
                )
              )
          ),
          'dueSoon',
          (
            SELECT count(*)
            FROM public.assignments a
            JOIN public.class_members m
              ON m.class_id = a.class_id
             AND m.user_id = p_user_id
            WHERE a.status = 'published'
              AND a.deadline >= v_due_start
              AND a.deadline < v_due_end
              AND (
                a.subject_id IS NULL
                OR m.course_scope = 'all'
                OR EXISTS (
                  SELECT 1
                  FROM public.class_member_courses cmc
                  WHERE cmc.class_id = a.class_id
                    AND cmc.user_id = p_user_id
                    AND cmc.subject_id = a.subject_id
                )
              )
          ),
          'pastDeadline',
          (
            SELECT count(*)
            FROM public.assignments a
            JOIN public.class_members m
              ON m.class_id = a.class_id
             AND m.user_id = p_user_id
            WHERE a.status = 'published'
              AND a.deadline < v_due_start
              AND (
                a.subject_id IS NULL
                OR m.course_scope = 'all'
                OR EXISTS (
                  SELECT 1
                  FROM public.class_member_courses cmc
                  WHERE cmc.class_id = a.class_id
                    AND cmc.user_id = p_user_id
                    AND cmc.subject_id = a.subject_id
                )
              )
              AND NOT EXISTS (
                SELECT 1
                FROM public.assignment_completions ac
                WHERE ac.assignment_id = a.id
                  AND ac.user_id = p_user_id
              )
          ),
          'newThisWeek',
          (
            SELECT count(*)
            FROM public.assignments a
            JOIN public.class_members m
              ON m.class_id = a.class_id
             AND m.user_id = p_user_id
            WHERE a.status = 'published'
              AND a.published_at >= v_new_since
              AND (
                a.subject_id IS NULL
                OR m.course_scope = 'all'
                OR EXISTS (
                  SELECT 1
                  FROM public.class_member_courses cmc
                  WHERE cmc.class_id = a.class_id
                    AND cmc.user_id = p_user_id
                    AND cmc.subject_id = a.subject_id
                )
              )
          )
        )
      ) AS stats_json,
      (
        SELECT jsonb_agg(row_to_json(r) ORDER BY r.published_at DESC)
        FROM (
          SELECT
            a.id,
            a.title,
            a.deadline,
            cl.name AS class_name,
            a.published_at
          FROM public.assignments a
          JOIN public.classes cl ON cl.id = a.class_id
          JOIN public.class_members m
            ON m.class_id = cl.id
           AND m.user_id = p_user_id
          WHERE a.status = 'published'
            AND (
              a.subject_id IS NULL
              OR m.course_scope = 'all'
              OR EXISTS (
                SELECT 1
                FROM public.class_member_courses cmc
                WHERE cmc.class_id = cl.id
                  AND cmc.user_id = p_user_id
                  AND cmc.subject_id = a.subject_id
              )
            )
          ORDER BY a.published_at DESC NULLS LAST
          LIMIT 5
        ) r
      ) AS recent_json
  ) s;

  RETURN v_result;
END;
$$;
