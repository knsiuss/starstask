# Open-source benchmark — borrowing proven engineering, not features

**Date:** 2026-12-01
**Scope:** engineering-side comparison of StarsTask against mature open-source academic
platforms. This is not a feature wishlist. The mandate is _fewer features, 1000× better_,
so every item below is judged on one question: **does adopting it make the small set of
things StarsTask already does harder to get wrong?**

**Method.** I measured StarsTask from the repository itself (migrations, `lib/authz`, test
tree, docs) and read primary sources for each competitor: repository READMEs, source files
that define their authorization model, and their own published API/architecture docs. Every
non-obvious claim carries a URL I actually opened. Claims I could not verify from a primary
source are labelled **UNVERIFIED**.

Sources I read for StarsTask: `AGENTS.md`, `docs/PRD.md`, `docs/STATUS.md`,
`docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/CLASSES.md`, `docs/OFFLINE_ATTENDANCE.md`,
`supabase/migrations/*` (178 files), `apps/web/src/lib/authz/class-permission.ts`,
`packages/contracts/src/academic.ts`, `apps/web/tests/**`, `.github/workflows/ci.yml`.

---

## 0. Ground truth: StarsTask today (measured, not claimed)

These numbers come from the working tree, not from documentation.

| Measure                                                      | Value   | How measured                                      |
| ------------------------------------------------------------ | ------- | ------------------------------------------------- |
| Migrations                                                   | 178     | `ls supabase/migrations`                          |
| RLS policies (`CREATE POLICY`, distinct names)               | 211     | `grep -rho "CREATE POLICY …" \| sort -u \| wc -l` |
| `CREATE OR REPLACE FUNCTION public.*` (distinct)             | 248     | same method                                       |
| `SECURITY DEFINER` occurrences                               | 161     | `grep -c SECURITY DEFINER`                        |
| Authorization predicate functions (`is_*`, `can_*`, `has_*`) | 31      | `grep -rho` over migrations                       |
| API route handlers                                           | 179     | `find src/app/api -name route.ts`                 |
| Pages                                                        | 105     | `find src/app -name page.tsx`                     |
| Unit test files                                              | 147     | `find tests/unit -name "*.test.ts"`               |
| Property-test files (fast-check)                             | 9       | `find tests -name "*.property.test.ts"`           |
| Integration (DB) test files                                  | 24      | `find tests/integration -name "*.test.ts"`        |
| E2E (Playwright) specs                                       | 4       | `ls tests/e2e`                                    |
| Migrations touching attendance                               | 52      | `grep -rl attendance migrations \| wc -l`         |
| Migrations/tables for E2EE direct messaging                  | 17 / 13 | `dm_*` tables, `grep -rl dm_ migrations`          |

The documentation is honest about the weak spot: `docs/STATUS.md` states the opt-in
integration suite "skips cleanly when the variables are absent". So on a clean CI runner the
**only** tests that execute are 147 unit files and the Playwright specs — the 211 RLS
policies and 161 `SECURITY DEFINER` functions are not executed by CI.

Two decisions in this repo are genuinely better than most of the field, and the rest of the
report is anchored against them:

1. **Tenant-carrying composite foreign keys.** `supabase/migrations/20261113000000_academic_structure.sql`
   defines `UNIQUE (id, university_id)` on the parent and
   `FOREIGN KEY (academic_year_id, university_id) REFERENCES academic_years (id, university_id)`.
   A child row physically cannot point at another tenant's parent. Most LMSs rely on
   application checks for this; Canvas uses `root_account_id` columns and job-time
   propagation instead.
2. **Property tests on shared attendance rules.** `apps/web/tests/unit/attendance-rules.property.test.ts`
   (plus 8 siblings) model invariants of `calculateAttendanceEligibility`,
   `sheetPercentage`, `isCountedAttendanceSession` with fast-check. None of the six projects
   below does this for academic rules.

---

## 1. Comparison table

| Axis                                    | Them                                                                                                                                                                                                                                                                                                                        | StarsTask today                                                                                                                                                                                                                                                                             | Verdict                                                                                           |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **Permission granularity**              | Canvas: flat permission keys (`manage_lti_add`), grouped, with `available_to` / `true_for` base roles. Moodle: `component:capability` strings + `captype` + `contextlevel` + `riskbitmask` + `archetypes`.                                                                                                                  | 8 codes in a TypeScript const (`CLASS_ADMIN_PERMISSION_CODES`) mirrored by a `CHECK (permission_code IN …)` and a `class_admin_permissions` table.                                                                                                                                          | **PARITY** on data shape, **them better** on metadata                                             |
| **Authoritative authz model**           | Canvas: one `Role` + `RoleOverride` pair. Moodle: one capability engine, one `$USER->access` preload.                                                                                                                                                                                                                       | **Two live models.** `class_admins` (95 migration references) is still the source of truth for `is_class_admin()`/`can_manage_class()`; `class_admin_assignments` (37 references) is the new one. Deprecation comments in `20261119000002_model_duplication_cleanup.sql` say so explicitly. | **THEM BETTER — biggest debt**                                                                    |
| **Role overrides / inheritance**        | Canvas: `enabled`/`locked`/`readonly`/`explicit`/`prior_default` + `applies_to_self`/`applies_to_descendants`, cascading down the account tree. Moodle: `CAP_ALLOW`/`PREVENT`/`PROHIBIT`/inherit up a context path.                                                                                                         | None. Platform admin short-circuits everything; class admin is a flat grant set.                                                                                                                                                                                                            | **PARITY by design** (two tenants, no account tree) — see §8                                      |
| **Catalog vs offering vs enrollment**   | Canvas: the `Course` row _is_ the offering; reuse via Course Templates/Blueprint Courses. Moodle: `course_cat` → `course`. Frappe Education: `Course` + `Course Schedule` + `Student Group`. Ilios: Program → Program Year → Course → Session → Offering, typed by cohort.                                                  | `courses` (catalog, `university_id` nullable) → `class_subjects`/`course_offerings` → `classes` → **three** enrollment paths (`class_members`, `class_memberships`, `enrollments`) → `class_component_grades`/`grade_entries`.                                                              | **WE'RE BETTER on shape, THEM BETTER on 1 path**                                                  |
| **Where grades live**                   | Frappe Education: Assessment Criteria → Group → Grading Scale → Plan → Result, all rubric-aggregated. Canvas: Assignment → Submission → Score, plus Grading Standards.                                                                                                                                                      | `course_component_grades` + `course_grade_weights` + `grade_batches`/`grade_entries` + `grade_history`.                                                                                                                                                                                     | **WE'RE BETTER** on weight/component modeling; **no rubric object** (them better if rubrics ship) |
| **Tenant isolation mechanism**          | Canvas: `root_account_id` on nearly every row + job-time propagation. Moodle: no tenancy at all (one install, many courses). Open edX: separate deployments.                                                                                                                                                                | RLS predicate + composite tenant FKs + `SECURITY DEFINER` re-checks + tenant-isolation tests (`tests/integration/tenant-isolation-*.test.ts`).                                                                                                                                              | **WE'RE BETTER on design, THEM BETTER on proof**                                                  |
| **Migration safety**                    | Atlas users run `atlas migrate lint` in CI on every PR: destructive ops, breaking changes, table locks, branch conflicts. StarsTask's chain already shows the failure mode: `20270121000000_audit_logic_fixes`, `20270131000000_audit_security_and_constraints_fixes`, `20270201000000_web_audit_security_and_logic_fixes`. | 178 hand-written migrations, verified by an integration suite that needs a live stack; no lint gate.                                                                                                                                                                                        | **THEM BETTER**                                                                                   |
| **Async work / jobs**                   | Canvas `inst-jobs`: strands (ordered sequences), n-strands (concurrency throttle), singleton jobs, `failed_jobs` table, periodic jobs, Postgres-only, ~11M jobs/day on a c3.4xlarge.                                                                                                                                        | `export_jobs` with a `pending → running` claim, QStash trigger, idempotent finish. `notification_deliveries` claimed `FOR UPDATE SKIP LOCKED`.                                                                                                                                              | **THEM BETTER on job semantics; WE'RE BETTER on simplicity**                                      |
| **Event / notification integrity**      | Open edX: ADR 15 adopts the transactional outbox after documenting why on-commit publish loses events; ADR 2 fixes event naming `{reverse-dns}.{subdomain}.{subject}.{action}.{major}`.                                                                                                                                     | Notification rows written in the same `SECURITY DEFINER` transaction as the state change (`docs/ARCHITECTURE.md` §5). Name-free `notification_events.kind` strings.                                                                                                                         | **THEM BETTER on naming/versioning; WE ALREADY HAVE the outbox property**                         |
| **API conventions for a native client** | Canvas: `Link` header pagination with opaque links + `rel=next/prev/first/last`; compound documents (`meta.primaryCollection` + side-loaded collections) so 50 comments carry 3 authors, not 50.                                                                                                                            | 179 route handlers returning shapes declared per-route; no pagination convention shared across routes (`cursor.ts` exists, adoption unverified).                                                                                                                                            | **THEM BETTER**                                                                                   |
| **Testing academic rules**              | None of the six does property testing of academic rules. Canvas/Moodle/Chamilo lean on very large example-based suites (RSpec, PHPUnit, Behat — Chamilo advertises Playwright + PHPUnit badges in its README).                                                                                                              | 9 fast-check property files over attendance/grading/CSV invariants; 147 unit files.                                                                                                                                                                                                         | **WE'RE AHEAD**                                                                                   |
| **Testing authz / RLS**                 | Supabase's own guidance: pgTAP files in `supabase/tests/database`, run by `supabase test db`, `begin … rollback` per file.                                                                                                                                                                                                  | 24 integration files, 4 of them `tenant-isolation-*`, all skipped without `SUPABASE_TEST_*`.                                                                                                                                                                                                | **THEM BETTER — cheap to close**                                                                  |
| **Plugin / extension model**            | Moodle: every plugin declares its own `db/access.php` capabilities next to its code; Gibbon: "core can be extended through modules and themes, provided separately".                                                                                                                                                        | `university_plugins` (per-university enable flag) + `plugin_events` + `plugin_sync_status` — a _data_ integration seam, not a plugin seam. Correct for this product.                                                                                                                        | **THEM DIFFERENT, not better**                                                                    |
| **Feature surface discipline**          | Every project above is sprawling (Canvas ships 150+ API resource families). None ships an E2EE social messenger inside the LMS.                                                                                                                                                                                             | 13 `dm_*` tables: conversations, messages, keys, key history, key backup, device keys, sender keys, group keys, stories, calls, typing, blocks.                                                                                                                                             | **THEM BETTER — we out-sprawled the sprawlers**                                                   |

---

## 2. Q1 — Authorization models: roles vs capabilities

### What they actually do

**Canvas** models authorization as `Role` + `RoleOverride`, not as roles-with-attached-
capabilities. `app/models/role_override.rb` shows the mechanics: a `RoleOverride`
`belongs_to :role` and `belongs_to :context, polymorphic: [:account]`, validates
`enabled` and `locked` as booleans, requires that the override "must apply to something"
(`applies_to_self?` or `applies_to_descendants?`), and clears caches through
`delay_if_production(singleton: …)`.
Source: <https://raw.githubusercontent.com/instructure/canvas-lms/master/app/models/role_override.rb>

The API surface exposes the full semantic model per permission, which is the interesting
part:

```
enabled, locked, applies_to_self, applies_to_descendants,
readonly   // locked by an upstream role
explicit   // set by this role vs inherited
prior_default // what would have been inherited
```

Source: <https://canvas.instructure.com/doc/api/roles.html>

And permissions themselves are first-class objects with `key`, `label`, `group`,
`group_label`, `available_to` (base role types it _can_ be granted to) and `true_for` (base
role types it is granted to by default). Roles carry a `base_role_type` — an enrollment type
— so a custom role is always a specialization of a built-in one, never a free-floating set.
Sources: <https://canvas.instructure.com/doc/api/roles.html>,
<https://canvas.instructure.com/doc/api/file.permissions.html>

**Moodle** is the opposite design: no role objects own permissions. Capabilities are
declared as data, per plugin, in `lib/db/access.php`:

```php
'block/navigation:addinstance' => array(
    'riskbitmask' => RISK_SPAM | RISK_XSS,
    'captype' => 'write',
    'contextlevel' => CONTEXT_BLOCK,
    'archetypes' => array('editingteacher' => CAP_ALLOW, 'manager' => CAP_ALLOW),
    'clonepermissionsfrom' => 'moodle/site:manageblocks'
),
```

Source: <https://raw.githubusercontent.com/moodle/moodle/MOODLE_405_STABLE/blocks/navigation/db/access.php>

The header of `lib/db/access.php` states the naming law (`mod/block/<plugin>:<cap>` for
plugins, `moodle/<class>:<cap>` for core) and the four-valued state ("CAP_ALLOW, CAP_PREVENT,
CAP_PROHIBIT, and inherit"), and that definitions are loaded into the DB on install/upgrade
with a version bump.
Source: <https://raw.githubusercontent.com/moodle/moodle/MOODLE_405_STABLE/lib/db/access.php>

`lib/accesslib.php` documents the runtime: a hierarchy of contexts, and a per-user
`accessdata` array "keyed on contextpaths … for fast walking up/down the tree", holding
role assignments by context path so a page render never re-queries the role tables.
Source: <https://raw.githubusercontent.com/moodle/moodle/main/public/lib/accesslib.php>

**Supabase's own recommended pattern** (relevant because StarsTask is Supabase-native) is
three tables plus one function: `user_roles` (user → role), `role_permissions`
(role → permission), and a `security definer` `authorize(requested_permission)` that reads
the caller's role from the JWT and counts matching permissions. Crucially the guide warns
that both tables "need Row Level Security" because on projects with default grants
"any signed-in user could … insert[] a row that grants themselves the `admin` role".
Source: <https://supabase.com/docs/guides/auth/custom-claims-and-role-based-access-control-rbac.md>

### How StarsTask does it today

- Capabilities **are** data at the class level: `class_admin_permissions (assignment_id,
permission_code)`, read by `has_class_permission(p_class_id, p_permission)`, which is
  `security definer`, pins `search_path`, and resolves the actor through either
  `class_admin_assignments.user_id` or a `student_identities → university_memberships` join
  (`supabase/migrations/20261114000000_enrollment_admin.sql`).
- The **catalogue** is not data: `CLASS_ADMIN_PERMISSION_CODES` lives in
  `packages/contracts/src/academic.ts`, is duplicated as a `CHECK … IN (…)` in SQL, and is
  referenced by exactly one non-test module (`lib/authz/class-permission.ts`).
- Server enforcement is centralized (`authorizeClassPermission`,
  `resolveClassPermissionForPage`, `requireClassPermission`) — a real improvement over most
  codebases this size.
- But 31 hand-written SQL predicates coexist (`is_class_admin`, `can_manage_class`,
  `can_manage_offering`, `can_manage_grade_entry`, `can_manage_subject`,
  `can_organize_class_sessions`, `is_subject_member`, `is_retake_enrolled`, …), and at least
  two of them read the _legacy_ tables. `20261119000002_model_duplication_cleanup.sql`
  records the consequence in the database's own comments: "Source of truth for
  `is_class_member()` remains `class_members` until an approved cutover … Do not DROP."

### What a capabilities table would actually buy — and what it would not

Gain, concretely:

1. **One place to answer "what can a ketua do?"** Today that answer is spread over a TS
   const, a SQL `CHECK`, 31 predicates, and `docs/CLASSES.md`. A catalogue row
   (`code, label, group, applies_to, risk, requires_scope`) makes `docs/CLASSES.md` a
   generated artifact instead of a hand-maintained page.
2. **Metadata you can act on.** Moodle's `riskbitmask` and Canvas's `available_to` exist so
   a UI can warn before granting. StarsTask's grant UI (`classAdminGrantSchema`) accepts any
   subset of the 8 codes with no notion that `manage_grades` is categorically different from
   `manage_announcements`.
3. **A drift test.** With a catalogue table, a test can assert: every code in the catalogue
   is (a) referenced by at least one policy/RPC, and (b) required by at least one route. That
   test does not exist today — `CLASS_ADMIN_PERMISSION_CODES` appears in zero test files.

What it would **not** buy: fewer predicates. Canvas needs 200+ permission keys because it
has 5 dimensions of scope (account tree × course × section × enrollment type × group).
StarsTask has 2 scopes (university, class). The predicate count is a symptom of the _dual
model_, not of a missing catalogue.

**Verdict:** the capability table is worth a few hours. The dual `class_admins` /
`class_admin_assignments` model is worth a project, and it is the single highest-risk
authorization issue in this repository.

---

## 3. Q2 — Data model: catalog vs offering vs enrollment vs grade

### Them

- **Canvas** has no separate catalog entity. A `Course` row is the offering; reuse comes
  from Course Templates and Blueprint Courses (visible as first-class permissions
  `add_course_template`, `manage_master_courses` in
  <https://canvas.instructure.com/doc/api/file.permissions.html>). Sections subdivide a
  course; enrollments attach a user to a course _and optionally a section_. This is a
  known modeling weakness that Canvas mitigates with process (SIS imports, terms), not
  schema.
- **Moodle** puts the catalog in the context tree: `CONTEXT_COURSECAT` → `CONTEXT_COURSE`,
  capabilities bound to a `contextlevel`
  (<https://raw.githubusercontent.com/moodle/moodle/MOODLE_405_STABLE/lib/db/access.php>).
  Enrollment is a plugin concern (`enrol_*`), not a core table shape.
- **Frappe Education** is the closest domain match and the most concrete: attendance is a
  row keyed by **(Student, Course Schedule, Student Group, date)** with statuses
  Present/Leave/Absent since 15.3.1, and grades are
  **Assessment Criteria → Assessment Group → Grading Scale → Assessment Plan →
  Assessment Result**.
  Sources: <https://docs.frappe.io/education/student-attendance>,
  <https://docs.frappe.io/education/assessment>
- **Ilios** models curriculum rather than enrollment: Program → Program Year → Course →
  Session, with Offerings hanging off Sessions and cohorts auto-created per program year.
  Its FAQ is explicit that third-party systems should integrate through the API rather than
  the database, because the schema changes ~monthly.
  Source: <https://github.com/ilios/ilios/wiki/FAQS>

### StarsTask

Stronger on shape: `courses` is a real catalog row (`university_id` nullable), `class_subjects`
and `course_offerings` are the offering layer, `classes` is the delivered cohort, and grades
have a weight model (`course_grade_weights`, `course_component_grades`) plus history
(`grade_history`, `grade_batches`). Canvas has nothing comparable for weighted components
without an external outcome system; Frappe Education's rubric ladder is the closest and is
arguably better for _exams_, worse for _course grades_.

Weaker in one measurable way: **three parallel enrollment paths** — `class_members`
(legacy), `class_memberships` (new), and `enrollments` (academic) — plus
`class_subject_members`, `class_member_courses`, and `course_retake_enrollments`. Seven tables
answer "is this person in this course?". `20270124000000_retake_course_access_scope.sql` and
`20270124000000`-adjacent migrations (`retake`, `course_access`) exist because the answer
became ambiguous under retakes.

Engineering implication if you consolidate: the invariant to enforce in schema is
_"exactly one active enrollment row per (student_identity, offering)"_, which wants a partial
unique index `WHERE status = 'active'` and a `SECURITY DEFINER` transfer function for
retakes — the same pattern already used for `academic_years_one_current`. That is one
migration plus one view, not a rewrite, provided the read path moves first.

---

## 4. Q3 — Architecture at scale: what translates, what does not

| Pattern                                     | Where it comes from                                                                                                                                                                                                                                                       | Translates to Next.js + Supabase?                                                                                                                                  | Why                                                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transactional outbox                        | Open edX ADR 15 — adopted after documenting that immediate publish breaks atomic failure and on-commit publish loses events when the broker is down: <https://docs.openedx.org/projects/openedx-events/en/latest/decisions/0015-outbox-pattern-and-production-modes.html> | **Already translated.** `docs/ARCHITECTURE.md` §5: state change + history + audit + notification event in one `SECURITY DEFINER` transaction. Keep it.             | The Postgres transaction _is_ the outbox. Do not add a broker.                                                                                             |
| Event naming + major version in the name    | Open edX ADR 2: `{Reverse DNS}.{Architecture Subdomain}.{Subject}.{Action}.{Major Version}`, e.g. `org.openedx.learning.course.enrollment.created.v1`: <https://docs.openedx.org/projects/openedx-events/en/latest/decisions/0002-events-naming-and-versioning.html>      | **Translates cheaply.** `notification_events.kind` is a free string today. A `<domain>.<subject>.<action>` convention plus a `version smallint` costs one `CHECK`. | Makes replay/backfill safe when the payload shape changes.                                                                                                 |
| Job strands + n-strands + singleton         | `inst-jobs` (Canvas): strands are "ordered sequences of jobs based on ad-hoc name tags", n-strands throttle concurrency per strand, singleton = "at most one running and one queued": <https://raw.githubusercontent.com/instructure/inst-jobs/master/README.md>          | **Translates directly** to Postgres: `strand text`, `singleton boolean`, `failed_jobs` table, `SKIP LOCKED` claim.                                                 | Canvas runs 11M jobs/day on plain Postgres with these semantics. QStash does not give you ordering or dedupe.                                              |
| Per-account override cascade                | Canvas `RoleOverride.applies_to_descendants`                                                                                                                                                                                                                              | **Does not translate.** No account tree.                                                                                                                           | Requires a tree StarsTask does not have and a UI explaining `prior_default`.                                                                               |
| IDA/microservice split + Kafka              | Open edX README: "a modular monolith, some independently deployable applications (IDAs), and micro-frontends (MFEs)": <https://raw.githubusercontent.com/openedx/openedx-platform/master/README.rst>                                                                      | **Does not translate.**                                                                                                                                            | One campus, one database, one transaction. A broker buys nothing the Postgres transaction does not already guarantee.                                      |
| Preloaded access data per request           | Moodle `$USER->access` (`lib/accesslib.php`)                                                                                                                                                                                                                              | **Partially translates** as one `security definer` RPC returning the caller's permission set per class, cached per request.                                        | Postgres re-evaluates policies per row; a single boolean RPC per request is the analogue.                                                                  |
| Link-header pagination + compound documents | Canvas: <https://canvas.instructure.com/doc/api/file.pagination.html> and <https://canvas.instructure.com/doc/api/file.compound_documents.html>                                                                                                                           | **Translates, but not free.**                                                                                                                                      | 179 handlers would need a shared envelope. Fix the _convention_ now, retrofit opportunistically.                                                           |
| Materialized aggregates                     | (none of the six ship a pattern worth copying)                                                                                                                                                                                                                            | n/a                                                                                                                                                                | StarsTask already has RPC read models (`dashboard_overview_rpc`, `class_attendance_summary`, `class_task_counts_rpc`). Keep going; do not add a warehouse. |

---

## 5. Q4 — Testing and quality: how the strongest projects test academic rules

**What the field does**

- Canvas, Moodle and Chamilo test with very large example-based suites (RSpec / PHPUnit /
  Behat; Chamilo's README advertises PHPUnit and Playwright CI badges and Codecov-style
  coverage). That is breadth by volume, funded by hundreds of contributors.
- **Supabase's own database-testing guidance** is the most directly usable artifact:
  tests live in `supabase/tests/database/*.sql`, use pgTAP, run via `supabase test db`, and
  each file is `begin; select plan(n); … select * from finish(); rollback;`.
  Source: <https://supabase.com/docs/guides/database/testing.md>
  pgTAP gives `results_eq`, `function_returns`, `has_column` etc.:
  <https://supabase.com/docs/guides/database/extensions/pgtap.md>
- **Model-based (stateful) property testing** is the tool that matches academic rules: define
  commands that can be applied to the system and a simplified model, and let the runner
  explore command sequences, checking that the model and the system agree after every step.
  Source: <https://fast-check.dev/docs/advanced/model-based-testing/>
- **Migration linting** as a CI gate is standard elsewhere and absent here:
  `atlas migrate lint` analyses the migration directory for "destructive operations …,
  breaking schema changes …, table locks or rewrites", supports `--latest N`, and needs only
  a throwaway `--dev-url` container.
  Source: <https://atlasgo.io/versioned/lint>

**Where StarsTask is ahead**

Nine `*.property.test.ts` files using fast-check (attendance rules, recap policy, recap
matrix, history, course scope, CSV export, maps links, notification paths, platform helpers)
— with invariants cross-referenced to the fixes that broke them
(`apps/web/tests/unit/attendance-rules.property.test.ts` header comment). No open-source LMS
I inspected does property testing of academic rules. This is the one testing axis where the
repo is genuinely ahead of the field, and it is exactly the axis that matters for
"attendance must never be wrong".

**Where StarsTask is behind**

1. **The 211 policies have no test oracle in CI.** 24 integration files exist, but the suite
   self-skips without `SUPABASE_TEST_*` (`docs/STATUS.md`). A clean runner proves nothing
   about RLS.
2. **No route → permission coverage test.** 179 route handlers, 8 permission codes, and the
   catalogue appears in zero tests. Nothing fails if a handler forgets `requireClassPermission`.
3. **No migration lint.** The chain's own filenames are the evidence of what a lint gate
   catches: `20270121000000_audit_logic_fixes`, `20270131000000_audit_security_and_constraints_fixes`,
   `20270201000000_web_audit_security_and_logic_fixes`, `20270214000000_grade_score_staff_only`.
4. **No stateful test of the attendance state machine.** 52 attendance migrations, and the
   properties tested are still per-function (`sheetTotals`, `calculateAttendanceEligibility`)
   rather than per-sequence (`scheduled → open → late-grace → closed → corrected → excused`).

---

## 6. Q5 — Security and multi-tenancy

**Mechanisms mature projects use, and whether StarsTask has them**

| Mechanism                                                                                  | Source                                                                                                                                                                                                                                                                                                                        | StarsTask                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two independent checks: grants _and_ policies                                              | "Postgres runs two checks … Grants decide whether a role can run an operation … Policies decide which rows" — <https://supabase.com/docs/guides/database/postgres/row-level-security.md>                                                                                                                                      | **Yes**, and `docs/SECURITY.md` documents column-level grants that exclude `assignments.user_id` from UPDATE.                                                                                                                           |
| Revoke default `anon`/`authenticated` grants on new tables                                 | Same page: "On existing projects, a new table in `public` starts with every privilege already granted to all three roles … Adding policies doesn't take those grants back."                                                                                                                                                   | **Yes** — `20270211020000_revoke_anon_table_grants.sql`, `security_view_lockdown`, `security_rpc_grant_hardening`. Stronger than most.                                                                                                  |
| Never trust `auth.uid() IS NULL` escape hatches                                            | Same page warns a `or auth.uid() is null` branch "returns every row to any request without a user ID"                                                                                                                                                                                                                         | Not observed in the class policies I read; keep auditing for it.                                                                                                                                                                        |
| `security_invoker = true` on views                                                         | Same page                                                                                                                                                                                                                                                                                                                     | **Yes** — `20270103000000_security_view_lockdown.sql`, and `list_assignments` is `security invoker` (`docs/ARCHITECTURE.md` §3).                                                                                                        |
| **Tables owned by the `SECURITY DEFINER` owner bypass RLS**                                | "Superusers and roles with the `BYPASSRLS` attribute always bypass the row security system … Table owners normally bypass row security as well, though a table owner can choose to be subject to row security with `ALTER TABLE … FORCE ROW LEVEL SECURITY`" — <https://www.postgresql.org/docs/current/ddl-rowsecurity.html> | **No `FORCE ROW LEVEL SECURITY` anywhere** in 178 migrations. 161 `SECURITY DEFINER` occurrences mean a large share of writes run as the owner with RLS switched off, relying on the manual re-checks documented in `docs/SECURITY.md`. |
| Tenant key carried in the foreign key                                                      | (StarsTask-specific strength)                                                                                                                                                                                                                                                                                                 | **Yes**, see §0. Very few projects do this.                                                                                                                                                                                             |
| Cross-tenant negative tests as first-class files                                           | Canvas/Moodle: not applicable; Supabase pgTAP guidance: yes                                                                                                                                                                                                                                                                   | **Written but not executed in CI.** `tests/integration/tenant-isolation-{classes,messaging,records}.test.ts` are good; they skip without env.                                                                                           |
| Policy performance discipline: index filter columns, wrap calls in `select`, specify roles | <https://supabase.com/docs/guides/database/postgres/row-level-security-performance.md>                                                                                                                                                                                                                                        | **Partially** — `20270105000000_performance_policy_consolidation.sql` and `20270106000000_performance_rls_and_indexes.sql` exist, which suggests it was reactive not structural.                                                        |
| Permissions in JWT custom claims                                                           | <https://supabase.com/docs/guides/auth/custom-claims-and-role-based-access-control-rbac.md>                                                                                                                                                                                                                                   | **Correctly NOT used.** See §8.                                                                                                                                                                                                         |

**The one mechanism missing here that matters:** `FORCE ROW LEVEL SECURITY` on the tables the
`SECURITY DEFINER` functions write. It is not a free win — turning it on would subject every
definer function to the caller's policies and could break the review RPCs that intentionally
act with elevated rights (`assignments_status_guard`, `review_class_assignment`). The honest
version of this recommendation is an _audit_: enumerate which `SECURITY DEFINER` functions
write tables they do not own, and for each either (a) prove it re-checks the actor, or
(b) move it to a role that does not own the table. `docs/SECURITY.md` §3 already contains the
list; it needs to be a test, not prose.

---

## 7. Steal list — five concrete, cheap engineering ideas

Each item: what to copy, where it comes from, what it costs, what it pays.

### 1. pgTAP policy suite run by `supabase test db` (highest value per hour)

- **Source:** Supabase database testing guide (<https://supabase.com/docs/guides/database/testing.md>)
  and pgTAP reference (<https://supabase.com/docs/guides/database/extensions/pgtap.md>).
- **What:** move the _negative_ assertions from `tests/integration/tenant-isolation-*.test.ts`
  and `negative-rls*.test.ts` into `supabase/tests/database/*.sql`, one file per table
  family, each `begin; select plan(n); … rollback;`. Keep the TS suite as the
  behaviour-level oracle.
- **Cost:** one directory, one CI step, no new hosted project. The CLI runs everything in a
  local container.
- **Payoff:** RLS becomes _executed_ in CI instead of _documented_. 211 policies currently
  have zero automated proof on a clean runner. This directly fixes the "table stakes" risk
  in the strategic mandate.
- **Expensive?** No.

### 2. `atlas migrate lint` as a pull-request gate on the 178-file chain

- **Source:** <https://atlasgo.io/versioned/lint> — destructive operations, breaking schema
  changes, table locks/rewrites, `--latest N`, `--dev-url`.
- **What:** one `atlas.hcl` + one workflow step; run on changed files only, with
  `--dev-url` pointing at a throwaway Postgres. Start in warn mode, then fail on
  destructive-change and data-dependent-change analyzers.
- **Cost:** ~half a day. No schema change.
- **Payoff:** the class of incident the migration filenames already admit
  (`*_fixes`, `*_security_fixes`, `*_logic_fixes` ×3) becomes a red check instead of a
  production discovery. Also catches two people adding the same timestamp prefix.
- **Expensive?** No.

### 3. Capability catalogue as a table, with a drift test and an `atlas`-style manifest

- **Sources:** Moodle's `db/access.php` declarations incl. `captype`, `contextlevel`,
  `riskbitmask`, `archetypes`
  (<https://raw.githubusercontent.com/moodle/moodle/MOODLE_405_STABLE/lib/db/access.php>);
  Supabase's `role_permissions` + `security definer authorize()`
  (<https://supabase.com/docs/guides/auth/custom-claims-and-role-based-access-control-rbac.md>);
  Canvas's `available_to` / `true_for` metadata
  (<https://canvas.instructure.com/doc/api/roles.html>).
- **What:** `permission_catalog (code pk, label, group_label, captype, applies_to, risk)`
  seeded by migration from the TS const; replace the `CHECK (permission_code IN (…))` with a
  real FK; generate `docs/CLASSES.md` §2 from it; add a test asserting every code is used by
  ≥1 policy and required by ≥1 route.
- **Cost:** one migration, one generator, one test. Small.
- **Payoff:** kills three-way drift (TS const ↔ SQL CHECK ↔ docs), gives the ketua-grant UI a
  basis to warn on `manage_grades`, and makes the permission set a reviewable artifact.
- **Expensive?** No — but do not grow `risk` into a policy engine. Metadata only.

### 4. Singleton + strand semantics on `export_jobs`, and a `failed_jobs` split

- **Source:** `inst-jobs` README — strands, n-strands, singleton jobs, separate
  `failed_jobs` table, Postgres-only, battle-hardened in Canvas at "tens of millions of jobs
  run per day" (<https://raw.githubusercontent.com/instructure/inst-jobs/master/README.md>).
- **What:** add `strand text` (e.g. `export:<class_id>`) and a partial unique index giving
  singleton semantics (`WHERE status IN ('pending','running')` on `(user_id, kind,
params->>'classId')`); move terminal failures to `failed_export_jobs` so the hot queue table
  stays small and retry bookkeeping stops polluting the user-facing read.
- **Cost:** one migration, ~20 lines of change in `src/lib/db/export-jobs.ts` (the claim is
  already a conditional `UPDATE`, so the shape is right).
- **Payoff:** duplicate QStash deliveries and double-clicks stop producing two identical
  Excel exports for the same class; per-class ordering becomes expressible.
- **Expensive?** No.

### 5. Model-based (stateful) property tests for the attendance lifecycle

- **Source:** fast-check model-based testing
  (<https://fast-check.dev/docs/advanced/model-based-testing/>); StarsTask already depends on
  fast-check and has 9 property files.
- **What:** one `fc.commands`/`fc.asyncModelRun` suite where commands are
  `open(meeting)`, `checkIn(student, distanceM, secondsLate)`, `close()`, `correct(row, status)`,
  `applyLeave(request)`, `autoOpen(nextWeek)`; the model is a three-state machine
  (not-open / open / closed) plus a per-student status map. Assert after every command:
  counted sessions, eligibility percentage, and the leave-auto-excuse rule agree with the model.
- **Cost:** one test file, reusing existing fixtures in `tests/unit/fixtures/`.
- **Payoff:** the properties currently tested are per-function; this tests the _sequence_, which
  is where the 52 attendance migrations came from (`checkin_present_until_close`,
  `attendance_cutoff_and_grade_validation`, `attendance_sick_status`,
  `attendance_auto_open_and_grouping`). This is the single highest-leverage test in the repo
  for the product's core promise.
- **Expensive?** No — but budget for flaky-looking failures while the model is corrected; the
  model is the spec, so disagreements are real findings.

**Runner-up, deliberately not in the five:** Canvas's `Link`-header pagination + compound
documents (<https://canvas.instructure.com/doc/api/file.pagination.html>,
<https://canvas.instructure.com/doc/api/file.compound_documents.html>). It is the right
convention for the Android client, but retrofitting 179 handlers is a project, and the report
is supposed to contain cheap wins.

---

## 8. Do not copy — and why

1. **Moodle's context hierarchy × role archetypes × four-valued capability state.** Copying it
   means `CAP_ALLOW / PREVENT / PROHIBIT / inherit`, seven context levels, and per-context
   access data preloading. StarsTask has two scopes (university, class) and a class admin who
   is a student. You would replace 31 predicates with a general authorizer that is harder to
   test and impossible to read in a code review. Copy the _declaration format_ (steal #3),
   not the engine.
2. **Canvas's `RoleOverride` cascade (`applies_to_descendants`, `prior_default`, `explicit`,
   `readonly`).** It exists to let a university override a permission for a sub-account
   without disturbing its parent, and it needs the account tree plus a permissions UI to be
   worth anything. StarsTask has no sub-account concept and one admin type per class. Copying
   it would buy a bug class, not a capability.
3. **Open edX's IDA split and Kafka event bus.** ADR 15's own reasoning is instructive — they
   adopted the outbox _because_ cross-service publishing is unreliable. In a single Postgres
   database the transaction already is the outbox, and `docs/ARCHITECTURE.md` §5 already does
   the write, the history row, the audit row and the notification event in one transaction.
   Adding a broker would take away the atomicity you already have.
4. **Supabase custom JWT claims for RBAC.** The custom access token hook "runs before a token
   is issued" (<https://supabase.com/docs/guides/auth/custom-claims-and-role-based-access-control-rbac.md>),
   so a permission claim only changes when the token is refreshed. For StarsTask that means:
   **revoking `manage_grades` from a ketua might not take effect until their access token
   rotates**, and a student who just lost representative status still sees the console. The
   current design — an RPC per check, on the caller's JWT — costs a round trip and is correct.
   Keep it. (Also: `raw_user_meta_data` is user-writable and must never carry authorization
   data; the same doc says so.)
5. **Canvas's `Course`-as-offering data model.** Do not collapse `courses` into `classes`. The
   catalog/offering split is StarsTask's structural advantage: the same `Database Systems`
   catalog row can back three semesters of offerings and a public assignment archive that
   outlives all of them. Canvas needs Course Templates and Blueprint Courses to get half of
   that.
6. **Frappe Education's Assessment Plan/Criteria ladder as a general grading model.** It is
   excellent for exams graded by rubric. Copying it wholesale would give you two grade models;
   StarsTask already has weighted components. If rubrics are ever needed, add
   `grade_rubric_criteria` hanging off `course_component_grades`, not a parallel tree.
7. **Ilios's "no retroactive curriculum creation" stance and MySQL-only coupling.** The FAQ
   argues retroactive creation is an audit problem —
   <https://github.com/ilios/ilios/wiki/FAQS> — and the same page tells integrators to use the
   API "because the schema will be getting frequent (~monthly) modifications". StarsTask's
   whole value is that a ketua can fix a meeting after the fact, with an audit trail
   (`attendance_corrections`, `attendance_correction_audits`, `grade_history`). The lesson is
   _audit the correction_, not _forbid it_.

---

## 9. What the benchmark implies for "less but 1000× better"

Not a feature list — a deletion list, derived from what the comparison shows.

1. **The dual authorization model is the top engineering risk**, ahead of any feature.
   95 migration references to `class_admins` versus 37 to `class_admin_assignments`, with a
   database comment that admits the source of truth has not moved. Canvas and Moodle each
   have exactly one authz engine; that is why their permission UIs can be generated and their
   overrides are testable. Finish the cutover, or delete the new model. Do not carry both into
   the next semester.
2. **The E2EE messenger is a second product.** 13 `dm_*` tables across 17 migrations —
   conversations, messages, keys, key history, key backup, device keys, sender keys, group
   keys, stories, calls, typing, blocks, notification kind, prefs. None of Canvas, Moodle, Open
   edX, Frappe Education, Gibbon, Chamilo or Ilios ships in-product E2EE social messaging.
   `announcements` + `announcement_reads` + `course_comments` already cover the academic need.
   This is the largest single block of surface area that earns nothing for the attendance or
   grading promise.
3. **Campus-specific scraping is not a platform capability.** `plugin_events` has a
   `CHECK (program_id IN ('ti','manajemen','semua'))` — one campus's two study programs
   hard-coded in a `CHECK` constraint. Fine as a scrappy integration; it is not a reason to
   keep the plugin subsystem alive.
4. **Three enrollment paths should become one.** See §3. Seven tables answer "is this person
   in this course?". Pick `enrollments` as the spine, make the others views or read models,
   and let `class_memberships` die with the legacy cutover in item 1.

None of this is a "do more" recommendation. It is what the evidence says is costing the
product its ability to be categorically better at the one thing that matters: **attendance and
grades that a class representative and a lecturer can trust.**

---

## 10. Confidence

| Claim                                                                   | Confidence | Basis                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Canvas role/permission semantics (`enabled`/`locked`/`applies_to_*`)    | High       | `doc/api/roles.html` + `app/models/role_override.rb`                                                                                                                                                                                 |
| Moodle capability declaration format and naming law                     | High       | `lib/db/access.php` header + `blocks/navigation/db/access.php`                                                                                                                                                                       |
| Moodle accessdata keyed on context paths                                | High       | `public/lib/accesslib.php` header comment                                                                                                                                                                                            |
| Open edX event naming/versioning and outbox decision                    | High       | ADR 2 and ADR 15 pages                                                                                                                                                                                                               |
| `inst-jobs` strands/singleton/failed_jobs                               | High       | repository README                                                                                                                                                                                                                    |
| Canvas pagination + compound documents conventions                      | High       | `file.pagination.html`, `file.compound_documents.html`                                                                                                                                                                               |
| Frappe Education attendance key and assessment ladder                   | High       | `docs.frappe.io/education/student-attendance`, `/assessment`                                                                                                                                                                         |
| Supabase grants-vs-policies, `security_invoker`, pgTAP workflow         | High       | three Supabase doc pages                                                                                                                                                                                                             |
| Postgres owner/`BYPASSRLS` bypass and `FORCE ROW LEVEL SECURITY`        | High       | `postgresql.org/docs/current/ddl-rowsecurity.html`                                                                                                                                                                                   |
| `atlas migrate lint` analyzers and `--dev-url`                          | High       | `atlasgo.io/versioned/lint`                                                                                                                                                                                                          |
| fast-check model-based testing API shape                                | High       | `fast-check.dev/docs/advanced/model-based-testing/`                                                                                                                                                                                  |
| Ilios data model (Program → Program Year → Course → Session → Offering) | Medium     | Wiki FAQ (cohorts/academic year/API-for-reporting). The repo root and Symfony structure were readable, but `raw.githubusercontent.com/ilios/ilios` refused automated fetches, so the schema itself is **UNVERIFIED** beyond the FAQ. |
| Gibbon "core + separately provided modules and themes"                  | High       | `GibbonEdu/core/README.md`                                                                                                                                                                                                           |
| Chamilo attendance/Quiopi/multilevel attendance feature surface         | Medium     | README feature list; behaviour **UNVERIFIED**                                                                                                                                                                                        |
| "No OSS LMS does property tests of academic rules"                      | Medium     | Based on the six READMEs/docs/test-tree signals inspected; absence of evidence, not a global survey.                                                                                                                                 |
| Canvas has no separate catalog entity                                   | Medium     | Inferred from the permissions catalogue (Course Templates / Blueprint Courses) and the Courses API shape. No Canvas source file was read for this claim.                                                                             |
