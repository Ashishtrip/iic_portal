// Explainable Project Health Engine (§7, §8).
// Category-specific ActivityProfiles + configurable HealthRules + Needs-Attention view.
// Worst status wins. Signals only — never auto-grades students.

import { projectToPolicyResource } from '../activity/activityService';
import { generateUuid } from '../crypto';
import { AppError } from '../errors';
import { DomainEventBus } from '../events';
import { NotificationService } from '../foundation/notificationService';
import { allow, resolveActiveAssignments } from '../policy/policy';
import { RepositoryBundle } from '../repositories/interfaces';
import { diffCalendarDays, nowUtcIso, toIstCalendarDate } from '../time';
import {
  ActivityProfile,
  HealthReason,
  HealthRule,
  HealthSnapshot,
  HealthStatus,
  NeedsAttentionItem,
  NeedsAttentionResponse,
  ProjectCategory,
  SessionActor,
} from '../types';

const STATUS_SEVERITY: Record<HealthStatus, number> = {
  HEALTHY: 0,
  NOT_STARTED: 1,
  SLOWING: 2,
  STALLED: 3,
  AT_RISK: 4,
};

export function createStarterActivityProfiles(instituteId: string, now: string): ActivityProfile[] {
  return [
    {
      id: `ap-sw-${instituteId}`,
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      category: 'SOFTWARE',
      meaningfulEventTypes: [
        'COMMITS_PUSHED',
        'PR_MERGED',
        'RELEASE_PUBLISHED',
        'FILE_VERSION_ADDED',
        'MILESTONE_COMPLETED',
        'UNDERSTANDING_RUN_COMPLETED',
        'IPR_STAGE_PROGRESS',
      ],
      weights: {
        COMMITS_PUSHED: 1,
        PR_MERGED: 2,
        RELEASE_PUBLISHED: 3,
        FILE_VERSION_ADDED: 1,
        MILESTONE_COMPLETED: 3,
        UNDERSTANDING_RUN_COMPLETED: 1,
        IPR_STAGE_PROGRESS: 2,
      },
      expectedMilestonesByVertical: {
        STARTUP: ['Customer Discovery', 'MVP', 'Pilot'],
        INNOVATION: ['Ideation', 'Prototype', 'User Test', 'Showcase'],
        RD: ['Literature Review', 'Data Collection', 'Analysis', 'Draft', 'Review', 'Submission'],
        IPR: ['Idea Disclosure', 'Draft 1', 'Draft 2', 'Filing Ready'],
      },
      description: 'GitHub commits/PR merges/releases, file versions, milestones, and material architecture updates.',
      active: true,
    },
    {
      id: `ap-hw-${instituteId}`,
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      category: 'HARDWARE',
      meaningfulEventTypes: [
        'BOM_UPDATED',
        'TEST_RESULT_UPLOADED',
        'PROTOTYPE_STAGE_CHANGED',
        'FILE_VERSION_ADDED',
        'MILESTONE_COMPLETED',
        'IPR_STAGE_PROGRESS',
      ],
      weights: {
        BOM_UPDATED: 2,
        TEST_RESULT_UPLOADED: 3,
        PROTOTYPE_STAGE_CHANGED: 3,
        FILE_VERSION_ADDED: 1,
        MILESTONE_COMPLETED: 3,
        IPR_STAGE_PROGRESS: 2,
      },
      expectedMilestonesByVertical: {
        STARTUP: ['Customer Discovery', 'MVP', 'Pilot'],
        INNOVATION: ['Ideation', 'Prototype', 'User Test', 'Showcase'],
        RD: ['Literature Review', 'Data Collection', 'Analysis', 'Draft', 'Review', 'Submission'],
        IPR: ['Idea Disclosure', 'Draft 1', 'Draft 2', 'Filing Ready'],
      },
      description: 'BOM updates, test results, prototype stage changes, design/firmware uploads, and milestones.',
      active: true,
    },
    {
      id: `ap-th-${instituteId}`,
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      category: 'THESIS_WHITE_PAPER',
      meaningfulEventTypes: [
        'DRAFT_SAVED',
        'DRAFT_SUBMITTED',
        'FILE_VERSION_ADDED',
        'SUPERVISOR_FEEDBACK_ADDED',
        'SIMILARITY_REPORT_ADDED',
        'MILESTONE_COMPLETED',
        'IPR_STAGE_PROGRESS',
      ],
      weights: {
        DRAFT_SAVED: 1,
        DRAFT_SUBMITTED: 2,
        FILE_VERSION_ADDED: 1,
        SUPERVISOR_FEEDBACK_ADDED: 2,
        SIMILARITY_REPORT_ADDED: 2,
        MILESTONE_COMPLETED: 3,
        IPR_STAGE_PROGRESS: 2,
      },
      expectedMilestonesByVertical: {
        STARTUP: ['Customer Discovery', 'MVP', 'Pilot'],
        INNOVATION: ['Ideation', 'Prototype', 'User Test', 'Showcase'],
        RD: ['Literature Review', 'Data Collection', 'Analysis', 'Draft', 'Review', 'Submission'],
        IPR: ['Idea Disclosure', 'Draft 1', 'Draft 2', 'Filing Ready'],
      },
      description: 'Manuscript drafts/uploads, supervisor feedback, similarity reports, and milestones.',
      active: true,
    },
  ];
}

export function createStarterHealthRule(instituteId: string, now: string): HealthRule {
  return {
    id: `hr-default-${instituteId}`,
    instituteId,
    createdAt: now,
    updatedAt: now,
    createdBy: 'system',
    scopeType: 'DEFAULT',
    scopeId: 'DEFAULT',
    notStartedAfterDays: 7,
    healthyMaxInactiveDays: 14,
    slowingMaxInactiveDays: 29,
    stalledAfterDays: 30,
    slowingOverdueMilestones: 1,
    atRiskOverdueMilestones: 2,
    slowingMissedCheckIns: 1,
    atRiskConsecutiveMissedCheckIns: 2,
    alertCooldownHours: 168,
    active: true,
  };
}

export class HealthService {
  // Tracks last notification timestamp per `${projectId}:${status}` to enforce cool-down
  private readonly lastAlertAt = new Map<string, number>();

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly notifications: NotificationService,
    private readonly events: DomainEventBus,
    private readonly clock: () => Date = () => new Date()
  ) {}

  async resolveProfile(instituteId: string, category: ProjectCategory): Promise<ActivityProfile> {
    const profiles = (await this.repos.activityProfiles.list()).filter(
      (p) => p.instituteId === instituteId && p.active && p.category === category
    );
    if (profiles[0]) return profiles[0];
    return createStarterActivityProfiles(instituteId, nowUtcIso(this.clock)).find(
      (p) => p.category === category
    )!;
  }

  async resolveRule(instituteId: string, programmeId: string, category: ProjectCategory): Promise<HealthRule> {
    const rules = (await this.repos.healthRules.list()).filter(
      (r) => r.instituteId === instituteId && r.active
    );
    const progMatch = rules.find((r) => r.scopeType === 'PROGRAMME' && r.scopeId === programmeId);
    if (progMatch) return progMatch;
    const catMatch = rules.find((r) => r.scopeType === 'CATEGORY' && r.scopeId === category);
    if (catMatch) return catMatch;
    const defMatch = rules.find((r) => r.scopeType === 'DEFAULT');
    return defMatch ?? createStarterHealthRule(instituteId, nowUtcIso(this.clock));
  }

  async computeProjectHealth(
    projectId: string,
    options?: { skipNotifications?: boolean; persist?: boolean }
  ): Promise<HealthSnapshot | null> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) return null;
    if (project.archived || project.status === 'COMPLETED') {
      return null;
    }

    const now = nowUtcIso(this.clock);
    const todayIst = toIstCalendarDate(now);
    const profile = await this.resolveProfile(project.instituteId, project.category);
    const rule = await this.resolveRule(project.instituteId, project.programmeId, project.category);

    const events = await this.repos.activityEvents.listByProject(project.id);
    const meaningfulSet = new Set(profile.meaningfulEventTypes);
    const meaningfulEvents = events.filter((e) => {
      if (!meaningfulSet.has(e.type)) return false;
      // Only count understanding runs as meaningful when materialChange !== false
      if (e.type === 'UNDERSTANDING_RUN_COMPLETED' && e.meta.materialChange === false) {
        return false;
      }
      return true;
    });
    const latestMeaningful = meaningfulEvents.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0] ?? null;

    const daysSinceMeaningfulActivity = latestMeaningful
      ? Math.max(0, diffCalendarDays(toIstCalendarDate(latestMeaningful.occurredAt), todayIst))
      : null;

    const milestones = (await this.repos.milestones.list()).filter((m) => m.projectId === project.id);
    const overdueMilestones = milestones.filter(
      (m) => m.status !== 'COMPLETED' && m.dueDate < todayIst
    ).length;

    const checkIns = (await this.repos.checkIns.listByProject(project.id)).sort((a, b) =>
      b.dueOn.localeCompare(a.dueOn)
    );
    const missedCheckIns = checkIns.filter((c) => c.status === 'MISSED').length;
    let consecutiveMissed = 0;
    for (const c of checkIns) {
      if (c.status === 'MISSED') consecutiveMissed += 1;
      else if (c.status !== 'SCHEDULED') break;
    }
    const latestCompletedOrMissed = checkIns.find((c) => c.status !== 'SCHEDULED') ?? null;
    const latestCheckInStatus = latestCompletedOrMissed?.status ?? null;

    const openFairnessFlags = (await this.repos.fairnessFlags.list()).filter(
      (f) => f.projectId === project.id && f.mentorTaskStatus === 'OPEN'
    ).length;

    const activeLink = (await this.repos.gitLinks.list()).find(
      (l) => l.projectId === project.id && l.active
    );
    const gitSyncStatus = activeLink?.syncStatus ?? null;
    const ipHoldPublicRepoAlert = Boolean(project.ipHoldPublicRepoAlert || (project.ipHold && activeLink?.isPublic));

    const reasons: HealthReason[] = [];
    const statusRef: { value: HealthStatus } = { value: 'HEALTHY' };
    const escalate = (next: HealthStatus) => {
      if (STATUS_SEVERITY[next] > STATUS_SEVERITY[statusRef.value]) {
        statusRef.value = next;
      }
    };

    const projectAgeDays = Math.max(0, diffCalendarDays(toIstCalendarDate(project.createdAt), todayIst));

    if (daysSinceMeaningfulActivity === null) {
      if (projectAgeDays > rule.notStartedAfterDays) {
        escalate('NOT_STARTED');
        reasons.push({
          code: 'NOT_STARTED_GRACE_EXCEEDED',
          text: `No meaningful ${project.category} activity yet (${projectAgeDays} day(s) since creation).`,
          severity: 'WARNING',
        });
      } else {
        reasons.push({
          code: 'RECENT_MEANINGFUL_ACTIVITY',
          text: `Project recently created (${projectAgeDays} day(s) ago); within ${rule.notStartedAfterDays}-day grace window.`,
          severity: 'INFO',
        });
      }
    } else if (daysSinceMeaningfulActivity >= rule.stalledAfterDays) {
      escalate('STALLED');
      reasons.push({
        code: 'ACTIVITY_STALLED',
        text: `No meaningful ${project.category} activity for ${daysSinceMeaningfulActivity} days (threshold: ${rule.stalledAfterDays}d).`,
        severity: 'CRITICAL',
      });
    } else if (daysSinceMeaningfulActivity > rule.healthyMaxInactiveDays) {
      escalate('SLOWING');
      reasons.push({
        code: 'ACTIVITY_SLOWING',
        text: `No meaningful ${project.category} activity for ${daysSinceMeaningfulActivity} days (threshold: ${rule.healthyMaxInactiveDays + 1}-${rule.slowingMaxInactiveDays}d).`,
        severity: 'WARNING',
      });
    } else {
      reasons.push({
        code: 'RECENT_MEANINGFUL_ACTIVITY',
        text: `Meaningful ${project.category} activity recorded ${daysSinceMeaningfulActivity} day(s) ago.`,
        severity: 'INFO',
      });
    }

    if (overdueMilestones >= rule.atRiskOverdueMilestones) {
      escalate('AT_RISK');
      reasons.push({
        code: 'MULTIPLE_OVERDUE_MILESTONES',
        text: `${overdueMilestones} overdue milestones (threshold: ${rule.atRiskOverdueMilestones}).`,
        severity: 'CRITICAL',
      });
    } else if (overdueMilestones >= rule.slowingOverdueMilestones) {
      escalate('SLOWING');
      reasons.push({
        code: 'OVERDUE_MILESTONE',
        text: `${overdueMilestones} overdue milestone.`,
        severity: 'WARNING',
      });
    }

    if (consecutiveMissed >= rule.atRiskConsecutiveMissedCheckIns) {
      escalate('AT_RISK');
      reasons.push({
        code: 'CONSECUTIVE_MISSED_CHECKINS',
        text: `${consecutiveMissed} consecutive missed mentor check-ins.`,
        severity: 'CRITICAL',
      });
    } else if (missedCheckIns >= rule.slowingMissedCheckIns) {
      escalate('SLOWING');
      reasons.push({
        code: 'MISSED_CHECKIN',
        text: `${missedCheckIns} missed mentor check-in.`,
        severity: 'WARNING',
      });
    }

    if (latestCheckInStatus === 'AT_RISK' || latestCheckInStatus === 'BLOCKED') {
      escalate('AT_RISK');
      reasons.push({
        code: 'CHECKIN_AT_RISK_OR_BLOCKED',
        text: `Latest mentor check-in status is ${latestCheckInStatus}.`,
        severity: 'CRITICAL',
      });
    }

    if (ipHoldPublicRepoAlert) {
      escalate('AT_RISK');
      reasons.push({
        code: 'IP_HOLD_PUBLIC_REPO',
        text: 'Project is on IP Hold with a PUBLIC linked GitHub repository.',
        severity: 'CRITICAL',
      });
    }

    if (gitSyncStatus === 'ERROR' || gitSyncStatus === 'REVOKED' || gitSyncStatus === 'NOT_FOUND') {
      reasons.push({
        code: 'GIT_SYNC_ERROR',
        text: `Linked GitHub repository sync status is ${gitSyncStatus}.`,
        severity: 'WARNING',
      });
    }

    const status: HealthStatus = statusRef.value;
    const prevSnapshot = await this.repos.healthSnapshots.getLatestForProject(project.id);
    const snapshot: HealthSnapshot = {
      id: generateUuid(),
      instituteId: project.instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      projectId: project.id,
      programmeId: project.programmeId,
      category: project.category,
      verticals: [project.primaryVertical, ...project.secondaryVerticals],
      computedAt: now,
      status,
      score: null, // Signals, not scores
      reasons,
      inputs: {
        daysSinceMeaningfulActivity,
        overdueMilestones,
        missedCheckIns,
        consecutiveMissedCheckIns: consecutiveMissed,
        latestCheckInStatus,
        openFairnessFlags,
        gitSyncStatus,
        ipHoldPublicRepoAlert,
      },
    };

    if (options?.persist !== false) {
      await this.repos.healthSnapshots.insert(snapshot);
      await this.repos.projects.update({
        ...project,
        currentHealthStatus: status,
        stalled: status === 'STALLED',
        lastMeaningfulActivityAt: latestMeaningful?.occurredAt ?? project.lastMeaningfulActivityAt ?? null,
        updatedAt: now,
      });
    }

    // Emit notification ONLY on status change to SLOWING/STALLED/AT_RISK and outside cool-down
    const prevStatus = prevSnapshot?.status ?? project.currentHealthStatus ?? null;
    if (
      !options?.skipNotifications &&
      prevStatus !== status &&
      (status === 'SLOWING' || status === 'STALLED' || status === 'AT_RISK')
    ) {
      const cooldownKey = `${project.id}:${status}`;
      const lastMs = this.lastAlertAt.get(cooldownKey) ?? 0;
      const nowMs = this.clock().getTime();
      if (nowMs - lastMs >= rule.alertCooldownHours * 3600 * 1000) {
        this.lastAlertAt.set(cooldownKey, nowMs);
        const members = (await this.repos.projectMembers.list()).filter(
          (m) => m.projectId === project.id && m.active
        );
        const notifType =
          status === 'AT_RISK'
            ? 'PROJECT_AT_RISK'
            : status === 'STALLED'
              ? 'PROJECT_STALLED'
              : 'PROJECT_SLOWING';
        const topReasonText = reasons[0]?.text ?? `Project health changed to ${status}.`;
        for (const m of members) {
          await this.notifications.notify({
            instituteId: project.instituteId,
            userId: m.userId,
            type: notifType,
            title: `${project.code} is now ${status}`,
            body: topReasonText,
            refType: 'PROJECT',
            refId: project.id,
          });
        }
        // Notify scoped leads for STALLED and AT_RISK
        if (status === 'STALLED' || status === 'AT_RISK') {
          const assignments = resolveActiveAssignments(
            await this.repos.roleAssignments.list(),
            this.clock()
          ).filter(
            (a) =>
              a.instituteId === project.instituteId &&
              (a.role === 'INNOVATION_HEAD' || a.role === 'VERTICAL_LEAD') &&
              ((a.scopeType === 'PROGRAMME' && a.scopeId === project.programmeId) ||
                (a.scopeType === 'VERTICAL' &&
                  [project.primaryVertical, ...project.secondaryVerticals].includes(a.scopeId)))
          );
          for (const a of assignments) {
            await this.notifications.notify({
              instituteId: project.instituteId,
              userId: a.userId,
              type: notifType,
              title: `Attention needed: ${project.code} (${status})`,
              body: topReasonText,
              refType: 'PROJECT',
              refId: project.id,
            });
          }
        }
        await this.events.publish({
          type: 'health.status_changed',
          at: now,
          instituteId: project.instituteId,
          actorId: 'system',
          payload: { projectId: project.id, from: prevStatus, to: status },
        });
      }
    }

    return snapshot;
  }

  async computeAllHealth(instituteId: string): Promise<{ evaluated: number; skipped: number }> {
    const projects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === instituteId && !p.deletedAt
    );
    let evaluated = 0;
    let skipped = 0;
    for (const p of projects) {
      const snap = await this.computeProjectHealth(p.id);
      if (snap) evaluated += 1;
      else skipped += 1;
    }
    return { evaluated, skipped };
  }

  async getProjectHealth(actor: SessionActor, projectId: string): Promise<HealthSnapshot | null> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const iprLinked = (await this.repos.iprRequests.listByProject(project.id)).length > 0;
    const canView =
      allow(actor, 'activity.view', projectToPolicyResource(project, iprLinked), { asOf: this.clock() }).allowed ||
      allow(actor, 'needs_attention.view', projectToPolicyResource(project, iprLinked), { asOf: this.clock() }).allowed;
    if (!canView) throw new AppError('NOT_FOUND', 'Project not found.');
    return this.repos.healthSnapshots.getLatestForProject(projectId);
  }

  async getProjectHealthHistory(actor: SessionActor, projectId: string): Promise<HealthSnapshot[]> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const iprLinked = (await this.repos.iprRequests.listByProject(project.id)).length > 0;
    const canView =
      allow(actor, 'activity.view', projectToPolicyResource(project, iprLinked), { asOf: this.clock() }).allowed ||
      allow(actor, 'needs_attention.view', projectToPolicyResource(project, iprLinked), { asOf: this.clock() }).allowed;
    if (!canView) throw new AppError('NOT_FOUND', 'Project not found.');
    return this.repos.healthSnapshots.listByProject(projectId);
  }

  // Scoped Needs-Attention view (§8): counts equal list lengths; hidden rows only as totals.
  async getNeedsAttention(
    actor: SessionActor,
    filters?: { programmeId?: string; category?: ProjectCategory; vertical?: string; status?: HealthStatus }
  ): Promise<NeedsAttentionResponse> {
    const allProjects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === actor.user.instituteId && !p.deletedAt && !p.archived && p.status !== 'COMPLETED'
    );
    const members = await this.repos.projectMembers.list();
    const iprs = await this.repos.iprRequests.list();

    const items: NeedsAttentionItem[] = [];
    let hiddenOutOfScopeCount = 0;
    const countsByStatus: Record<HealthStatus, number> = {
      NOT_STARTED: 0,
      HEALTHY: 0,
      SLOWING: 0,
      STALLED: 0,
      AT_RISK: 0,
    };

    for (const p of allProjects) {
      const iprLinked = iprs.some((r) => r.projectId === p.id);
      const resource = projectToPolicyResource(p, iprLinked);
      const decision = allow(actor, 'needs_attention.view', resource, { asOf: this.clock() });
      const snap = await this.repos.healthSnapshots.getLatestForProject(p.id);
      const status = snap?.status ?? p.currentHealthStatus ?? 'HEALTHY';

      if (!decision.allowed) {
        if (status === 'AT_RISK' || status === 'STALLED' || status === 'SLOWING') {
          hiddenOutOfScopeCount += 1;
        }
        continue;
      }

      if (filters?.programmeId && p.programmeId !== filters.programmeId && !p.coProgrammeIds.includes(filters.programmeId)) {
        continue;
      }
      if (filters?.category && p.category !== filters.category) continue;
      if (filters?.vertical && p.primaryVertical !== filters.vertical && !p.secondaryVerticals.includes(filters.vertical)) {
        continue;
      }
      if (filters?.status && status !== filters.status) continue;

      countsByStatus[status] += 1;
      if (status === 'HEALTHY') continue;

      const mentorIds = members
        .filter((m) => m.projectId === p.id && m.active && m.projectRole === 'MENTOR')
        .map((m) => m.userId);
      const lastCheckIn = (await this.repos.checkIns.listByProject(p.id)).find((c) => c.completedOn);

      items.push({
        projectId: p.id,
        projectCode: p.code,
        projectTitle: p.title,
        programmeId: p.programmeId,
        category: p.category,
        verticals: [p.primaryVertical, ...p.secondaryVerticals],
        status,
        daysStalled: snap?.inputs.daysSinceMeaningfulActivity ?? 0,
        topReason: snap?.reasons[0] ?? null,
        mentorIds,
        lastCheckInDate: lastCheckIn?.completedOn ?? null,
      });
    }

    items.sort(
      (a, b) =>
        STATUS_SEVERITY[b.status] - STATUS_SEVERITY[a.status] ||
        b.daysStalled - a.daysStalled ||
        a.projectCode.localeCompare(b.projectCode)
    );

    return {
      items,
      countInScope: items.length,
      hiddenOutOfScopeCount,
      countsByStatus,
    };
  }
}
