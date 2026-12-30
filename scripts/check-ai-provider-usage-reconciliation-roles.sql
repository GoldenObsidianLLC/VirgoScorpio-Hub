-- Read-only preflight for the dedicated two-person provider-usage reconciliation roles.
-- Run after migrations 0034/0035 and after a DBA provisions groups, logins, grants,
-- and memberships. This script never creates or changes database objects or roles.
--
-- Example:
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 \
--     -f scripts/check-ai-provider-usage-reconciliation-roles.sql
--
-- The output lists reconciliation LOGIN principals and their direct role memberships.
-- A DBA must still compare those memberships with deployment-specific API/worker role
-- names; this script cannot infer arbitrary names chosen by a deployment.

BEGIN TRANSACTION READ ONLY;

DO $preflight$
DECLARE
  v_executor_oid oid;
  v_reviewer_oid oid;
  v_submit regprocedure;
  v_approve regprocedure;
  v_apply regprocedure;
  v_core regprocedure;
  v_executor_members text;
  v_reviewer_members text;
  v_membership_report text;
  v_table_oid regclass;
  v_table_name text;
  v_privilege text;
BEGIN
  SELECT oid INTO v_executor_oid
    FROM pg_catalog.pg_roles
    WHERE rolname = 'ai_usage_reconciliation_executor';

  SELECT oid INTO v_reviewer_oid
    FROM pg_catalog.pg_roles
    WHERE rolname = 'ai_usage_reconciliation_reviewer';

  IF v_executor_oid IS NULL OR v_reviewer_oid IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Both reconciliation group roles must exist before the preflight can pass.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE oid IN (v_executor_oid, v_reviewer_oid)
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR
           rolbypassrls OR rolreplication)
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Reconciliation groups must be NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOBYPASSRLS and NREPLICATION.';
  END IF;

  -- Group roles must not inherit privileges from any other role.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members
    WHERE member IN (v_executor_oid, v_reviewer_oid)
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Reconciliation group roles must not themselves be members of other roles.';
  END IF;

  -- Only independent LOGIN principals may be direct group members. Reject nested
  -- group roles, elevated principals, NOINHERIT logins, and ADMIN OPTION membership.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS member_role
      ON member_role.oid = membership.member
    WHERE membership.roleid IN (v_executor_oid, v_reviewer_oid)
      AND (
        NOT member_role.rolcanlogin OR
        NOT member_role.rolinherit OR
        member_role.rolsuper OR
        member_role.rolcreatedb OR
        member_role.rolcreaterole OR
        member_role.rolbypassrls OR
        member_role.rolreplication OR
        membership.admin_option
      )
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Group members must be non-privileged inheriting LOGIN roles without ADMIN OPTION; nested group membership is not allowed.';
  END IF;

  SELECT string_agg(member_role.rolname, ', ' ORDER BY member_role.rolname)
    INTO v_executor_members
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS member_role
      ON member_role.oid = membership.member
    WHERE membership.roleid = v_executor_oid;

  SELECT string_agg(member_role.rolname, ', ' ORDER BY member_role.rolname)
    INTO v_reviewer_members
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS member_role
      ON member_role.oid = membership.member
    WHERE membership.roleid = v_reviewer_oid;

  IF v_executor_members IS NULL OR v_reviewer_members IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'At least one dedicated LOGIN principal must belong to each reconciliation group.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS executor_membership
    JOIN pg_catalog.pg_auth_members AS reviewer_membership
      ON reviewer_membership.member = executor_membership.member
    JOIN pg_catalog.pg_roles AS login_role
      ON login_role.oid = executor_membership.member
    WHERE executor_membership.roleid = v_executor_oid
      AND reviewer_membership.roleid = v_reviewer_oid
      AND login_role.rolcanlogin
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'No LOGIN principal may be a member of both executor and reviewer groups.';
  END IF;

  IF NOT pg_catalog.has_schema_privilege(v_executor_oid, 'public', 'USAGE') OR
     NOT pg_catalog.has_schema_privilege(v_reviewer_oid, 'public', 'USAGE') OR
     pg_catalog.has_schema_privilege(v_executor_oid, 'public', 'CREATE') OR
     pg_catalog.has_schema_privilege(v_reviewer_oid, 'public', 'CREATE') THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Both groups require public-schema USAGE and must not have public-schema CREATE.';
  END IF;

  v_submit := pg_catalog.to_regprocedure(
    'public.submit_ai_provider_budget_usage_evidence(jsonb,text)'
  );
  v_approve := pg_catalog.to_regprocedure(
    'public.approve_ai_provider_budget_usage_evidence(uuid,jsonb,text)'
  );
  v_apply := pg_catalog.to_regprocedure(
    'public.apply_ai_provider_budget_usage_evidence_approval(uuid,uuid,integer)'
  );
  v_core := pg_catalog.to_regprocedure(
    'public.reconcile_ai_provider_budget_usage_evidence(uuid,integer,uuid,text,text,text,text,text,text,text,text,text,text,date,date,text,timestamptz,text,bigint,bigint,bigint)'
  );

  IF v_submit IS NULL OR v_approve IS NULL OR v_apply IS NULL OR v_core IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42883',
      MESSAGE = 'The expected reconciliation wrapper/core functions are missing; apply migrations 0034 and 0035 first.';
  END IF;

  IF NOT pg_catalog.has_function_privilege(v_executor_oid, v_submit, 'EXECUTE') OR
     NOT pg_catalog.has_function_privilege(v_executor_oid, v_apply, 'EXECUTE') OR
     pg_catalog.has_function_privilege(v_executor_oid, v_approve, 'EXECUTE') OR
     pg_catalog.has_function_privilege(v_executor_oid, v_core, 'EXECUTE') OR
     NOT pg_catalog.has_function_privilege(v_reviewer_oid, v_approve, 'EXECUTE') OR
     pg_catalog.has_function_privilege(v_reviewer_oid, v_submit, 'EXECUTE') OR
     pg_catalog.has_function_privilege(v_reviewer_oid, v_apply, 'EXECUTE') OR
     pg_catalog.has_function_privilege(v_reviewer_oid, v_core, 'EXECUTE') THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Function EXECUTE grants do not match the executor-only submit/apply and reviewer-only approve contract.';
  END IF;

  -- These privileged entry points must never be executable by PUBLIC.
  IF EXISTS (
    SELECT 1
    FROM unnest(ARRAY[
      v_submit::oid, v_approve::oid, v_apply::oid, v_core::oid
    ]) AS target(function_oid)
    JOIN pg_catalog.pg_proc AS procedure
      ON procedure.oid = target.function_oid
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(procedure.proacl, pg_catalog.acldefault('f', procedure.proowner))
    ) AS acl
    WHERE acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'PUBLIC must not have EXECUTE on reconciliation wrapper or core functions.';
  END IF;

  -- The CLI acts only through the SECURITY DEFINER wrappers. It must not receive
  -- table-level access to reservation, budget, or evidence ledgers.
  FOR v_table_oid, v_table_name IN
    SELECT pg_catalog.to_regclass('public.' || table_name), table_name
    FROM (VALUES
      ('ai_provider_budget_reservations'),
      ('ai_provider_budget_daily'),
      ('ai_provider_budget_usage_evidence_events'),
      ('ai_provider_budget_usage_evidence_proposals'),
      ('ai_provider_budget_usage_evidence_approvals'),
      ('ai_provider_budget_usage_evidence_application_claims'),
      ('ai_provider_budget_usage_evidence_consumptions')
    ) AS required_tables(table_name)
  LOOP
    IF v_table_oid IS NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = '42P01',
        MESSAGE = 'Required budget/evidence table is missing: ' || v_table_name;
    END IF;

    FOREACH v_privilege IN ARRAY ARRAY[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
    ]
    LOOP
      IF pg_catalog.has_table_privilege(v_executor_oid, v_table_oid, v_privilege) OR
         pg_catalog.has_table_privilege(v_reviewer_oid, v_table_oid, v_privilege) THEN
        RAISE EXCEPTION USING
          ERRCODE = '42501',
          MESSAGE = format(
            'Reconciliation groups must not have %s on table public.%I.',
            v_privilege,
            v_table_name
          );
      END IF;
    END LOOP;
  END LOOP;

  SELECT string_agg(
      format('%I -> %I', member_role.rolname, granted_role.rolname),
      ', ' ORDER BY member_role.rolname, granted_role.rolname
    )
    INTO v_membership_report
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS member_role
      ON member_role.oid = membership.member
    JOIN pg_catalog.pg_roles AS granted_role
      ON granted_role.oid = membership.roleid
    WHERE member_role.rolcanlogin
      AND (
        pg_catalog.pg_has_role(member_role.oid, v_executor_oid, 'MEMBER') OR
        pg_catalog.pg_has_role(member_role.oid, v_reviewer_oid, 'MEMBER')
      );

  RAISE NOTICE 'PASS: executor LOGIN principals: %', v_executor_members;
  RAISE NOTICE 'PASS: reviewer LOGIN principals: %', v_reviewer_members;
  RAISE NOTICE 'Direct LOGIN role memberships to compare with API/worker roles: %',
    COALESCE(v_membership_report, '<none>');
  RAISE NOTICE 'PASS: schema/function/table privileges satisfy the two-person reconciliation contract.';
END
$preflight$;

COMMIT;
