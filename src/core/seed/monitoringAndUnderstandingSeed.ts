// Seeds Repo Monitoring (§15) and Project Understanding demo records.
// Kept separate from seedData.ts to keep both files clean and readable.

import { createStarterCheckInSchedule } from '../checkins/checkInService';
import { sha256String } from '../crypto';
import { MockGitProvider } from '../git/gitProviders';
import { createStarterActivityProfiles, createStarterHealthRule } from '../health/healthService';
import { RepositoryBundle } from '../repositories/interfaces';
import { addCalendarOffset, toIstCalendarDate } from '../time';
import {
  ActivityEvent,
  CheckIn,
  ContributionSummary,
  FairnessFlag,
  GitConfig,
  GitIdentity,
  GitLink,
  HealthSnapshot,
  HealthStatus,
} from '../types';
import { generateLargeSyntheticGraphJson, generateSecondVersionWebAppJson } from '../understanding/fixtures';
import { createDefaultAnalysisPolicy, UnderstandingService } from '../understanding/understandingService';
import webAppFixture from '../../../fixtures/synthetic/web-app.json';

function daysAgoIso(clock: () => Date, days: number, hourOffset = 10): string {
  const d = new Date(clock().getTime() - days * 86_400_000);
  d.setUTCHours(hourOffset, 0, 0, 0);
  return d.toISOString();
}

export async function seedMonitoringAndUnderstanding(
  instituteId: string,
  repos: RepositoryBundle,
  clock: () => Date,
  gitProvider?: MockGitProvider,
  understanding?: UnderstandingService
): Promise<void> {
  const now = clock().toISOString();
  const todayIst = toIstCalendarDate(now);

  // 1. Starter Monitoring Configuration
  for (const prof of createStarterActivityProfiles(instituteId, now)) {
    await repos.activityProfiles.insert(prof);
  }
  await repos.healthRules.insert(createStarterHealthRule(instituteId, now));
  await repos.checkInSchedules.insert(createStarterCheckInSchedule(instituteId, now));

  const gitCfg: GitConfig = {
    id: `gitcfg-${instituteId}`,
    instituteId,
    createdAt: now,
    updatedAt: now,
    createdBy: 'system',
    mode: 'ORG_APP',
    orgLogin: 'dsmce-iic',
    allowPersonalRepos: false,
    webhookEnabled: true,
    syncRateLimitMinutes: 5,
    alertAfterConsecutiveErrors: 3,
    secretRef: 'GITHUB_APP_READ_TOKEN',
    webhookSecretRef: 'GITHUB_WEBHOOK_SECRET',
    notes: 'Read-only metadata monitoring. Commit messages, diffs, file names, and contents are never stored.',
    unverifiedWarning:
      'GitHub commit and contributor endpoints require Contents:read for PRIVATE repos even when only metadata is persisted. Verify current GitHub permission model and rate limits before production.',
  };
  await repos.gitConfigs.insert(gitCfg);

  // Default AnalysisPolicy for Project Understanding
  await repos.understandingPolicies.insert(createDefaultAnalysisPolicy(instituteId, now));

  // 2. GitIdentity mappings (includes under-18 student u-minor for minor masking verification)
  const identities: GitIdentity[] = [
    {
      id: 'gitid-aarav',
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-aarav',
      userId: 'u-aarav',
      githubLogin: 'aarav-mehta',
      verifiedAt: daysAgoIso(clock, 60),
      method: 'COMMIT_TOKEN',
      approvedBy: 'u-kavita',
      consentWithdrawnAt: null,
      active: true,
    },
    {
      id: 'gitid-rohan',
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-rohan',
      userId: 'u-rohan',
      githubLogin: 'rohan-dev',
      verifiedAt: daysAgoIso(clock, 55),
      method: 'MENTOR_CONFIRM',
      approvedBy: 'u-kavita',
      consentWithdrawnAt: null,
      active: true,
    },
    {
      id: 'gitid-ananya',
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-ananya',
      userId: 'u-ananya',
      githubLogin: 'ananya-pgdm',
      verifiedAt: daysAgoIso(clock, 50),
      method: 'EMAIL_PROOF',
      approvedBy: 'u-kavita',
      consentWithdrawnAt: null,
      active: true,
    },
    {
      id: 'gitid-minor',
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-minor',
      userId: 'u-minor',
      githubLogin: 'minor-bba-student',
      verifiedAt: daysAgoIso(clock, 45),
      method: 'MENTOR_CONFIRM',
      approvedBy: 'u-kavita',
      consentWithdrawnAt: null,
      active: true,
    },
  ];
  for (const idRec of identities) await repos.gitIdentities.insert(idRec);

  // 3. GitLinks + MockGitProvider repos for 5+ SOFTWARE projects (healthy, slowing, stalled, dominant, unmapped, IP-held public)
  const gitSpecs: Array<{
    id: string;
    projectId: string;
    repo: string;
    visibility: 'PUBLIC' | 'PRIVATE';
    events: Array<{ daysAgo: number; type: 'COMMITS_PUSHED' | 'PR_MERGED' | 'RELEASE_PUBLISHED'; actor: string; count: number }>;
    graphFile?: { path: string; blobSha: string; content: string; commitSha: string };
  }> = [
    {
      id: 'gitlink-vyaparpulse',
      projectId: 'proj-vyaparpulse',
      repo: 'vyaparpulse-app',
      visibility: 'PRIVATE',
      events: [
        { daysAgo: 2, type: 'COMMITS_PUSHED', actor: 'aarav-mehta', count: 5 },
        { daysAgo: 5, type: 'PR_MERGED', actor: 'ananya-pgdm', count: 1 },
        { daysAgo: 12, type: 'COMMITS_PUSHED', actor: 'aarav-mehta', count: 8 },
        { daysAgo: 22, type: 'RELEASE_PUBLISHED', actor: 'aarav-mehta', count: 1 },
      ],
      graphFile: {
        path: '.ua/knowledge-graph.json',
        blobSha: 'blob-vp-v2',
        content: JSON.stringify(generateSecondVersionWebAppJson()),
        commitSha: 'c9f102a',
      },
    },
    {
      id: 'gitlink-kirana',
      projectId: 'proj-sw-kirana',
      repo: 'kirana-sync-engine',
      visibility: 'PUBLIC', // Deliberate IP_HOLD_PUBLIC_REPO alert fixture!
      events: [
        { daysAgo: 3, type: 'COMMITS_PUSHED', actor: 'aarav-mehta', count: 6 },
        { daysAgo: 9, type: 'PR_MERGED', actor: 'unknown-ext-contrib', count: 1 }, // Unmapped contributor
      ],
    },
    {
      id: 'gitlink-carbon',
      projectId: 'proj-sw-carbon',
      repo: 'carbon-tracker-ui',
      visibility: 'PRIVATE',
      events: [
        { daysAgo: 18, type: 'COMMITS_PUSHED', actor: 'rohan-dev', count: 4 }, // Slowing (18d)
        { daysAgo: 30, type: 'COMMITS_PUSHED', actor: 'rohan-dev', count: 3 },
      ],
    },
    {
      id: 'gitlink-bba-pos',
      projectId: 'proj-sw-bba-pos',
      repo: 'campus-pos-lite',
      visibility: 'PRIVATE',
      events: [
        { daysAgo: 35, type: 'COMMITS_PUSHED', actor: 'rohan-dev', count: 12 }, // Stalled (35d) + Dominant
        { daysAgo: 42, type: 'COMMITS_PUSHED', actor: 'rohan-dev', count: 10 },
      ],
    },
    {
      id: 'gitlink-agri-price',
      projectId: 'proj-sw-agri-price',
      repo: 'agri-price-api',
      visibility: 'PRIVATE',
      events: [
        { daysAgo: 1, type: 'COMMITS_PUSHED', actor: 'rohan-dev', count: 9 },
        { daysAgo: 4, type: 'PR_MERGED', actor: 'aarav-mehta', count: 2 },
        { daysAgo: 10, type: 'COMMITS_PUSHED', actor: 'external-guest-99', count: 1 }, // Unmapped
      ],
    },
  ];

  for (const spec of gitSpecs) {
    const project = await repos.projects.getById(spec.projectId);
    if (!project) continue;

    const link: GitLink = {
      id: spec.id,
      instituteId,
      createdAt: daysAgoIso(clock, 84),
      updatedAt: now,
      createdBy: 'system',
      projectId: spec.projectId,
      repoUrl: `https://github.com/dsmce-iic/${spec.repo}`,
      owner: 'dsmce-iic',
      repo: spec.repo,
      mode: 'ORG_APP',
      linkedBy: 'u-aarav',
      linkedAt: daysAgoIso(clock, 84),
      installationRef: 'inst-app-dsmce',
      lastSyncAt: daysAgoIso(clock, 0, 6),
      lastEtag: `"seed-etag-${spec.repo}"`,
      syncStatus: 'OK',
      consecutiveErrors: 0,
      lastErrorSummary: null,
      isPublic: spec.visibility === 'PUBLIC',
      lastVisibilityCheckAt: daysAgoIso(clock, 0, 6),
      active: true,
    };
    await repos.gitLinks.insert(link);

    // Flag IP-held public repo alert on proj-sw-kirana
    if (project.ipHold && spec.visibility === 'PUBLIC') {
      await repos.projects.update({
        ...project,
        gitVisibility: 'PUBLIC',
        ipHoldPublicRepoAlert: true,
        updatedAt: now,
      });
    }

    if (gitProvider) {
      gitProvider.seedRepo('dsmce-iic', spec.repo, {
        isPublic: spec.visibility === 'PUBLIC',
        etag: link.lastEtag!,
        graphFile: spec.graphFile ?? null,
        events: spec.events.map((ev, i) => ({
          type: ev.type,
          occurredAt: daysAgoIso(clock, ev.daysAgo),
          externalActor: ev.actor,
          externalEventId: `seed-gh:${spec.repo}:${i}`,
          meta: {
            commitCount: ev.type === 'COMMITS_PUSHED' ? ev.count : 0,
            prCount: ev.type === 'PR_MERGED' ? ev.count : 0,
            releaseCount: ev.type === 'RELEASE_PUBLISHED' ? ev.count : 0,
          },
        })),
      });
    }
  }

  // 4. 12-week ActivityEvent streams across 12 projects (SOFTWARE, HARDWARE, THESIS_WHITE_PAPER)
  const makeEvent = (
    projectId: string,
    daysAgo: number,
    source: ActivityEvent['source'],
    type: ActivityEvent['type'],
    actorUserId: string | null,
    externalActor: string | null,
    meta: Record<string, string | number | boolean | null>,
    idx: number
  ): ActivityEvent => ({
    id: `act-${projectId}-${idx}`,
    instituteId,
    createdAt: daysAgoIso(clock, daysAgo),
    updatedAt: daysAgoIso(clock, daysAgo),
    createdBy: actorUserId ?? 'system',
    projectId,
    source,
    type,
    actorUserId,
    externalActor,
    occurredAt: daysAgoIso(clock, daysAgo),
    meta,
    externalEventId: `seed-act:${projectId}:${idx}`,
  });

  const seededActivities: ActivityEvent[] = [];
  // 12-week weekly activity for healthy projects
  for (let w = 0; w < 12; w++) {
    seededActivities.push(
      makeEvent('proj-vyaparpulse', w * 7 + 1, 'GITHUB', 'COMMITS_PUSHED', 'u-aarav', 'aarav-mehta', { commitCount: 4 + (w % 3) }, w),
      makeEvent('proj-sw-kirana', w * 7 + 2, 'GITHUB', 'COMMITS_PUSHED', 'u-aarav', 'aarav-mehta', { commitCount: 5 }, w),
      makeEvent('proj-sw-agri-price', w * 7 + 1, 'GITHUB', 'COMMITS_PUSHED', 'u-rohan', 'rohan-dev', { commitCount: 3 + (w % 4) }, w),
      makeEvent('proj-hw-waste-bin', w * 7 + 3, 'PORTAL', w % 2 === 0 ? 'BOM_UPDATED' : 'TEST_RESULT_UPLOADED', 'u-aarav', null, { revision: w + 1 }, w),
      makeEvent('proj-upi-study', w * 7 + 2, 'PORTAL', w % 2 === 0 ? 'DRAFT_SAVED' : 'SUPERVISOR_FEEDBACK_ADDED', 'u-priya', null, { section: w + 1 }, w)
    );
  }
  // Extra dominant contributor events on proj-sw-bba-pos (stalled 35d + ≥80% single contributor)
  seededActivities.push(
    makeEvent('proj-sw-bba-pos', 35, 'GITHUB', 'COMMITS_PUSHED', 'u-rohan', 'rohan-dev', { commitCount: 15 }, 1),
    makeEvent('proj-sw-bba-pos', 49, 'GITHUB', 'COMMITS_PUSHED', 'u-rohan', 'rohan-dev', { commitCount: 12 }, 2),
    makeEvent('proj-sw-bba-pos', 63, 'PORTAL', 'COMMENT_ADDED', 'u-kabir', null, { refType: 'PROJECT' }, 3),
    // Slowing software (18d)
    makeEvent('proj-sw-carbon', 18, 'GITHUB', 'COMMITS_PUSHED', 'u-rohan', 'rohan-dev', { commitCount: 4 }, 1),
    makeEvent('proj-sw-carbon', 32, 'PORTAL', 'FILE_VERSION_ADDED', 'u-rohan', null, { versionNo: 2 }, 2),
    // Unmapped contributor events
    makeEvent('proj-sw-kirana', 4, 'GITHUB', 'PR_MERGED', null, 'unknown-ext-contrib', { prCount: 1 }, 99),
    makeEvent('proj-sw-agri-price', 6, 'GITHUB', 'COMMITS_PUSHED', null, 'external-guest-99', { commitCount: 2 }, 99),
    // Stalled hardware (40d)
    makeEvent('proj-hw-queue', 40, 'PORTAL', 'PROTOTYPE_STAGE_CHANGED', 'u-aarav', null, { stage: 2 }, 1),
    // Slowing thesis (21d)
    makeEvent('proj-th-ev-adoption', 21, 'PORTAL', 'DRAFT_SAVED', 'u-priya', null, { sources: 14 }, 1),
    // Stalled thesis (38d)
    makeEvent('proj-th-gig-baeco', 38, 'PORTAL', 'DRAFT_SAVED', 'u-priya', null, { section: 1 }, 1),
    // Healthy minor project with file version
    makeEvent('proj-bba-campusthrift', 5, 'PORTAL', 'FILE_VERSION_ADDED', 'u-minor', null, { versionNo: 1 }, 1),
    makeEvent('proj-sw-attendance', 10, 'PORTAL', 'MILESTONE_COMPLETED', 'u-rohan', null, { milestone: 3 }, 1)
  );

  for (const ev of seededActivities) {
    const project = await repos.projects.getById(ev.projectId);
    if (!project) continue;
    await repos.activityEvents.insert(ev);
  }

  // 5. Contribution summaries & advisory fairness flags
  const summary: ContributionSummary = {
    id: 'contrib-bba-pos-rohan-30d',
    instituteId,
    createdAt: now,
    updatedAt: now,
    createdBy: 'system',
    projectId: 'proj-sw-bba-pos',
    memberUserId: 'u-rohan',
    externalActor: 'rohan-dev',
    period: 'quarter',
    periodKey: todayIst.slice(0, 7),
    portalEventsByType: { FILE_VERSION_ADDED: 1 },
    githubCommits: 27,
    githubPrsOpened: 0,
    githubPrsMerged: 0,
    githubReleases: 0,
    githubIssues: 0,
    totalActivityUnits: 28,
    sharePct: 90,
    anonymised: false,
    computedAt: now,
  };
  await repos.contributionSummaries.insert(summary);

  const flags: FairnessFlag[] = [
    {
      id: 'ff-bba-pos-dominant',
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      projectId: 'proj-sw-bba-pos',
      type: 'SINGLE_CONTRIBUTOR_DOMINANCE',
      severity: 'ADVISORY',
      periodKey: todayIst.slice(0, 7),
      affectedUserId: 'u-rohan',
      externalActor: 'rohan-dev',
      explanation: 'One contributor accounts for ~90% of recorded signals over the period.',
      disclaimer: 'Advisory signal only — not evidence of wrongdoing. Always check context with the team.',
      mentorTaskStatus: 'OPEN',
    },
    {
      id: 'ff-kirana-unmapped',
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      projectId: 'proj-sw-kirana',
      type: 'UNMAPPED_COMMITS_PRESENT',
      severity: 'ADVISORY',
      periodKey: todayIst.slice(0, 7),
      affectedUserId: null,
      externalActor: 'unknown-ext-contrib',
      explanation: 'Unmapped Git contributor "unknown-ext-contrib" has recorded activity.',
      disclaimer: 'Advisory signal only — not evidence of wrongdoing. Always check context with the team.',
      mentorTaskStatus: 'OPEN',
    },
  ];
  for (const ff of flags) await repos.fairnessFlags.insert(ff);

  // 6. Check-in history (on-time, late, missed, 2 consecutive missed, overloaded mentor u-kavita)
  const checkIns: CheckIn[] = [
    {
      id: 'ci-vp-1',
      instituteId,
      createdAt: daysAgoIso(clock, 14),
      updatedAt: daysAgoIso(clock, 13),
      createdBy: 'u-kavita',
      projectId: 'proj-vyaparpulse',
      mentorId: 'u-kavita',
      completedByMentorId: 'u-kavita',
      dueOn: addCalendarOffset(todayIst, -14, 'DAYS'),
      completedOn: addCalendarOffset(todayIst, -13, 'DAYS'),
      status: 'ON_TRACK',
      summary: 'Architecture modularization on track; IPR disclosure prepared.',
      nextSteps: ['Complete test plan review'],
      mentorPrivateNote: 'Aarav is coordinating backend well; check Ananya availability next fortnight.',
      evidenceRefs: [],
      locked: true,
      studentAcknowledgedAt: daysAgoIso(clock, 12),
      studentAcknowledgedBy: 'u-aarav',
      studentReply: 'Acknowledged! Will share updated test plan before Friday.',
      remindedBeforeDueAt: null,
      remindedOnDueAt: null,
      overdueEscalatedAt: null,
    },
    {
      id: 'ci-bba-pos-missed-1',
      instituteId,
      createdAt: daysAgoIso(clock, 32),
      updatedAt: daysAgoIso(clock, 28),
      createdBy: 'system',
      projectId: 'proj-sw-bba-pos',
      mentorId: 'u-kavita',
      completedByMentorId: null,
      dueOn: addCalendarOffset(todayIst, -28, 'DAYS'),
      completedOn: null,
      status: 'MISSED',
      summary: '',
      nextSteps: [],
      mentorPrivateNote: null,
      evidenceRefs: [],
      locked: false,
      studentAcknowledgedAt: null,
      studentAcknowledgedBy: null,
      studentReply: null,
      remindedBeforeDueAt: daysAgoIso(clock, 30),
      remindedOnDueAt: daysAgoIso(clock, 28),
      overdueEscalatedAt: daysAgoIso(clock, 27),
    },
    {
      id: 'ci-bba-pos-missed-2',
      instituteId,
      createdAt: daysAgoIso(clock, 18),
      updatedAt: daysAgoIso(clock, 14),
      createdBy: 'system',
      projectId: 'proj-sw-bba-pos',
      mentorId: 'u-kavita',
      completedByMentorId: null,
      dueOn: addCalendarOffset(todayIst, -14, 'DAYS'),
      completedOn: null,
      status: 'MISSED',
      summary: '',
      nextSteps: [],
      mentorPrivateNote: null,
      evidenceRefs: [],
      locked: false,
      studentAcknowledgedAt: null,
      studentAcknowledgedBy: null,
      studentReply: null,
      remindedBeforeDueAt: daysAgoIso(clock, 16),
      remindedOnDueAt: daysAgoIso(clock, 14),
      overdueEscalatedAt: daysAgoIso(clock, 13),
    },
    {
      id: 'ci-carbon-due',
      instituteId,
      createdAt: daysAgoIso(clock, 4),
      updatedAt: now,
      createdBy: 'system',
      projectId: 'proj-sw-carbon',
      mentorId: 'u-kavita',
      completedByMentorId: null,
      dueOn: addCalendarOffset(todayIst, 2, 'DAYS'),
      completedOn: null,
      status: 'SCHEDULED',
      summary: '',
      nextSteps: [],
      mentorPrivateNote: null,
      evidenceRefs: [],
      locked: false,
      studentAcknowledgedAt: null,
      studentAcknowledgedBy: null,
      studentReply: null,
      remindedBeforeDueAt: daysAgoIso(clock, 1),
      remindedOnDueAt: null,
      overdueEscalatedAt: null,
    },
    {
      id: 'ci-hw-waste-1',
      instituteId,
      createdAt: daysAgoIso(clock, 10),
      updatedAt: daysAgoIso(clock, 8),
      createdBy: 'u-kavita',
      projectId: 'proj-hw-waste-bin',
      mentorId: 'u-kavita',
      completedByMentorId: 'u-kavita',
      dueOn: addCalendarOffset(todayIst, -10, 'DAYS'),
      completedOn: addCalendarOffset(todayIst, -8, 'DAYS'),
      status: 'ON_TRACK',
      summary: 'BOM finalized and enclosure prototype passed drop test.',
      nextSteps: ['Voltage test walkthrough'],
      mentorPrivateNote: 'Schedule lab safety walkthrough before voltage test.',
      evidenceRefs: [],
      locked: true,
      studentAcknowledgedAt: daysAgoIso(clock, 7),
      studentAcknowledgedBy: 'u-aarav',
      studentReply: 'Confirmed for Monday morning.',
      remindedBeforeDueAt: null,
      remindedOnDueAt: null,
      overdueEscalatedAt: null,
    },
    {
      id: 'ci-th-gig-overdue',
      instituteId,
      createdAt: daysAgoIso(clock, 12),
      updatedAt: now,
      createdBy: 'system',
      projectId: 'proj-th-gig-baeco',
      mentorId: 'u-meera',
      completedByMentorId: null,
      dueOn: addCalendarOffset(todayIst, -5, 'DAYS'),
      completedOn: null,
      status: 'SCHEDULED',
      summary: '',
      nextSteps: [],
      mentorPrivateNote: null,
      evidenceRefs: [],
      locked: false,
      studentAcknowledgedAt: null,
      studentAcknowledgedBy: null,
      studentReply: null,
      remindedBeforeDueAt: daysAgoIso(clock, 6),
      remindedOnDueAt: daysAgoIso(clock, 5),
      overdueEscalatedAt: daysAgoIso(clock, 2),
    },
  ];
  for (const ci of checkIns) await repos.checkIns.insert(ci);

  // 7. Multi-week HealthSnapshot history
  const healthSeedSpecs: Array<{
    projectId: string;
    status: HealthStatus;
    prev: HealthStatus | null;
    daysInactive: number;
    missed: number;
    ipAlert: boolean;
    reason: string;
  }> = [
    { projectId: 'proj-vyaparpulse', status: 'HEALTHY', prev: 'HEALTHY', daysInactive: 1, missed: 0, ipAlert: false, reason: 'Steady commit and check-in cadence.' },
    { projectId: 'proj-sw-kirana', status: 'AT_RISK', prev: 'HEALTHY', daysInactive: 2, missed: 0, ipAlert: true, reason: 'PUBLIC Git repository detected on an IP-held project.' },
    { projectId: 'proj-sw-carbon', status: 'SLOWING', prev: 'HEALTHY', daysInactive: 18, missed: 0, ipAlert: false, reason: 'No meaningful activity recorded in 18 days (threshold 14d).' },
    { projectId: 'proj-sw-bba-pos', status: 'AT_RISK', prev: 'STALLED', daysInactive: 35, missed: 2, ipAlert: false, reason: 'No meaningful activity for 35 days and 2 consecutive missed check-ins.' },
    { projectId: 'proj-hw-waste-bin', status: 'HEALTHY', prev: 'HEALTHY', daysInactive: 3, missed: 0, ipAlert: false, reason: 'Regular BOM and test result updates.' },
    { projectId: 'proj-hw-queue', status: 'STALLED', prev: 'SLOWING', daysInactive: 40, missed: 0, ipAlert: false, reason: 'No hardware activity in 40 days.' },
    { projectId: 'proj-upi-study', status: 'HEALTHY', prev: 'HEALTHY', daysInactive: 2, missed: 0, ipAlert: false, reason: 'Consistent draft updates and supervisor feedback.' },
    { projectId: 'proj-th-ev-adoption', status: 'SLOWING', prev: 'HEALTHY', daysInactive: 21, missed: 0, ipAlert: false, reason: 'No thesis update in 21 days.' },
    { projectId: 'proj-th-gig-baeco', status: 'STALLED', prev: 'SLOWING', daysInactive: 38, missed: 1, ipAlert: false, reason: 'No draft or feedback activity in 38 days.' },
    { projectId: 'proj-sw-agri-price', status: 'HEALTHY', prev: 'HEALTHY', daysInactive: 1, missed: 0, ipAlert: false, reason: 'Active Git pushes and PR merges.' },
  ];

  for (const hs of healthSeedSpecs) {
    const p = await repos.projects.getById(hs.projectId);
    if (!p) continue;
    const severity: 'INFO' | 'WARNING' | 'CRITICAL' =
      hs.status === 'AT_RISK' || hs.status === 'STALLED'
        ? 'CRITICAL'
        : hs.status === 'SLOWING'
          ? 'WARNING'
          : 'INFO';
    const lastMeaningfulAt = daysAgoIso(clock, hs.daysInactive);
    const snap: HealthSnapshot = {
      id: `hs-${hs.projectId}-latest`,
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      projectId: hs.projectId,
      programmeId: p.programmeId,
      category: p.category,
      verticals: [p.primaryVertical, ...p.secondaryVerticals],
      computedAt: now,
      status: hs.status,
      score: null,
      reasons: [
        {
          code: hs.ipAlert ? 'IP_HOLD_PUBLIC_REPO' : hs.status,
          text: hs.reason,
          severity,
        },
      ],
      inputs: {
        daysSinceMeaningfulActivity: hs.daysInactive,
        overdueMilestones: 0,
        missedCheckIns: hs.missed,
        consecutiveMissedCheckIns: hs.missed,
        latestCheckInStatus: hs.missed > 0 ? 'MISSED' : 'ON_TRACK',
        openFairnessFlags: hs.projectId === 'proj-sw-bba-pos' || hs.projectId === 'proj-sw-kirana' ? 1 : 0,
        gitSyncStatus: 'OK',
        ipHoldPublicRepoAlert: hs.ipAlert,
      },
    };
    await repos.healthSnapshots.insert(snap);
    await repos.projects.update({
      ...p,
      currentHealthStatus: hs.status,
      lastMeaningfulActivityAt: lastMeaningfulAt,
      updatedAt: now,
    });
  }

  // 8. Owner opt-in UNDERSTANDING_ANALYSIS consents on 4 SOFTWARE projects
  const uaConsents: Array<{ id: string; userId: string; projectId: string }> = [
    { id: 'consent-ua-vp', userId: 'u-ananya', projectId: 'proj-vyaparpulse' },
    { id: 'consent-ua-kirana', userId: 'u-aarav', projectId: 'proj-sw-kirana' },
    { id: 'consent-ua-carbon', userId: 'u-rohan', projectId: 'proj-sw-carbon' },
    { id: 'consent-ua-agri', userId: 'u-rohan', projectId: 'proj-sw-agri-price' },
  ];
  for (const c of uaConsents) {
    await repos.consents.insert({
      id: c.id,
      instituteId,
      createdAt: daysAgoIso(clock, 30),
      updatedAt: daysAgoIso(clock, 30),
      createdBy: c.userId,
      userId: c.userId,
      purpose: 'UNDERSTANDING_ANALYSIS',
      guardianRef: null,
      givenAt: daysAgoIso(clock, 30),
      withdrawnAt: null,
      policyVersion: '2026-12.v1',
    });
  }

  // 9. Seeded Understanding Runs: 2 runs on proj-vyaparpulse (for diff/trend) + 800-node graph on proj-sw-agri-price
  if (understanding) {
    const ananya = await repos.users.getById('u-ananya');
    const rohan = await repos.users.getById('u-rohan');
    if (ananya && (await repos.projects.getById('proj-vyaparpulse'))) {
      const ananyaActor = {
        user: ananya,
        roleAssignments: [],
        projectRoles: { 'proj-vyaparpulse': 'OWNER' as const },
        grants: [],
        mfaClaim: false,
        sessionId: 'seed-ua-1',
        ip: '127.0.0.1',
      };
      await understanding.startRun(ananyaActor, {
        projectId: 'proj-vyaparpulse',
        mode: 'IMPORT',
        summaryProvider: 'NONE',
        rawGraphJson: JSON.stringify(webAppFixture),
        sourcePath: '.ua/knowledge-graph.json',
        commitSha: 'a1b2c3d',
        branch: 'main',
      });
      await understanding.startRun(ananyaActor, {
        projectId: 'proj-vyaparpulse',
        mode: 'IMPORT',
        summaryProvider: 'NONE',
        rawGraphJson: generateSecondVersionWebAppJson(),
        sourcePath: '.ua/knowledge-graph.json',
        commitSha: 'e4f5g6h',
        branch: 'main',
        forceRerun: true,
      });
    }
    if (rohan && (await repos.projects.getById('proj-sw-agri-price'))) {
      const rohanActor = {
        user: rohan,
        roleAssignments: [],
        projectRoles: { 'proj-sw-agri-price': 'OWNER' as const },
        grants: [],
        mfaClaim: false,
        sessionId: 'seed-ua-2',
        ip: '127.0.0.1',
      };
      await understanding.startRun(rohanActor, {
        projectId: 'proj-sw-agri-price',
        mode: 'IMPORT',
        summaryProvider: 'NONE',
        rawGraphJson: generateLargeSyntheticGraphJson(800),
        sourcePath: '.ua/knowledge-graph.json',
        commitSha: '800node1',
        branch: 'main',
      });
    }
  }
}
