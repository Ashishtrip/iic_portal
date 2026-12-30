FEATURE REQUEST: project activity, GitHub monitoring, contribution tracking, mentor check-ins and project health for the IIC Innovation and IPR Portal. Build this on top of the existing code (policy layer, programmes, categories SOFTWARE | HARDWARE | THESIS_WHITE_PAPER, verticals STARTUP | INNOVATION | IPR | RD, IP Hold, audit chain, idempotency). Do not rewrite existing modules, do not style UI (my Stitch screens stay), and keep all logic in core/ behind interfaces with in-memory and Firebase adapters. Where this prompt conflicts with earlier ones, this one wins.

# 1. GOAL
Innovation heads, vertical leads and mentors must be able to see, without opening every project, whether a team is actually working, who is contributing, whether mentors are reviewing, and which projects need attention. Today the portal stores only a repository link, so Git activity is invisible, nothing shows individual contribution, mentor review is unstructured, hardware and thesis projects have no activity signal besides uploads, and heads only get counts and lists. Fix all five.

# 2. PRINCIPLES (enforce in code and copy)
1. SIGNALS, NOT SCORES. Commit counts and activity are weak proxies. Never auto-grade or rank students. Show context, trends and advisory flags; a human decides.
2. METADATA ONLY. For Git, store and display counts, dates and author identities. NEVER store or display commit messages, diffs, file names, file contents or branch names beyond a count, because they can leak unpublished inventions. Discard everything else from API responses immediately.
3. SAME PRIVACY MODEL. Every new data type goes through the existing policy layer and scope filters (programme, vertical, category, project). Monitors see aggregates for their scope; mentors and team members see their own projects in full detail; IPR draft content stays behind explicit grants as before.
4. ONE EVENT STREAM. Portal actions and GitHub activity are normalised into one `ActivityEvent` stream that feeds the activity feed, health status and contribution summary.
5. EXPLAINABLE. Every health status stores the reasons that produced it.

# 3. UNIFIED ACTIVITY EVENTS
`ActivityEvent { id, instituteId, projectId, source: PORTAL | GITHUB, type, actorUserId?, externalActor?, occurredAt, meta (small, non-sensitive JSON), createdAt }`. Insert-only (repositories reject update and delete).
Types:
- PORTAL: FILE_VERSION_ADDED, FILE_RESTORED, COMMENT_ADDED, MILESTONE_CREATED, MILESTONE_COMPLETED, MILESTONE_REVIEWED, MEMBER_ADDED, MEMBER_REMOVED, STATUS_CHANGED, CHECKIN_COMPLETED, DRAFT_SAVED, DRAFT_SUBMITTED, BOM_UPDATED, TEST_RESULT_UPLOADED, PROTOTYPE_STAGE_CHANGED, SUPERVISOR_FEEDBACK_ADDED, SIMILARITY_REPORT_ADDED.
- GITHUB: COMMITS_PUSHED (count), PR_OPENED, PR_MERGED, RELEASE_PUBLISHED, ISSUE_OPENED, ISSUE_CLOSED. `meta` holds only counts and timestamps.
Every existing service that changes project state must emit its event inside the same transaction as its audit event. Back-fill events from existing seed data. The activity feed (A9) reads this stream and respects visibility: monitors see event type counts and timestamps only; team and mentors see the detail.

# 4. GITHUB INTEGRATION (software projects; the college uses GitHub)
Define a `GitProvider` interface with `listRepoActivity(link, since)` and `getRepoVisibility(link)`, a `MockGitProvider` (seeded, default) and a `GitHubProvider`. Read-only. Two supported modes, selectable by admin config:
- ORG_APP (recommended): the college has a GitHub organisation (for example via GitHub Education/Classroom) and installs a GitHub App with the minimum read-only permissions needed. Student repos live in the org.
- PUBLIC_ONLY: students link public repos; the provider reads public data only; no token needed.
Notes to record in docs/ASSUMPTIONS.md and surface in admin settings: GitHub's commit and contributor endpoints need read access to repository contents for PRIVATE repos even though we use only metadata, so the app must be installed only on the college org and we must discard everything except counts and dates; check GitHub's current permission model and rate limits before launch (unverified). Use conditional requests (ETags) to save quota.
Data: `GitLink { id, projectId, repoUrl, owner, repo, mode, linkedBy, linkedAt, installationRef?, lastSyncAt, lastEtag, syncStatus: OK | ERROR | REVOKED | NOT_FOUND, isPublic, lastVisibilityCheckAt }` and `GitIdentity { userId, githubLogin, verifiedAt, method }` for mapping GitHub accounts to portal users.
Rules:
- Linking requires owner or contributor role on the project and writes an audit event. Unlinking removes future syncs but keeps past events.
- Identity mapping: a student links their GitHub login on their profile and verifies it (GitHub sign-in via OAuth, or owner-approved claim as a fallback). Unmapped contributor logins are stored as `externalActor` and listed to the project owner as "unmapped contributors" with a prompt to map them; never guess identities from emails.
- Sync job `git_sync`: runs daily for each healthy link, on link creation, and on a manual "sync now" (rate limited). Optional webhook receiver for push, pull_request and release events with HMAC SHA-256 signature verification (header `X-Hub-Signature-256`), idempotent by delivery id; polling remains the fallback. Failures set `syncStatus` and notify the owner after 3 consecutive errors.
- Visibility check: on every sync read repo visibility. If the project has `ipHold = true` and the repo is public, set an IP_HOLD_PUBLIC_REPO alert for the IPR coordinator, show a warning to the owner, and block the project from public showcase. If visibility flips from private to public at any time, emit an event and notify the owner and mentor.
- Tokens and secrets live behind a `SecretStore` interface, never in records, logs or client code; the App private key is never exposed to the front end.
- Under-18 members: GitHub identities are shown only to the project team, mentor and scoped leads as aggregates, and the privacy notice mentions this.
Aggregates computed per project and per period (week, month, quarter): commit count, active days, contributors count, PRs opened and merged, releases, issues opened and closed, last activity date.

# 5. CONTRIBUTION SUMMARY (gap 2)
`ContributionSummary` is derived, never edited: per project, per member, per period: portal events by type (file versions, comments, milestones completed, check-in responses), GitHub commits and PRs where mapped, and the share of total activity. Visible to the owner, team and mentors in full; scoped monitors see only team-level aggregates and the advisory flags below.
Advisory fairness flags (never blocking, never grades, configurable thresholds, each with a plain-language explanation and a "not evidence of wrongdoing" note): SINGLE_CONTRIBUTOR_DOMINANCE (one member above a configurable share of activity over a period), INACTIVE_MEMBER (a member with no activity for N days), LATE_BURST (large share of activity in the last N days before a milestone or deadline), UNMAPPED_COMMITS_PRESENT. Each flag creates a mentor task to check in, not an accusation.

# 6. MENTOR CHECK-INS (gap 3)
`CheckInSchedule { scope (programme, category or vertical default), frequencyDays (default 14, configurable), graceDays, remindDays }` and `CheckIn { id, projectId, mentorId, dueOn, completedOn?, status: ON_TRACK | NEEDS_HELP | AT_RISK | BLOCKED, summary, nextSteps[], mentorPrivateNote?, studentAcknowledgedAt?, evidenceRefs[] }`.
- Scheduler job creates the next check-in when the previous one is completed or its due date passes; supports two mentors (either can complete); pauses during configured holidays or exam windows (admin calendar).
- Mentor completes a check-in in a short structured form; the student team acknowledges and can reply once with a comment. `mentorPrivateNote` is visible only to the mentor.
- Reminders: to the mentor `remindDays` before due and on the due date; overdue beyond `graceDays` notifies the mentor and the scoped vertical lead or programme head; a project with 2 consecutive missed check-ins becomes AT_RISK in health.
- Visibility: team and mentor see everything except the private note; scoped monitors see status, date and next steps, not the free-text summary unless the project owner has enabled sharing for that project; vertical leads and programme heads see compliance rates.
- Mentor workload view: assigned projects, check-ins due and overdue, per mentor, scoped.
- Emit CHECKIN_COMPLETED events and audit entries.

# 7. CATEGORY SIGNALS (gap 4)
Define an `ActivityProfile` per category as configuration (admin-editable, data not code) that lists which event types count as "meaningful activity" and with what weight for health purposes:
- SOFTWARE: GITHUB commits, PR merges, releases, plus portal file versions and milestone completions.
- HARDWARE: BOM_UPDATED, TEST_RESULT_UPLOADED, PROTOTYPE_STAGE_CHANGED, design/firmware file versions, milestone completions.
- THESIS_WHITE_PAPER: DRAFT_SAVED or file versions of the manuscript, SUPERVISOR_FEEDBACK_ADDED, SIMILARITY_REPORT_ADDED, milestone completions.
Verticals can add expected milestones (Startup: customer discovery, MVP, pilot; Innovation: ideation, prototype, user test, showcase; R&D: literature review, data collection, analysis, draft, review, submission; IPR: stage progress of linked IPR requests as activity, without exposing draft content). A project's "last meaningful activity" is the latest event whose type is counted in its category profile.
Hardware and thesis projects therefore have a real stalled signal even with no Git.

# 8. PROJECT HEALTH (gap 5)
`HealthSnapshot { projectId, computedAt, status: NOT_STARTED | HEALTHY | SLOWING | STALLED | AT_RISK, score? (internal, optional), reasons[] (code, text, severity), inputs (daysSinceMeaningfulActivity, overdueMilestones, missedCheckIns, latestCheckInStatus, openFairnessFlags, gitSyncStatus) }`.
Rules as configuration (`HealthRule` per programme or category, defaults below, all editable):
- NOT_STARTED: project created but no meaningful activity yet and older than 7 days.
- HEALTHY: meaningful activity within 14 days, no overdue milestones, no missed check-in, latest check-in not AT_RISK or BLOCKED.
- SLOWING: no meaningful activity for 14 to 29 days, or 1 overdue milestone, or 1 missed check-in.
- STALLED: no meaningful activity for 30 or more days (matches the earlier stalled-projects job).
- AT_RISK: latest check-in AT_RISK or BLOCKED, or 2 consecutive missed check-ins, or 2 or more overdue milestones, or an IP_HOLD_PUBLIC_REPO alert.
Take the worst status. Completed or archived projects are excluded. Nightly `compute_health` job writes one snapshot per project (keep history for trends) and emits notifications only on status change to SLOWING, STALLED or AT_RISK (to team, mentor, and the scoped lead for STALLED and AT_RISK), never repeating the same alert within a configurable cool-down.
NEEDS-ATTENTION VIEW (service, no UI): for a scoped head or lead return projects ordered by severity then days stalled, with status, top reason, mentor, last check-in date and programme, category and vertical. Counts must equal list lengths for the caller's scope; hidden rows appear only as totals.

# 9. DASHBOARD AND REPORT ADDITIONS (extend Module C services)
- Health distribution by programme x category x vertical (matrix data), trend of health counts per week, projects entering and leaving STALLED.
- Check-in compliance (due, completed on time, overdue) by programme, vertical and mentor.
- Git activity series per project and aggregated (commits per week, active contributors, PRs merged) as plain data arrays for the UI to chart; none for private details.
- Mentor load and unassigned projects.
- Evidence pack: add a section per quarter and vertical with project activity counts, check-ins completed, milestones completed, IPR stage progress counts and showcase/competition entries, generated from the event stream with the same filters-recorded rule as before.
- All of the above uses the 60 second per-scope cache and never caches across scopes.

# 10. API / SERVICE ADDITIONS (extend the /api/v1 facade and OpenAPI)
`POST /projects/{id}/git-link`, `DELETE /projects/{id}/git-link`, `POST /projects/{id}/git-link/sync`, `GET /projects/{id}/git-link`, `POST /me/git-identity` and verify, `GET /projects/{id}/activity` (paged, scoped), `GET /projects/{id}/contributions?period=`, `GET /projects/{id}/health` and `/health/history`, `GET/POST /projects/{id}/check-ins`, `POST /check-ins/{id}/complete`, `POST /check-ins/{id}/acknowledge`, `GET /mentors/{id}/workload`, `GET /dashboards/health`, `GET /dashboards/check-ins`, `GET /dashboards/git-activity`, `GET /needs-attention`, admin: `GET/PUT /config/activity-profiles`, `/config/health-rules`, `/config/check-in-schedules`, `/config/git`, `POST /webhooks/github`. Same error shape, idempotency keys on mutations, cursor pagination.

# 11. PERMISSIONS FOR THE NEW DATA (add to the permission table and its test)
| Capability | Student owner | Team member | Faculty mentor | Programme head / Innovation head | Vertical lead | IPR coordinator | Convener / VP / President | Super admin |
|---|---|---|---|---|---|---|---|---|
| Link or unlink GitHub repo | Own | Own (link only, owner can unlink) | None | None | None | None | None | None |
| View activity detail and contributions | Own | Own | Own | Aggregates in scope | Aggregates in scope | Aggregates on IPR-linked projects | Aggregates, all | Metadata only |
| Complete a check-in | None | None | Own (assigned) | None | None | None | None | None |
| View check-in status | Own | Own | Own | Scoped | Scoped | Scoped to IPR-linked | All | Metadata |
| View check-in free-text summary | Own | Own | Own | Only if owner enabled sharing | Only if owner enabled sharing | None | None | None |
| View needs-attention list | None | None | Own projects | Scoped | Scoped | IPR-linked | All | All |
| Configure health rules, profiles, schedules, Git mode | None | None | None | None | None | None | Request | All |
Implement as data in the existing permission file and extend the permission-matrix test with every cell.

# 12. DATA MODEL DELTA (types, repositories, in-memory and Firebase adapters, migration, seed)
New: ActivityEvent, GitLink, GitIdentity, GitSyncState (or fields on GitLink), CheckInSchedule, CheckIn, HealthRule, HealthSnapshot, ActivityProfile, FairnessFlag, ContributionSummary (derived or cached). Changes: Project gains `lastMeaningfulActivityAt`, `currentHealthStatus` (denormalised for fast lists), `mentorIds[]`. Insert-only repos: ActivityEvent, HealthSnapshot, CheckIn after completion (corrections add an amendment record). Indexes: events by (projectId, occurredAt), by (instituteId, type, occurredAt); health by (programmeId, status).

# 13. JOBS (add to the scheduler abstraction; each idempotent and safe to retry)
git_sync (daily, on link, manual), github_webhook_ingest, git_visibility_check (extend existing), build_contribution_summaries (nightly), compute_health (nightly), checkin_scheduler (daily), checkin_reminders (daily 08:00 IST), fairness_flags (nightly), mentor_workload_refresh (nightly), activity_backfill (one-off). Notifications: STALLED, AT_RISK, check-in due, check-in overdue, GitHub sync failing, unmapped contributor, public repo on held project, visibility flip.

# 14. PRIVACY AND SECURITY
Metadata-only rule enforced by a sanitiser that whitelists fields from provider responses (test that commit messages, file names and diffs never reach storage or logs). Encrypt tokens; rotate and revoke on unlink or user removal; verify webhook signatures and reject replays; rate-limit sync endpoints; log structured sync results without payloads. Add a consent and notice line for GitHub identity linking and for monitoring (purpose: project guidance and IIC reporting), withdrawable; if withdrawn, stop Git sync for that identity and keep past aggregates anonymised. All new reads and exports are audited and respect scopes; retention for events follows the earlier retention config.

# 15. SEED DATA
For at least 12 projects: realistic event streams over 12 weeks; 5 software projects with MockGitProvider activity (one healthy, one slowing, one stalled, one with a single dominant contributor, one with unmapped contributors); 2 hardware projects (one healthy with BOM and test uploads, one stalled); 2 thesis projects (one healthy, one slowing with missed supervisor feedback); 1 IP-held project with a public repo alert; check-in history with on-time, late and missed items; one mentor overloaded; health snapshots for trend charts.

# 16. TESTS (run all, show results)
1. Metadata-only: provider fixtures containing commit messages, file names and diffs result in NONE of them stored or logged. 2. Identity mapping: unmapped logins stay external; verified mapping attributes past events; no email-based guessing. 3. Visibility: public repo on an IP-held project raises the alert and blocks showcase; flip detection. 4. Webhook: valid signature accepted, invalid rejected, duplicate delivery idempotent. 5. Health rules: each status boundary (14, 30 days, overdue milestones, missed check-ins) with category profiles; worst-status wins; reasons stored; cool-down prevents duplicate alerts. 6. Category signals: a hardware project with BOM and test uploads is HEALTHY with no Git; a thesis with feedback events is HEALTHY. 7. Check-ins: schedule creation, reminders, overdue escalation, two-mentor completion, holiday pause, private note invisibility. 8. Contribution summary and fairness flags: thresholds, advisory-only (never blocks or grades), mentors tasked. 9. Permissions: every new cell of section 11, scope filters on needs-attention (counts equal list lengths; hidden rows only as totals), vertical lead cannot read IPR drafts. 10. Dashboards: health matrix equals underlying lists for a scope; cache never crosses scopes. 11. Under-18: identities shown only as permitted; consent withdrawal stops sync. 12. All earlier tests still pass.

# 17. HOW TO WORK
Checkpoints, summarising after each: (1) types, repos, event stream and back-fill; (2) activity profiles, health engine and needs-attention service with tests; (3) GitProvider interface, mock adapter, sanitiser, identity mapping, visibility check, then the GitHub adapter and webhook ingest; (4) check-in scheduler, workflow and reminders; (5) contribution summaries and fairness flags; (6) dashboard and evidence-pack extensions; (7) permissions, API facade and OpenAPI; (8) minimal placeholder views only to exercise the services (no styling). Choose the safest, most private default when unsure, record assumptions in docs/ASSUMPTIONS.md and unresolved items in docs/OPEN_QUESTIONS.md: whether the college has a GitHub organisation and who administers it, ORG_APP versus PUBLIC_ONLY, check-in frequency per programme, health thresholds per category, whether owners may share check-in summaries with heads by default, how holidays and exam windows are defined, and whether students may link personal (non-org) repos. Finish with the folder tree, how to run and test, and a list of what is stubbed.
