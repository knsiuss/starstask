-- One authority question, two storage models, made consistent.
--
-- `class_admins` is the legacy model read by is_class_admin() and therefore by
-- can_manage_class() and 10 RLS policies. `class_admin_assignments` is the model
-- the class admin screen writes, with explicit permission codes and revoked_at.
-- They disagreed in both directions:
--
--   * A grant through the screen wrote only the assignment, so the new admin was
--     refused by every legacy-gated surface ("class admin required").
--   * A revocation only set revoked_at, so a user who also held a legacy row
--     kept authority after the lecturer took it away.
--
-- The predicate below accepts either model as a grant, but a revocation wins
-- unless the user also holds an active assignment (so revoking and re-granting
-- still works).
CREATE OR REPLACE FUNCTION public.is_class_admin (p_class_id uuid) returns boolean language sql stable security definer
SET
  search_path = '' AS $$
select
  exists (
    select
      1
    from
      public.class_admin_assignments a
    where
      a.class_id = p_class_id
      and a.user_id = (select auth.uid())
      and a.revoked_at is null
  )
  or (
    exists (
      select
        1
      from
        public.class_admins ca
      where
        ca.class_id = p_class_id
        and ca.user_id = (select auth.uid())
    )
    and not exists (
      select
        1
      from
        public.class_admin_assignments r
      where
        r.class_id = p_class_id
        and r.user_id = (select auth.uid())
        and r.revoked_at is not null
    )
  );
$$;


-- Revocation has to remove the legacy row as well, otherwise the class_admins
-- table keeps granting authority to anything that reads it directly. Service
-- role only: the caller's authority is already checked by the application before
-- it records the revocation.
CREATE OR REPLACE FUNCTION public.remove_legacy_class_admin (p_class_id uuid, p_user_id uuid) returns boolean language plpgsql security definer
SET
  search_path = '' AS $$
begin
  if exists (
    select
      1
    from
      public.class_admins ca
    where
      ca.class_id = p_class_id
      and ca.user_id = p_user_id
  )
  and (
    select
      count(*)
    from
      public.class_admins ca
    where
      ca.class_id = p_class_id
  ) <= 1 then
    raise exception 'class must keep at least one admin'
    using
      errcode = '22023';
  end if;

  delete from public.class_admins
  where
    class_id = p_class_id
    and user_id = p_user_id;

  return true;
end;
$$;


REVOKE ALL ON FUNCTION public.remove_legacy_class_admin (uuid, uuid)
FROM
  public;


GRANT
EXECUTE ON FUNCTION public.remove_legacy_class_admin (uuid, uuid) TO service_role;
