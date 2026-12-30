# Open Institutional Questions — IIC Innovation and IPR Portal

The following questions require confirmation from the college IIC, academic leadership, legal counsel, or IT before production launch.

## Scope-Change Decisions (BBA / BCA / BAECO / MCA / PGDM)

1. **Confirmed Programme Durations and Term Types**: Are the seeded durations and calendars right (`BBA`/`BCA`/`BAECO`: 3 yrs, SEMESTER; `MCA`: 2 yrs, SEMESTER; `PGDM`: 2 yrs, TRIMESTER), and what are the exact academic-year end dates for each programme's archiving job?
2. **PGDM Filing Applicant Policy**: Do PGDM students file IPR applications individually as students, jointly, or through the institute as applicant?
3. **Who Acts as R&D Lead**: Which faculty member or office bearer serves as `VERTICAL_LEAD` for the college `RD` vertical (and whether that scope covers all programmes or specific ones)?
4. **College Ownership Policy for Student Work**: What is the college's formal IP ownership policy for software, hardware, and thesis/white-paper projects created in class, capstones, or campus labs (author-owned, institute-owned, or joint)?
5. **Similarity-Percentage Threshold**: What threshold should populate `Institute.similarityThresholdPct` (currently left `null`/blank) to trigger advisory warnings on `THESIS_WHITE_PAPER` copyright drafts?
6. **Design Registration and Trademark Scope**: Should design registration (for hardware enclosures) and trademark (for startup branding) remain out of scope for v1 or join v1?
7. **Cross-Programme Visibility Width**: Should cross-programme visibility stay **read-only metadata for co-programme heads with edits restricted to the primary programme head and team**, or be made wider (co-programme edits) or narrower (primary programme only)?

## Earlier PRD / TRD Open Questions

8. **Product Ownership**: Who owns the portal operationally at the college — the Convener, the IPR Coordinator, or the IT department?
9. **Official Templates & Forms**: Will the college supply its own patent specification, copyright Form XIV, software deposit, and thesis disclosure formats, or adopt the starter formats?
10. **External Experts & Attorneys**: Are external IP experts or attorneys empanelled, and should they receive time-bounded portal accounts in v1?
11. **Inventor Confirmation Method**: Should co-inventors/authors confirm final drafts via in-portal timestamp + hash confirmation (`IN_APP_HASH`), or via an uploaded signed PDF?
12. **Minors & Guardian Consent**: Which office collects and verifies parent/guardian consent for first-year UG students (`BBA`, `BCA`, `BAECO`) under 18 under DPDP Rules 2025?
13. **Identity Provider & MFA**: Does the college run Google Workspace or Microsoft 365 (Entra ID), and can it enforce MFA claims for Super Admin, IPR Coordinator, and IP Expert accounts?
14. **India Hosting & Cloud Vendor**: Can the college host data, object storage, and backups in an India region on its own cloud, or use a managed provider (and which email/ClamAV service)?
15. **Sizing, Retention & Legal Verification**: What are the real user headcounts, annual project counts, counsel-approved retention periods, and who will legally verify all `needsLegalReview` routing rules and `UNVERIFIED` / `CONFLICTING` Patent & Copyright fee and deadline rules?

## Repo Monitoring Open Questions (§17)

16. **GitHub Integration Mode**: Will the college mandate a single GitHub Organization with a GitHub App (`ORG_APP`) for student repositories, or support linking external/public repositories (`PUBLIC_ONLY`) only?
17. **Identity Verification Method**: Which primary verification method should bind a student's portal account to their GitHub login (`GITHUB_OAUTH`, `COMMIT_TOKEN`, `EMAIL_PROOF`, `MENTOR_CONFIRM`, or `OWNER_APPROVAL`)?
18. **Under-18 Monitoring Consent Policy**: For students under 18 (DPDP Rules 2025), should automated Git metadata monitoring require explicit prior guardian consent before linking, or stay strictly within educational monitoring guidelines pending counsel review?
19. **Sharing Check-In Summaries with Heads**: Should `INNOVATION_HEAD` / `VERTICAL_LEAD` roles see mentor check-in summaries by default (`shareCheckInSummaryWithHeads`), or only completion status and dates while keeping summaries private to team & mentor?
20. **Check-In Cadence & Holiday Windows**: What default check-in frequency (`frequencyDays`), grace period (`graceDays`), and academic holiday pause windows apply per programme (`BBA`, `BCA`, `BAECO`, `MCA`, `PGDM`)?
21. **Fairness Threshold Calibration**: What thresholds for single-contributor dominance (`dominanceSharePct`), inactive member days (`inactiveDays`), and late-burst detection (`lateBurstSharePct` / `lateBurstWindowDays`) match the college's expectations without creating false alarms?
22. **GitHub Metadata Retention Period**: How long should raw `ActivityEvent` rows, period aggregates, and `ContributionSummary` records be retained after graduation or project archival?

## Project Understanding Open Questions (§12)

23. **Primary Analysis Mode at Launch**: Should the pilot launch with `IMPORT` mode only (`.ua/knowledge-graph.json` uploaded/synced), or enable `NATIVE` static analysis by default for all opted-in `SOFTWARE` projects?
24. **Cloud LLM Approval & Data Residency**: Does college IP policy permit sending redacted code snippets to a college-approved cloud LLM (with India residency/zero-retention terms), or must summaries stay strictly `NONE` / on-premise `LOCAL` (Ollama)?
25. **Budget Caps per Project**: What monthly token and INR budget caps should apply to `AnalysisPolicy.monthlyBudgetPerProject` per student project?
26. **IP-Held Override Governance**: Who besides the `IPR_COORDINATOR` (e.g., `CONVENER` dual sign-off) should approve time-bounded overrides allowing cloud LLM summarisation on an `IP_HOLD` project?
27. **Auto-Sync on Push vs. Manual Trigger**: Should GitHub pushes containing `.ua/knowledge-graph.json` automatically trigger an import run for opted-in projects, or wait for manual student/mentor trigger?
28. **Supported Language Scope**: Beyond TypeScript/JavaScript/Python/Java/Go/C/C++, which additional languages taught in `BCA`/`MCA` need `web-tree-sitter` grammars bundled?
29. **Break-Glass Read Escalation**: Should `SUPER_ADMIN` break-glass grants on `UNDERSTANDING_RUN` artifacts notify both the `CONVENER` and the project owner/mentor, and what max expiry window applies?
30. **Real-World Fixture Validation**: Before GA, which representative student repositories will supply a real `.ua/knowledge-graph.json` fixture under `/fixtures/real-sample/` to validate schema variants against the live `Understand-Anything` CLI?
31. **Who Pays for AI Usage in `IMPORT` Mode**: Since students run `Understand-Anything` in `IMPORT` mode using their own AI plan or local model, will the college subsidise accounts, require local models, or leave costs with students?
32. **Maximum Graph Size & Truncation Limits**: Confirm whether the default limits (25 MB artifact, 100k nodes stored, 1,500 nodes / 6,000 edges per API response) match expected student capstone repositories.
33. **Private-Repo Requirement for Graph Files**: Must students keep `.ua/knowledge-graph.json` strictly in private repositories because it contains derived code names and summaries (especially for `IP_HOLD` or potentially patentable projects)?
34. **Pinned Release & Headless Spike**: Which exact `KnowifyLab/Understand-Anything` release/commit SHA should be pinned in `/NOTICE`, and is a dedicated spike worthwhile to test whether headless execution outside an AI coding-agent host is feasible?
