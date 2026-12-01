# Competitor gap analysis — StarsTask

**Date:** research conducted against the repository as of this file's creation.
**Scope:** commercial LMS platforms, the informal tools students actually use, attendance/check-in
products, and the Indonesian campus reality (SIAKAD, ketua kelas, absence letters).
**Purpose:** give the owner an evidence-based answer to one question — _if we must have fewer
features and be 1000x better, which features are the few?_

**Verification legend used throughout:**

- **[V]** — claim checked against a primary page I opened (URL in Appendix A).
- **[S]** — claim from a search-index snippet of a page I could not open (blocked, paywalled, or
  JS-only). Treat as directional.
- **UNVERIFIED** — I could not check it. Do not repeat it as fact.

Every pricing number below is list price at the time of research, not a negotiated price.

---

## 0. Ground truth first: what StarsTask is today

The brief says `docs/STATUS.md` is authoritative for shipped vs pending. It is not, any more.
`STATUS.md` is dated **2026-11-02** and describes Phase C (announcements, anti-proxy attendance,
deadline-collision radar, ICS) and Phase D as **Pending** before it was written. The repository has
**179 migrations**, and `README.md`, `docs/DATABASE.md` and `docs/ARCHITECTURE.md` document working
schema and flows for attendance meetings, leave requests, class verification, component grades,
offline check-in, exports and SIAKAD sync. The working tree also holds uncommitted migrations dated
2027-02-11 through 2027-02-15 (anonymous read policies, academic-record read scope,
`class_task_counts_rpc`, grade-visibility hardening), so the product is moving faster than the page
that claims to describe it.

Confirmed in code/schema during this analysis:

| Capability                                                                                    | Evidence in repo                                                                          |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Attendance meetings (`Pertemuan N`), open/close/reopen/finalize, late window, geofence radius | `docs/DATABASE.md` §Attendance meetings; `discussion_sessions` columns                    |
| Geo / manual / system / offline check-in methods, correction audit                            | `attendance_correction_audits`, `attendance_verification_attempts`, `offline_sync` method |
| Verified class representative (ketua kelas) with evidence + platform-admin decision           | `supabase/migrations/20261029002600_class_verification.sql`, `docs/CLASS_VERIFICATION.md` |
| Leave requests with private evidence, OCR helper, PDF forwarding package                      | `docs/LEAVE_REQUESTS.md`, `leave_requests.idempotency_key`                                |
| Course-scoped content, retake (`mengulang`) scoping, invitations + QR                         | `course_scope`, `20270124000000_retake_course_access_scope.sql`                           |
| Component grades (Tugas/UTS/UAS) + BAP fields                                                 | `20261129000000_course_component_grades.sql`, `bap_topic`                                 |
| Class announcements (as `assignments.content_type = 'class_announcement'`, manager-only)      | `20261031100000_assignment_content_type.sql`                                              |
| SIAKAD/attendance export + Chrome extension with short-lived HMAC tokens                      | `apps/extension`, `/api/attendance/sync` in `README.md`                                   |

**Action for the owner (not done by me, this is a documentation task):** rewrite `STATUS.md`. A stale
"authoritative" status page is itself a strategic risk — it hides five phases of surface area from
every decision about what to cut.

The honest one-line description of today's product: **a class-operations system with an academic
records tail (attendance → grades → BAP → SIAKAD) bolted onto a general-purpose education platform
(public archive, materials, comments, E2EE chat, calendar, exports, two clients).** The second half
is what the mandate says to delete.

---

## 1. Who actually competes, by job

StarsTask does not have one competitor. It has six, and only two of them compete for the job that
decides whether the product survives.

| Job                                                      | Incumbent                                                                                        | How they win                                                                        | Where they are structurally weak                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| "Give the class one place for assignments and materials" | Google Classroom (free with Workspace for Education, already installed on campus)                | Zero procurement, already in every student's Google account, SIS gradebook sync [V] | No attendance object at all; teacher/student roles only [V]                                      |
| "Be the institution's LMS"                               | Canvas, Moodle, Blackboard, Brightspace, Schoology, Teams EDU                                    | Sold to the institution; gradebook, rubrics, quizzes, analytics, LTI ecosystem [V]  | Bought by a committee; optimised for faculty/admin compliance, not for a student's 2-minute task |
| "Record who was present, defensibly"                     | Fingerprint hardware + campus portal; Moodle `mod_attendance`; Canvas Roll Call; Qwickly; Jibble | Already mandated, or free                                                           | No proof of presence, no dispute trail, no absence workflow (detail in §3)                       |
| "Get the numbers into SIAKAD"                            | SIAKAD vendors (e.g. siakad.tech: location/QR presensi, 1-click PDDikti Feeder sync) [V]         | The institution already pays for it                                                 | Institution-owned; a ketua cannot adopt it; reports are the institution's, not the class's       |
| "Coordinate the class day to day"                        | WhatsApp groups, Discord, Trello, Notion, Google Docs                                            | Free, instant, universal, already where everyone is                                 | No roles, no state, no audit, no authority — nothing to be accountable to                        |
| "Find the brief for this course"                         | Google search, WhatsApp forwards, note-sharing sites                                             | Free, and it is where the file already is                                           | Nothing verified, nothing current, nothing attributable                                          |

The Indonesian detail that makes the attendance row the sharpest one: **attendance is not a
convenience feature, it is an examination-eligibility gate.** Universitas Jenderal Soedirman's
official circular states that under _Peraturan Rektor_ No. 35/2023 Art. 27(1), attendance must be at
least **75%**, and students below it **may not sit the final exam**; the circular also requires every
lecturer to record attendance in the campus's _Teraversa_ application [V]. UGM's Faculty of Economics
publishes the same 75% rule and, for online sessions, tells students to use a _Simaster_ QR code **or
a Google Form link circulated by the academic office**, with attendance claims made on a downloadable
PDF form emailed to `perkuliahan.feb@ugm.ac.id` within 14 days [V].

That is the real competitive baseline, and it is beatable: a fingerprint terminal plus a Google Form
plus an emailed PDF plus a paper claim form. Nobody designed that; it accumulated.

---

## 2. Gap table — what they have that we do not

Class column: **TS** = table stakes (a buyer or a student assumes it exists; we must not be _missing_
it, but adding it wins nothing). **DIFF** = a lever, either theirs or ours.

### 2.1 Learning-platform capability

| Capability                                                                      | Who has it                                                     | StarsTask                                                     | Class                                                | Source   |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- | -------- |
| Rubrics visible to students, bulk grading, comment banks                        | Classroom, Canvas (`SpeedGrader`)                              | No                                                            | TS                                                   | [V] [V]  |
| Plagiarism / originality reports against web + book corpus                      | Classroom (40M+ books), Turnitin ecosystem                     | No                                                            | TS                                                   | [V]      |
| Quizzes, question banks, practice sets, auto-graded interactive assignments     | Classroom, Canvas, Schoology                                   | No                                                            | TS                                                   | [V] [S]  |
| Gradebook with weighting + grade categories                                     | All                                                            | Partial: component grades (tugas/uts/uas) + published batches | TS                                                   | [V]      |
| Grade passback to an SIS (PowerSchool, Infinite Campus, Skyward, Follett Aspen) | Classroom                                                      | No (export only; SIAKAD hand-off is attendance, not grades)   | TS                                                   | [V]      |
| Institutional SSO (SAML/OIDC) + verified student identity (NIM allowlist)       | All                                                            | No. NIM is self-declared; documented as a known gap           | TS (blocks institutional deals)                      | [V-repo] |
| LTI 1.3 consumer/provider, 1000+ integration ecosystem                          | Canvas (1000+ tools), Blackboard, Brightspace                  | No                                                            | TS for institutional mode, irrelevant for class mode | [V]      |
| Native mobile apps incl. parent app                                             | Canvas (Student/Teacher/Parent), Classroom                     | Android shell (Capacitor) + PWA; no parent surface            | TS                                                   | [V]      |
| Analytics / event-level data export                                             | Canvas Data, Classroom analytics, Qwickly enterprise reporting | Aggregates only, developer console                            | TS                                                   | [V] [V]  |
| Accessibility conformance (VPAT-style)                                          | Canvas, Blackboard                                             | Accessible patterns in code; no conformance artifact          | TS                                                   | [V]      |
| Course-level announcements to members                                           | All                                                            | Yes (`class_announcement`)                                    | — parity                                             | [V-repo] |
| Offline write for the core action                                               | Jibble (offline clock-in)                                      | Yes, partial (offline outbox, server-time replay)             | — leads slightly                                     | [V]      |
| AI assistance (Gemini in Classroom, Blackboard AI Design Assistant)             | Classroom, Blackboard                                          | No                                                            | DIFF-theirs, low value for our users                 | [V] [V]  |

### 2.2 Attendance, absence and the class officer role

| Capability                                                                         | Who has it                                                                                                                                                  | StarsTask                                                                                 | Class                               | Source       |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------- | ------------ |
| Attendance object attached to a scheduled meeting                                  | Moodle (plugin), Canvas (Roll Call LTI), Qwickly                                                                                                            | Yes, first-class (`Pertemuan N`)                                                          | — ours leads                        | [V] [V]      |
| Student self check-in                                                              | Moodle (self-record + QR), Qwickly modes, siakad.tech (location/QR)                                                                                         | Yes, geo with radius 25–1,000 m                                                           | — parity                            | [V] [V]      |
| Proof of physical presence beyond a code                                           | **Nobody among the LMSes.** Moodle's QR was static, so codes were forwarded; rotation was added later as an option; a third-party plugin rotates every 10 s | Yes: geofence + accuracy + logged failed attempts + manual override requiring attestation | **DIFF (ours)**                     | [V] [S] [V]  |
| Geofenced clock-in as a commodity                                                  | Jibble: free forever, unlimited users, geofencing, GPS, face recognition, offline                                                                           | Yes, but we are not differentiated by geofence alone                                      | DIFF-theirs (commodity)             | [V]          |
| Rotating/one-time code check-in                                                    | Moodle `QR Code Check` (10-second codes), Poll Everywhere (geofenced check-in)                                                                              | No rotating QR                                                                            | **DIFF (theirs) — this is our gap** | [V] [S]      |
| Excused absence with evidence, rewrite of covered rows, never coerced to _present_ | **Nobody**                                                                                                                                                  | Yes (leave requests, evidence bucket, approval → `excused`)                               | **DIFF (ours)**                     | [V-repo]     |
| Forwardable, signed absence package to the lecturer                                | **Nobody.** Today: PDF claim form emailed to an office                                                                                                      | Yes (PDF generated before commit, idempotency key)                                        | **DIFF (ours)**                     | [V] [V-repo] |
| Verified _student officer_ role with class-scoped admin and audit                  | **Nobody.** Classroom has teachers and students only; Canvas/Moodle roles are institution- or teacher-assigned                                              | Yes (evidence → platform-admin decision → `class_admins`, revocable, audited)             | **DIFF (ours)**                     | [V] [V-repo] |
| Attendance recap per student × meeting, with `not_recorded` vs `not_applicable`    | Qwickly reporting (enterprise), SIAKAD                                                                                                                      | Yes                                                                                       | — parity                            | [V] [V-repo] |
| Per-course grade weights (Absensi/Tugas/UTS/UAS), BAP notes per meeting            | No LMS ships the Indonesian BAP artifact                                                                                                                    | Yes                                                                                       | **DIFF (ours), but see cut list**   | [V-repo]     |
| Attendance data lands in the campus system without retyping                        | Nobody (SIAKAD vendors only accept their own clients' input)                                                                                                | Yes: short-lived HMAC token to a browser extension                                        | **DIFF (ours)**                     | [V] [V-repo] |
| Read receipts ("read 18 of 40") for an announcement                                | Nobody in the LMS set; WhatsApp gives 2 ticks per person                                                                                                    | **No.** Listed Pending in `STATUS.md`                                                     | DIFF (open)                         | [V-repo]     |

### 2.3 Communication and coordination (where the real incumbent is)

| Capability                                                                  | Who has it                                                                      | StarsTask                                                                                              | Class                             | Source   |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------- | -------- |
| Instant delivery to everyone, including people who never installed anything | WhatsApp                                                                        | No (web push requires install/opt-in; no email digest yet)                                             | **TS — and our weakest link**     | [V]      |
| End-to-end encrypted 1:1 and group messaging                                | WhatsApp (default, Signal protocol)                                             | Yes (X3DH/ECDH v2, sender keys v2g) — **competing head-on with a free product that already solved it** | DIFF-theirs; do not contest       | [V]      |
| Low-friction group chat with media                                          | WhatsApp, Discord, Teams (free with institution email)                          | Yes                                                                                                    | TS                                | [V]      |
| Boards/cards/docs repurposed for coursework                                 | Trello ($5/user/mo annual), Notion (€9.50/seat/mo, free education plan)         | Partial (assignments, materials)                                                                       | Not a real competitor for our job | [V] [V]  |
| Public, searchable discovery of a course's actual brief                     | **Nobody.** Not an LMS job; search engines and note-sharing sites fill it badly | Yes, with revision history and reader reports                                                          | **DIFF (ours)**                   | [V-repo] |

### 2.4 The informal stack students actually use

This is the incumbent that matters most, and none of it is an LMS. It wins on one property no
vendor can buy: **it is already open on the phone.**

| Tool                            | What it genuinely does well for coursework                                                                                        | Where it breaks                                                                                                                                                                       | Class                                                    | Source                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------- |
| **WhatsApp groups**             | Instant to everyone, no install, no login, E2EE by default with the Signal protocol, media, replies, 2-tick read state per person | No roles, no state, no deadline object, no audit, no export, no authority. A brief buried 400 messages deep is gone. The ketua's "did everyone see it" answer is a guess              | TS to match delivery; **nothing to win by copying chat** | [V]                                               |
| **Google Drive / Docs sharing** | Free with the campus Google account, per-file sharing, co-editing, version history, works on any device                           | No deadline model, no per-class roster, no "who submitted", no attendance, no absence. Permissions are per file, so a class of 40 means 40 shares or one public link nobody can audit | TS for file storage                                      | general — no specific quota or price claimed here |
| **Discord**                     | Free, fast, channels, roles, search, bots                                                                                         | Built for gaming communities; roles are cosmetic, no academic records, students will not put attendance there                                                                         | Not a real competitor                                    | [V] (Nitro pricing: $2.99 / $9.99 per month)      |
| **Notion**                      | Genuinely good at a personal/team "one page per course" system; free education plan; €9.50/seat/month paid                        | A page is not a ledger. Nothing computes a 75% threshold, nothing notifies at 3 h before a deadline, nothing survives a dispute. Someone must maintain it, and that someone graduates | Not a real competitor for the ledger job                 | [V]                                               |
| **Trello**                      | Cheap kanban ($5/user/mo annual) that a study group can actually run                                                              | Same: a board is not a record, and per-seat pricing across 40 students is $2,400/yr for a to-do list                                                                                  | Not a real competitor                                    | [V]                                               |
| **Pen and paper**               | Never fails, never needs a login, accepted by every lecturer                                                                      | The thing StarsTask exists to replace; still the fallback when the app misbehaves                                                                                                     | The real benchmark for FA1                               | [V] (see UGM fingerprint/claim procedure)         |

**The also-rans, and why they are not the fight.** Open edX is a real open-source course platform,
actively maintained (68,995 commits; last commit November 2026) [V] — but it is infrastructure an
institution deploys, has no attendance object, and no Indonesian campus in this research uses it as
a class tool. Schoology is a K-12 LMS under PowerSchool [S]; it is sold to districts, not to a
university class. Quipper School and Ruangguru's Ruangkelas are free Indonesian platforms aimed at
schools: Ruangkelas' own feature list includes creating an attendance list (_Daftar Hadir_),
assignments, materials, class group chat and grade analysis [S] — that is the closest functional
overlap in the local market, and both pages were blocked to automated access, so treat the claims as
directional. Neither models a class officer, a 75% gate, a dispute trail, or a SIAKAD hand-off.

The strategic read: **the informal stack owns delivery, the LMS owns the institution, the SIAKAD
vendor owns the official record, and nobody owns the class ledger.** That is the only unoccupied
ground in this market, and it happens to be exactly where the 75% rule bites.

---

## 3. What StarsTask already has that they lack, or do badly

Being honest here matters more than being generous. Five things are genuinely ours, and three of
them are hard for an incumbent to copy even if they wanted to.

1. **The ketua kelas is a first-class operator, not a student with extra clicks.** In every LMS the
   only roles are teacher-side and student-side; Classroom documents exactly Teachers and Students
   [V]. StarsTask models a _verified_ representative: a claim, private evidence, a platform-admin
   decision, a class-scoped `class_admins` row, revocation, and an audit entry — and the declaration
   alone grants nothing [V-repo]. An incumbent cannot add this without breaking its own permission
   model, and its buyer (central IT) has no reason to grant a student admin rights.
2. **Attendance with a defensible exception trail.** Moodle's attendance is a plugin whose original
   QR code was static and therefore shareable, with rotation added later as a setting [S] [V];
   MoodleCloud cannot install plugins at all [V]; Canvas's native tool is an instructor roster-tick
   [V]. StarsTask records method (`geo`/`manual`/`system`/`offline_sync`), distance, accuracy, failed
   verification attempts, a reason plus attestation for manual overrides, and an append-only
   correction audit [V-repo]. That is the difference between "a number" and "a number that survives
   the conversation in week 14".
3. **The absence packet.** No competitor has a leave object. The current process at a top-tier
   Indonesian faculty is a PDF form emailed to an office within 14 days [V]. Ours is: photo evidence
   → dates → submit → ketua approval rewrites the covered rows to `excused` → PDF package forwarded,
   generated before the commit so a failure cannot leave a half-state [V-repo].
4. **The SIAKAD hand-off instead of a SIAKAD replacement.** A browser extension consuming
   short-lived HMAC tokens moves a meeting roster into the campus system without anyone's password
   [V-repo]. SIAKAD vendors sell location/QR presensi and 1-click PDDikti Feeder sync, but only to
   the institution [V] — so the class never owns the data it generated.
5. **Retake (`mengulang`) scoping and Asia/Jakarta correctness.** Per-course invitation scope so a
   retake student sees only their enrolled courses, and a fixed +07:00 offset with `timestamptz`
   storage. Both are small, both are the kind of thing an LMS makes you pay a consultant for.

Three honest weaknesses, stated plainly:

- **We are slower than WhatsApp.** Push requires an installed PWA or the Android app, and there is
  no email digest yet (Pending in `STATUS.md`) [V-repo]. For a same-day schedule change, the class
  will still use WhatsApp. Any claim that we "replace" WhatsApp is false until delivery is at parity.
- **We cannot replace a course's LMS.** No quizzes, no rubrics, no originality check, no grade
  passback. If a lecturer must grade 120 submissions with a rubric, they will use Canvas or
  Classroom, full stop.
- **Identity is self-declared.** NIM has no proof and there is no institutional SSO [V-repo]. That is
  acceptable for a class-led pilot and disqualifying for an institutional sale.

---

## 4. Three focus areas where fewer features can be 1000x better

The rule applied when choosing these: _the job must be one the incumbents cannot do well for
structural reasons, not for effort reasons._ Effort gaps close; structural gaps do not.

The measured baselines do not exist yet — the pilot has not run (`PILOT_MEASUREMENT.md` says so
explicitly). Every target below is a **proposal to be baselined during the pilot**, with a stated
falsifier. That is deliberate: a target with no baseline is marketing.

---

### FA1 — Attendance that survives a dispute

**The job.** Turn a 40-person meeting into a per-student record that (a) reflects who was physically
in the room, (b) can be defended eight weeks later when a student is told they are below 75%, and
(c) reaches SIAKAD without one retyped cell.

**Why incumbents cannot do it well.**

- Google Classroom has no attendance object. The only attendance Google ships is Google Meet's, it
  is available on paid editions (Education Plus / Teaching and Learning Upgrade), it covers online
  meetings only, and Google warns that the data is retained only briefly [V].
- Canvas's native tool is an instructor-facing roster tick; the community's own threads describe it
  as dated and missing custom status sets, which is why third parties (Qwickly, Poll Everywhere)
  exist as LTIs [V] [S].
- Moodle's `mod_attendance` is a free plugin with 24,309 installations and is capable — but its QR
  code started life static, which is exactly the failure mode Indonesian campuses have
  ("titip absen"); rotation arrived as an option, and a marketplace plugin now rotates every 10 s
  [V] [S] [V]. MoodleCloud, the only way a class could adopt Moodle without an administrator,
  forbids plugin installation entirely [V].
- Qwickly is built for institutional regulatory reporting and faculty workflows; its published
  modes are instructor-recorded, with unlimited custom statuses, automatic grading and data feeds
  [V].
- The HR tools prove the mechanic is a commodity: Jibble gives geofencing, GPS, face recognition and
  offline clock-in away free, unlimited users [V]. Geofencing alone is not a moat. The moat is the
  _academic ledger_ around it: the 75% gate, the excuse rewrite, the dispute trail, the BAP, SIAKAD.

**What "1000x" concretely means.**

| #   | Measure                                                   | Target                                                                        | Falsifier (change the strategy)                                                       |
| --- | --------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| M1  | Class time consumed to record a 40-student meeting, p95   | ≤ 90 s, zero queueing                                                         | > 4 min → the model is wrong for this campus                                          |
| M2  | First-attempt check-in success                            | ≥ 95%                                                                         | < 85% → geofence is the wrong primitive here; switch to rotating QR + supervisor scan |
| M3  | Manual corrections per 40 student-meetings, steady state  | ≤ 1                                                                           | > 3 → the exception path is the product, not the check-in                             |
| M4  | From "meeting closed" to "SIAKAD has the rows"            | ≤ 2 minutes, 1 action, **0 retyped cells**                                    | Any retyping → the extension is theatre                                               |
| M5  | Dispute resolution (student claim → decision → audit row) | ≤ 2 taps each side, median ≤ 24 h, 100% of changes carry reason + attestation | Any change without an audit row → stop shipping                                       |
| M6  | Duplicate check-ins / second-device check-ins per meeting | 0 by constraint                                                               | any > 0 → fraud model failed                                                          |
| M7  | Coordinates retained after the retention window           | 0 rows                                                                        | any > 0 → UU PDP exposure                                                             |

**Engineering implications (concrete).**

- _Per-course attendance policy, snapshotted._ `class_subjects` gets `attendance_mode`
  (`geo` | `rotating_qr` | `geo_and_qr` | `manual`) and default radius/late window; the meeting
  creation function **copies** the policy onto the `discussion_sessions` row so a later course
  setting change cannot retroactively alter a finalized meeting. Same reasoning already applied to
  the geo-fields check.
- _Rotating QR needs a time-bucket function, not a column._ `attendance_qr_code(p_meeting_id)`
  `SECURITY DEFINER`, manager-only, returns `HMAC(meeting_secret, meeting_id || floor(now/10s))`.
  Validation inside `check_in_attendance_meeting` accepts ±1 bucket. The secret must never be
  readable by `authenticated`: no client grant, and the column stays out of the PostgREST surface —
  the same discipline already applied to `checkin_latitude`/`checkin_longitude`, where a stray
  `select` returns `42501` for the whole query.
- _Accuracy gate, not just distance._ Reject when `coords.accuracy > radius/2` with an explicit
  message. The Geolocation API reports accuracy in metres and requires a user permission prompt
  [V]; a 150 m radius on a multi-storey Jakarta campus accepts a position from the building next
  door, and silently accepting it is how a product loses an argument in week 14. Default should move
  to 30–50 m for indoor meetings.
- _Device binding._ `attendance_device_keys (user_id, device_key_hash, first_seen_at, revoked_at)`,
  written only by definer functions; one device per student per meeting by default. Prevents one
  handset checking in a row of twenty.
- _Claims as first-class rows, not support email._ `attendance_claims (meeting_id, user_id,
claimed_at, reason, status, decided_by, decided_at)` with a 14-day window — matching the window
  UGM publishes for its own claim procedure [V]. RLS: a student selects only their own claims; the
  ketua selects claims for their class; the aggregate mapper returns counts.
- _Export idempotency._ `attendance_export_batches (class_id, subject_id, meeting_ids, idempotency_key
UNIQUE, pushed_at)` so a double-click cannot insert two rows per student in SIAKAD. The pattern
  already exists on `leave_requests.idempotency_key`.
- _Indexes._ `discussion_sessions (class_id, subject_id, meeting_date)` and
  `discussion_session_checkins (session_id, status)` are the two plans this surface runs on; verify
  with `EXPLAIN` before the pilot, not after.

---

### FA2 — The ketua's three minutes

**The job.** Every day, a volunteer class officer needs to answer: what changed, who is missing, what
needs my decision, and what do I have to tell 40 people — and then prove they did it, without opening
WhatsApp or five browser tabs.

**Already built — do not rebuild it.** `/dashboard/actions` and `getClassActionCenter()` exist, with
one grouped RPC (`get_class_task_counts`) returning per-class counts (pending submissions, pending
leave, today's sessions, open reports) in a single round trip, re-checking class administration
inside the function. That is the _read_ half, and it is good work. What does not exist is the
_decision_ half: the surface is tabs of lists plus counts, not one ordered queue of items each
carrying the single mutation that resolves it, and there are no read receipts at all. The work below
is therefore a reshaping, not a new subsystem.

**Why incumbents cannot do it well.** No learning platform has a student officer. Classroom's
documented actors are Teachers and Students, with administrators above them [V]; developer docs
confirm the same role set [V]. Canvas and Moodle have roles, but they are assigned by the institution
or the teacher, are not scoped to "this class, this semester, this student", and carry no evidence
trail. WhatsApp has roles only in the sense that one person is the group admin — no state, no queue,
no audit, no handover. The incumbents' buyer is central IT; the ketua is not their customer, so the
ketua's day will never be optimised by them.

**What "1000x" concretely means.**

| #   | Measure                                                     | Target                                                                                                        |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| M1  | Daily open-decision queue read                              | one screen, one round trip, p95 ≤ 300 ms server time, ≤ 1.5 s first meaningful paint on a 3G-class connection |
| M2  | Median pending item resolved                                | ≤ 2 taps (approve / reject-with-reason / remind)                                                              |
| M3  | Announcement read coverage                                  | a single number (`18/40`) in ≤ 1 tap, never a list of names                                                   |
| M4  | Days ending with an empty queue                             | ≥ 90% during the pilot                                                                                        |
| M5  | Handover to a new ketua                                     | ≤ 5 minutes, with the old officer's audit trail intact                                                        |
| M6  | Tasks that still fall back to WhatsApp (exit survey, top 5) | 0 by end of pilot; if > 0, that task is not solved                                                            |

**Engineering implications.**

- _From counts to an item queue._ Extend today's grouped-count RPC into
  `class_action_queue(p_class_id, p_cursor, p_limit)` returning one row per pending item: `kind`
  (`submission_pending`, `absence_request`, `meeting_unfinalized`, `claim_open`, `report_open`),
  `entity_id`, `due_at`, `deep_link`, `resolve_rpc`. Keep the existing counts endpoint for the
  dashboard badge; the queue is what the ketua actually works through. Cursor pagination, stable
  ordering by `(due_at, id)`, one round trip.
- _Read receipts are a new table, not a counter._ `class_announcement_reads (assignment_id, user_id,
read_at)`, PK `(assignment_id, user_id)`, written by a definer RPC when the member opens the item.
  The ketua reads only `announcement_read_summary(p_assignment_id)` → `(read_count, member_count)`.
  **Do not** grant the ketua `select` on the rows: an officer who can see "who has not read" will
  screenshot it into the group chat, and that is a privacy incident in a product whose whole pitch is
  that it does not leak students.
- _Partial indexes for the queue._ `assignments (class_id, status) WHERE status = 'pending_review'`,
  `leave_requests (class_id, status) WHERE status = 'submitted'`,
  `discussion_sessions (class_id, attendance_closed_at) WHERE attendance_finalized_at IS NULL`.
- _Per-class notification fan-out is the cost centre._ Reuse `notification_events` (durable) so an
  officer action reaches members without push; push stays a delivery detail. Prefer one fan-out per
  action over per-member webhook calls.
- _Capacity check._ One announcement to a 200-member class produces 200 rows; debounce and insert in
  a single statement, or the p95 in M1 dies the first time a ketua posts at 07:55.

---

### FA3 — The absence packet, end to end

**The job.** A student is sick. The absence must stop counting against the 75% gate, and the ketua
must hand the lecturer a package the lecturer accepts without asking for anything else. Today this
costs a photo in a DM, a printed letter, a walk to an office, and a PDF claim form emailed within 14
days [V]. Nobody signs anything; nobody knows whether the lecturer read it.

**Why incumbents cannot do it well.** No LMS models leave-with-evidence — it is an administrative
artefact of the institution, not of a course. SIAKAD vendors could, but their attendance module is
owned by the institution [V], and the ketua has no account there. So the packet stays on paper, and
the dispute stays unwinnable.

**What "1000x" concretely means.**

| #   | Measure                               | Target                                                                        |
| --- | ------------------------------------- | ----------------------------------------------------------------------------- |
| M1  | Student submits a complete request    | 3 taps (evidence → dates → submit), ≤ 60 s                                    |
| M2  | Ketua forwards                        | 1 tap; PDF already exists before the state change                             |
| M3  | Lecturer opens the packet             | 0 logins — signed, expiring link                                              |
| M4  | Median submit → forwarded             | < 8 h (baseline: "whenever the ketua meets the lecturer")                     |
| M5  | First-time acceptance by the lecturer | ≥ 95% (no follow-up question)                                                 |
| M6  | Prints required                       | 0                                                                             |
| M7  | Attendance rows touched by approval   | only `absent`/missing → `excused`; **never** `present` (already an invariant) |

**Engineering implications.**

- _Lecturer acknowledgement as a signed link with no account._ Reuse the pattern already proven for
  Drive submissions (`/d/[token]`, 30-day revocable). Add `absence_packet_tokens (token_hash,
request_id, expires_at, revoked_at, opened_at)`; `opened_at` is the acknowledgement, recorded as a
  row, not a status string. This closes the only hole left in FA3: "forwarded" currently means
  "generated", and the model says so honestly — but the lecturer's receipt is what makes the record
  authoritative.
- _Idempotency stays._ Generation before commit already prevents a half-forwarded row; keep the
  unique `idempotency_key` so a retry cannot double-package.
- _Evidence privacy._ Bucket stays private, keys embed owner + request, previews use 5-minute signed
  URLs. If OCR stays, it stays a suggestion that a human confirms — a wrong extraction that is
  silently accepted is worse than typing two fields.

---

### Why these three and not others

They share one spine: **class + attendance ledger + ketua authority + SIAKAD boundary.** Every
improvement compounds; nothing needs a second product. They are also the only three where the
incumbent's _business model_ is the obstacle: an LMS is sold to a committee that has no interest in
giving a student admin rights, no visibility into the 75% dispute, and no incentive to make the
ketua faster. That is a moat made of incentives, which is the only kind that holds.

---

## 5. The cut list

The mandate is "less feature but 1000x much better". StarsTask currently ships roughly sixty
capabilities across two clients. This list is ordered by how much engineering surface each cut
returns per unit of user value lost.

### 5.1 Cut now (shipped, and hurting)

| #   | Cut                                                                                                                | Why                                                                                                                                                                                                                                                                                               | Replace with                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **E2EE DM and group messaging** (X3DH/ECDH v2, group sender keys v2g, encrypted media, key backup, block controls) | You are fighting a free, instant, already-installed product that has E2EE by default with the Signal protocol [V]. You cannot win on delivery or ubiquity, and the cryptographic surface (multi-device, key backup, block lists) is the largest single support and privacy liability in the repo. | The existing class announcement channel + a "share to WhatsApp" deep link (already built for briefs) + read receipts (new, cheap, and it is the ketua's actual job) |
| 2   | **Sandboxed HTML course materials**                                                                                | An XSS surface you maintain forever, to render something a PDF already renders.                                                                                                                                                                                                                   | Markdown + PDF/image materials only                                                                                                                                 |
| 3   | **Emoji reactions and threaded comments on materials**                                                             | Chat features, commoditised by the incumbent that owns chat.                                                                                                                                                                                                                                      | One comment thread per assignment (Q&A has a reason to exist; reactions do not)                                                                                     |
| 4   | **Google Calendar one-way sync**                                                                                   | `ARCHITECTURE.md` §15 documents the defect honestly: Google-side edits are overwritten on the next sync and deletions are recreated. Shipping a known data-loss path is worse than not shipping.                                                                                                  | The existing ICS feed + `/schedule` view                                                                                                                            |
| 5   | **OCR of leave evidence**                                                                                          | It never decides anything, it is best-effort and non-blocking, and mis-extraction on an Indonesian clinic letter is likely. It is a demo, not a feature.                                                                                                                                          | Magic-byte validation + two typed fields                                                                                                                            |
| 6   | **Web offline check-in outbox** — fix or cut                                                                       | Per `OFFLINE_ATTENDANCE.md`, server time wins, so a 07:00 capture synced at 09:30 becomes `late` or `checkin_closed`. A feature that silently converts presence into absence is worse than absence.                                                                                               | Either warn **before** the tap ("this will be recorded as late") or drop web offline and keep the native path, which has a captured-time trust model                |
| 7   | **Multi-provider storage (Supabase + B2 + R2) and the async QStash export worker**                                 | Three storage code paths and a queue to keep an export off the request path.                                                                                                                                                                                                                      | One storage provider; synchronous export under a row cap with a clear "we will email it" state above the cap                                                        |
| 8   | **KRS import (PDF/screenshot parsing)**                                                                            | A demo that becomes a support queue the first time a screenshot is skewed. Class creation is not the bottleneck; the ketua inviting 40 people is.                                                                                                                                                 | Invitation links + QR (already built)                                                                                                                               |

### 5.2 Freeze, do not delete (the data has value; the feature does not)

| #   | Freeze                                                                          | Why                                                                                                                                                                                                                 | Unfreeze condition                                                                                   |
| --- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 9   | **Grade computation** (`course_component_grades`, weighting, published batches) | Computing a final grade that never reaches SIAKAD creates a third source of truth — the worst possible outcome in a domain with appeals. It also drags you into rubric/gradebook competition you will lose [V] [V]. | When there is a **grade** hand-off to SIAKAD, not just attendance. Then the grades are worth keeping |
| 10  | **BAP fields** (`bap_topic`, `bap_notes`)                                       | Keep. This is institutionally mandated paperwork no LMS produces, and it is two columns. But do not grow it into a lecture-notes product.                                                                           | —                                                                                                    |

### 5.3 Never build (looks attractive, is a trap)

| Trap                                                            | Why it is a trap                                                                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quizzes / question banks / assessment authoring                 | Table stakes for LMS buyers [V], table stakes you cannot win, and evidence that your users need it is absent — submission is file-based                                   |
| Plagiarism / originality checking                               | Classroom ships originality reports against 40M+ books [V]; the real market is Turnitin. Expensive, legally fiddly, zero differentiation                                  |
| Rubrics + SpeedGrader-style grading UI                          | This is the faculty-side arms race. Losing it costs you nothing you were going to win [V]                                                                                 |
| Parent/guardian portal                                          | Canvas and Classroom both ship it [V]; the buyer is K-12, not a university class                                                                                          |
| SCORM/xAPI/LTI authoring                                        | Enterprise LMS checklist. Nobody in your wedge asks for it                                                                                                                |
| ChatGPT-style AI features                                       | Classroom ships Gemini in Classroom and Blackboard ships AI in the core [V] [V]. Matching a free bundled AI is a cost centre, not a feature                               |
| Email/password auth, extra OAuth providers, native iOS          | Surface for no gain. The PRD already lists these as non-goals; hold that line                                                                                             |
| A public "marketplace" of assignments with ratings and comments | Turns the archive into a moderation liability and an academic-integrity story you do not want. Keep it a searchable, reportable archive                                   |
| Institutional SSO, analytics dashboards, SLA, VPAT — _for now_  | These are table stakes **for an institutional sale**, not for a class-led pilot. Building them before the class motion works is how you spend a year on procurement decks |

### 5.4 One structural cut worth arguing in the open

**Two clients (Next.js web + Capacitor Android) is the most expensive decision in the repo.** It
doubles every check-in bug, every geo fix and every release. The defensible split: **native owns
presence and proof (offline queue, background location, device key); web owns everything read and
administrative, plus manual/QR check-in.** That is one behaviour defined once, not two clients
racing. If the owner prefers one client, keep the web app and the QR path, and accept that offline
check-in leaves the product — which is a coherent, cheaper position than the current split.

---

## 6. Pricing and go-to-market reality

### What the market actually pays

| Product                             | Published price                                                                                                                   | Per-student-year equivalent | Source  |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------- |
| MoodleCloud Starter                 | $160 USD/yr, 50 users                                                                                                             | $3.20                       | [V]     |
| MoodleCloud Medium                  | $1,130 USD/yr, 500 users                                                                                                          | $2.26                       | [V]     |
| MoodleCloud Standard                | $1,990 USD/yr, 750 users                                                                                                          | $2.65                       | [V]     |
| Google Workspace for Education Plus | $5–6 USD/user/yr (suggested MSRP)                                                                                                 | $5–6                        | [V]     |
| Google Teaching & Learning add-on   | $48–60 USD/user/yr                                                                                                                | $48–60                      | [V]     |
| Canvas                              | No public per-user rate; priced on active users, implementation, add-ons, contract term; 3–5 year terms reportedly 15–30% cheaper | Not published               | [V] [S] |
| D2L Brightspace                     | Quote only; factors are FTE/user count, features, timeline, services, integrations                                                | Not published               | [V]     |
| Blackboard Learn                    | No list price on the product page                                                                                                 | Not published               | [V]     |
| Jibble                              | Free forever, unlimited users (geofencing, GPS, face recognition, offline)                                                        | ~$0                         | [V]     |
| Trello                              | $5 / $10 / $17.50 per user/month, annual                                                                                          | $60+ per user/yr            | [V]     |
| Notion                              | Free / €9.50 / €19.50 per seat/month; free education plan                                                                         | €114+ per user/yr           | [V]     |

MoodleCloud's own page adds two constraints that matter more than the price: **no plugin
installation** and **28-day trial only, no permanent free tier** [V].

### What this implies

1. **The per-seat LMS motion is closed to a small team.** A 3,000-student faculty at $5/student/year
   is $15k/yr of revenue for a product that must also carry support, uptime and security. Canvas and
   Brightspace win those deals on procurement relationships, not features. Do not enter.
2. **Per-seat productivity pricing is 10–40x the education per-seat price** ($60–114/user/yr for
   Trello/Notion vs $2.65–6/student/yr for the LMS). Students will not pay it and institutions will
   not pay it for a tool they classify as "the LMS".
3. **Therefore: price per class per semester, sold to the class or the study programme, not per
   seat.** One buyer (the ketua, the prodi's operational budget, or the lecturer's teaching budget),
   no procurement committee, no SSO requirement, no VPAT. The anchor is not Moodle; the anchor is
   what the class already spends on photocopied attendance sheets, printed absence letters, and the
   ketua's hours. That number is **UNVERIFIED** in rupiah and must be measured in the pilot — ask
   three ketua what they spend per semester on printing and on their own time.
4. **Which features matter follows directly.** Features that survive this pricing are the ones that
   save the _class officer's_ hours and reduce the _lecturer's_ compliance risk: attendance
   truth, dispute handling, the absence packet, the SIAKAD hand-off, read receipts. Features that
   die are the ones a committee evaluates: quizzes, rubrics, analytics, AI, plagiarism. This is the
   same list as §5, arrived at from the price side.
5. **Two-step go-to-market.** Step one: class-led adoption (ketua + lecturer, near-free, no
   institution). Step two: institutional validation, only after the SIAKAD hand-off is proven in
   production — because that is the one artefact an institution cannot generate for itself, and it
   is the only credible reason for a campus to pay at scale. Selling to institutions before that is
   selling a student tool to a buyer who already has one.

---

## 7. The single biggest strategic risk

**StarsTask is becoming a third source of attendance truth in a domain where attendance decides
whether a student may sit an examination.**

The rule is not advisory. UNSOED's circular cites _Peraturan Rektor_ 35/2023 Art. 27(1): a minimum
of 75% attendance, students below it barred from the final exam, with the campus application
(_Teraversa_) as the basis and every lecturer required to use it [V]. UGM publishes the same 75%
threshold and routes disputes through a downloadable claim form emailed to an academic office within
14 days [V]. When our number and SIAKAD's number disagree, the consequence is a person's semester.

The risk is not a bug. It is the position we have chosen: we hold a record the institution did not
authorise, produced by a volunteer officer the institution does not recognise, in a workflow the
institution has never audited. That is fine while everything agrees. The first time it does not — one
geofence rejection on a bad GPS fix, one offline capture that replays as `checkin_closed`, one
"approved" absence that the lecturer never saw — the ketua carries the blame, the class reverts to
WhatsApp and a shared spreadsheet, and the product's best users become its loudest warning.

Two things follow, and both are cheap now and expensive later:

1. **Never claim authority; always show the chain.** Every attendance number and every absence must
   display who produced it, by what method, who confirmed it, and whether it has reached SIAKAD. The
   product should be visibly a _draft of record_ until the lecturer or the campus system confirms
   it. `attendance_verification_attempts`, `attendance_correction_audits` and the forwarding history
   already give us the raw material; surfacing it is UI work, not schema work.
2. **Make the lecturer's acknowledgement a record, not a courtesy.** The signed, no-login packet link
   in FA3 is the difference between "we think he knows" and "he opened it at 14:02 on 3 March". That
   single row is what converts an unsanctioned shadow record into evidence an institution can accept
   — and it is the only path from a class-led product to an institutional contract.

If I had to name the failure mode in one sentence: **we will lose not by being wrong, but by being
right in a system nobody authorised.**

---

## Appendix A — Primary sources opened

Vendors: Google, Instructure, Moodle, Anthology, D2L, Microsoft, PowerSchool, Notion, Trello,
Jibble, Qwickly, Vendr. Institutions and regulators: UGM, UNSOED, PDDikti/Kemdiktisaintek,
siakad.tech. Reference: MDN, DataReportal.

1. Google Classroom — product page: <https://edu.google.com/intl/ALL_us/workspace-for-education/classroom/>
2. Google Classroom — "About Classroom" (documented actors: Teachers, Students):
   <https://support.google.com/edu/classroom/answer/6020279?hl=en>
3. Google — Workspace for Education pricing and licensing (Education Plus $5–6, T&L $48–60,
   flexible $4.80–6/user/month):
   <https://knowledge.workspace.google.com/admin/getting-started/editions/google-workspace-for-education-pricing-and-licensing>
4. Google — "Track attendance & view Live stream report" (Meet attendance; Education Plus / T&L
   only; retained briefly): <https://support.google.com/edu/classroom/answer/10090454?hl=en>
5. Canvas LMS product page (SpeedGrader, Gradebook, Blueprint, Canvas Data, three mobile apps,
   1000+ integrations, "#1 LMS in North America"):
   <https://www.instructure.com/higher-education/products/canvas/canvas-lms>
6. Vendr — Canvas pricing (Instructure does not publish fixed per-user rates; pricing components;
   3–5 year discounts): <https://www.vendr.com/marketplace/canvas>
7. MoodleCloud — Standard plans ($160/50 users … $1,990/750 users; no plugin installs; 28-day
   trial): <https://www.moodlecloud.com/standard-plans/>
8. Moodle plugins — Attendance (`mod_attendance`, free, 24,309 installations, self-recording,
   QR): <https://moodle.org/plugins/mod_attendance>
9. Moodle Marketplace — QR Code Check (rotating 10-second codes):
   <https://marketplace.moodle.com/plugins/mod_qrcodecheck>
10. Google Summer of Code report on the Moodle attendance plugin (original QR was static):
    <https://gist.github.com/maksudr/61cabe45df7316e7eca3c825a0cf4299>
11. Anthology — Blackboard LMS (70+ countries, AI in the core):
    <https://www.anthology.com/products/teaching-and-learning/learning-effectiveness/blackboard-learn>
12. D2L — Brightspace pricing (quote only; FTE, features, timeline, services, integrations):
    <https://www.d2l.com/contact-sales/pricing/>
13. Microsoft — Teams for Education (free with a valid, active institution email address):
    <https://www.microsoft.com/en-us/education/products/teams>
14. Qwickly Attendance (LTI for Canvas/Blackboard/Brightspace; three tiers; unlimited custom
    statuses; automatic grading; enterprise reporting and data feeds):
    <https://www.goqwickly.com/attendance/>
15. Jibble pricing/features (free forever, unlimited users, geofencing, GPS, face recognition,
    offline): <https://www.jibble.io/pricing>
16. Notion pricing (Free / €9.50 / €19.50 per seat/month): <https://www.notion.com/pricing>
17. Notion for Education: <https://www.notion.com/product/notion-for-education>
18. Trello pricing ($5 / $10 / $17.50 per user/month, annual): <https://trello.com/pricing>
19. WhatsApp privacy (end-to-end encryption by default): <https://www.whatsapp.com/privacy>
20. MDN — Geolocation API (permission prompt; secure context; accuracy semantics):
    <https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API>
21. UGM Faculty of Economics — attendance rules (fingerprint ±15 min; online via _Simaster_ QR or a
    Google Form link circulated by the academic office; PDF claim form within 14 days):
    <https://feb.ugm.ac.id/id/pendidikan/program-studi/program-sarjana/957-perkuliahan>
22. UNSOED — official circular, 75% attendance rule (Peraturan Rektor 35/2023 Art. 27(1)), bar on
    sitting the final exam, _Teraversa_ as the basis, lecturers required to use it:
    <https://faperta.unsoed.ac.id/wp-content/uploads/2025/01/Surat-Edaran-Presensi-Kehadiran-75-Persen-Semester-Gasal-2024-2025.pdf>
23. siakad.tech — commercial SIAKAD (location/QR presensi, dynamic grade formulas, KRS, 1-click
    PDDikti Feeder sync, virtual-account payments): <https://siakad.tech/>
24. PDDikti — public statistics portal: <https://pddikti.kemdiktisaintek.go.id/statistik>
25. Kemdiktisaintek — _Statistik Pendidikan Tinggi 2025_ (methodology: PDDikti via Neo Feeder):
    <https://lldikti16.kemdiktisaintek.go.id/wp-content/uploads/2026/06/BUKU-STATISTIK-PENDIDIKAN-TINGGI-2025-REV-JUNI-202_260619_154442.pdf>
26. DataReportal — Digital 2025: Indonesia (headline connectivity figures):
    <https://datareportal.com/reports/digital-2025-indonesia>
27. Open edX platform repository (open source, active — 68,995 commits, last commit Nov 2026):
    <https://github.com/openedx/edx-platform>
28. Discord Nitro pricing (free tier plus $2.99 / $9.99 per month): <https://discord.com/nitro>

## Appendix B — Claims I could NOT verify (do not repeat as fact)

| Claim                                                                                                                              | Status                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A specific WhatsApp penetration percentage in Indonesia                                                                            | UNVERIFIED. DataReportal's page opened but the per-platform table did not render in the extract; do not quote "92%" or similar from blogs                                                                                                                                                                                          |
| Number of active higher-education students in Indonesia                                                                            | UNVERIFIED. The PDDikti portal is JS-rendered and the 390-page statistics PDF extract stopped at front matter                                                                                                                                                                                                                      |
| UNPAM student count (~102,000)                                                                                                     | UNVERIFIED. The Tempo and GARANEWS pages that carry the rector's figure were blocked to automated access                                                                                                                                                                                                                           |
| Canvas / Blackboard / Brightspace actual per-student prices                                                                        | NOT PUBLISHED by the vendors [V]. Any $/student figure circulating is a buyer-reported estimate                                                                                                                                                                                                                                    |
| Schoology pricing and feature list                                                                                                 | Page blocked. Described above only at the level supported by search snippets [S]                                                                                                                                                                                                                                                   |
| Open edX capability detail                                                                                                         | Partly verified: the repository is open source and active [V]. Its feature list is **not** verified — `openedx.org` was blocked — so the only claim made above is that it is an actively maintained open-source course platform with no attendance object in the class-led sense, and that it is not the competitor in this market |
| Ruangguru Ruangkelas (free; includes _Daftar Hadir_, assignments, materials, group chat, grade analysis) and Quipper School (free) | [S] — product pages blocked to automated access; claims come from search-index snippets of `ruangguru.com/ruangkelas` and `quipper.com/id/school`                                                                                                                                                                                  |
| Poll Everywhere geofenced check-in                                                                                                 | [S] — snippet only                                                                                                                                                                                                                                                                                                                 |
| Canvas community characterisation of Roll Call as dated / missing custom status sets                                               | [S] — forum snippet only                                                                                                                                                                                                                                                                                                           |
| Any competitor's actual contract value in Indonesia                                                                                | UNVERIFIED. Nobody publishes it; it must be obtained from a real procurement conversation                                                                                                                                                                                                                                          |

## Appendix C — Assumptions I made, stated so they can be attacked

- "1000x better" is treated as **two orders of magnitude on a measured completion metric**, not
  literally 1000x. Every target in §4 is paired with a falsifier for that reason.
- Baseline numbers for the three focus areas do not exist yet (`PILOT_MEASUREMENT.md`: no pilot has
  run, no product analytics exist). The targets are therefore proposals, and the first pilot week
  must produce the baselines before anyone quotes an improvement.
- The gap table assumes the current buyer hypothesis is _class-led adoption_, not institutional
  procurement. If the owner decides to sell to institutions, the "table-stakes we must not break"
  list grows by SSO, analytics, SLA, VPAT and LTI — and the cut list in §5 becomes harder to defend.
