// Derived Contribution Summary & Advisory Fairness Flags Service (§5).
// Dynamic join with verified GitIdentity (no ActivityEvent mutation!).
// Under-18 display masking & withdrawn consent anonymisation.
// All fairness flags are ADVISORY ONLY with explicit "not evidence of wrongdoing" disclaimers.

import { projectToPolicyResource } from '../activity/activityService';
import { generateUuid } from '../crypto';
import { AppError } from '../errors';
import { NotificationService } from '../foundation/notificationService';
import { allow } from '../policy/policy';
import { RepositoryBundle } from '../repositories/interfaces';
import { diffCalendarDays, nowUtcIso, toIstCalendarDate } from '../time';
import {
  ActivityEvent,
  ContributionPeriod,
  ContributionSummary,
  FairnessFlag,
  FairnessThresholds,
  PortalActivityEventType,
  SessionActor,
} from '../types';

export const FAIRNESS_DISCLAIMER =
  'Advisory context signal only — not evidence of wrongdoing, and never a student grade or penalty.';

export const DEFAULT_FAIRNESS_THRESHOLDS: FairnessThresholds = {
  dominanceSharePct: 75,
  dominanceMinEvents: 8,
  inactiveDays: 21,
  lateBurstWindowDays: 3,
  lateBurstSharePct: 70,
  lateBurstMinEvents: 5,
};

function periodCutoffMs(period: ContributionPeriod, now: Date): number | null {
  if (period === 'all') return null;
  const days = period === 'week' ? 7 : period === 'month' ? 30 : 90;
  return now.getTime() - days * 86400 * 1000;
}

export class ContributionService {
  private readonly thresholds: FairnessThresholds;

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly notifications: NotificationService,
    thresholds?: Partial<FairnessThresholds>,
    private readonly clock: () => Date = () => new Date()
  ) {
    this.thresholds = { ...DEFAULT_FAIRNESS_THRESHOLDS, ...thresholds };
  }

  async computeForProject(
    projectId: string,
    period: ContributionPeriod = 'all'
  ): Promise<ContributionSummary[]> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) return [];
    const now = this.clock();
    const nowIso = nowUtcIso(this.clock);
    const cutoff = periodCutoffMs(period, now);

    const events = (await this.repos.activityEvents.listByProject(projectId)).filter(
      (e) => cutoff === null || new Date(e.occurredAt).getTime() >= cutoff
    );

    const identities = (await this.repos.gitIdentities.list()).filter(
      (i) => i.instituteId === project.instituteId
    );
    const verifiedMap = new Map<string, string>();
    const withdrawnSet = new Set<string>();
    for (const id of identities) {
      if (id.consentWithdrawnAt) withdrawnSet.add(id.githubLogin.toLowerCase());
      else if (id.active && id.verifiedAt) verifiedMap.set(id.githubLogin.toLowerCase(), id.userId);
    }

    const consents = await this.repos.consents.list();
    const withdrawnUserIds = new Set(
      consents
        .filter((c) => c.purpose === 'GIT_METADATA_MONITORING' && c.withdrawnAt)
        .map((c) => c.userId)
    );

    interface Bucket {
      memberUserId: string | null;
      externalActor: string | null;
      portalEventsByType: Partial<Record<PortalActivityEventType, number>>;
      githubCommits: number;
      githubPrsOpened: number;
      githubPrsMerged: number;
      githubReleases: number;
      githubIssues: number;
      totalActivityUnits: number;
      anonymised: boolean;
    }

    const buckets = new Map<string, Bucket>();
    const ensure = (key: string, memberUserId: string | null, externalActor: string | null, anonymised: boolean): Bucket => {
      if (!buckets.has(key)) {
        buckets.set(key, {
          memberUserId,
          externalActor,
          portalEventsByType: {},
          githubCommits: 0,
          githubPrsOpened: 0,
          githubPrsMerged: 0,
          githubReleases: 0,
          githubIssues: 0,
          totalActivityUnits: 0,
          anonymised,
        });
      }
      return buckets.get(key)!;
    };

    for (const ev of events) {
      let resolvedUserId: string | null = ev.actorUserId ?? null;
      let extActor: string | null = ev.externalActor ?? null;
      let anonymised = false;

      if (!resolvedUserId && extActor) {
        const lower = extActor.toLowerCase();
        if (withdrawnSet.has(lower)) {
          anonymised = true;
          extActor = 'withdrawn';
        } else if (verifiedMap.has(lower)) {
          resolvedUserId = verifiedMap.get(lower)!;
          extActor = null;
        }
      }

      if (resolvedUserId && withdrawnUserIds.has(resolvedUserId)) {
        anonymised = true;
        resolvedUserId = null;
        extActor = 'withdrawn';
      }

      const key = anonymised ? 'anon:withdrawn' : resolvedUserId ? `u:${resolvedUserId}` : `ext:${extActor ?? 'unknown'}`;
      const b = ensure(key, resolvedUserId, extActor, anonymised);

      if (ev.source === 'PORTAL') {
        const t = ev.type as PortalActivityEventType;
        b.portalEventsByType[t] = (b.portalEventsByType[t] ?? 0) + 1;
        b.totalActivityUnits += 1;
      } else {
        if (ev.type === 'COMMITS_PUSHED') {
          const c = Number(ev.meta.commitCount ?? 1);
          b.githubCommits += c;
          b.totalActivityUnits += c;
        } else if (ev.type === 'PR_OPENED') {
          b.githubPrsOpened += 1;
          b.totalActivityUnits += 1;
        } else if (ev.type === 'PR_MERGED') {
          b.githubPrsMerged += 1;
          b.totalActivityUnits += 1;
        } else if (ev.type === 'RELEASE_PUBLISHED') {
          b.githubReleases += 1;
          b.totalActivityUnits += 1;
        } else if (ev.type === 'ISSUE_OPENED' || ev.type === 'ISSUE_CLOSED') {
          b.githubIssues += 1;
          b.totalActivityUnits += 1;
        }
      }
    }

    const totalAll = Array.from(buckets.values()).reduce((s, b) => s + b.totalActivityUnits, 0);
    const periodKey = `${nowIso.slice(0, 10)}:${period}`;

    return Array.from(buckets.values())
      .map((b) => ({
        id: `cs_${projectId}_${period}_${b.memberUserId ?? b.externalActor ?? 'anon'}`,
        instituteId: project.instituteId,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: 'system',
        projectId,
        memberUserId: b.memberUserId,
        externalActor: b.externalActor,
        period,
        periodKey,
        portalEventsByType: b.portalEventsByType,
        githubCommits: b.githubCommits,
        githubPrsOpened: b.githubPrsOpened,
        githubPrsMerged: b.githubPrsMerged,
        githubReleases: b.githubReleases,
        githubIssues: b.githubIssues,
        totalActivityUnits: b.totalActivityUnits,
        sharePct: totalAll > 0 ? Math.round((b.totalActivityUnits / totalAll) * 100) : 0,
        anonymised: b.anonymised,
        computedAt: nowIso,
      }))
      .sort((a, b) => b.totalActivityUnits - a.totalActivityUnits);
  }

  async evaluateFairnessFlags(projectId: string): Promise<FairnessFlag[]> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt || project.archived) return [];
    const nowIso = nowUtcIso(this.clock);
    const todayIst = toIstCalendarDate(nowIso);
    const periodKey = nowIso.slice(0, 7); // YYYY-MM

    const existing = (await this.repos.fairnessFlags.list()).filter(
      (f) => f.projectId === projectId && f.periodKey === periodKey
    );
    const hasFlag = (type: FairnessFlag['type'], userId?: string | null) =>
      existing.some((f) => f.type === type && (f.affectedUserId ?? null) === (userId ?? null));

    const summaries = await this.computeForProject(projectId, 'quarter');
    const totalUnits = summaries.reduce((s, x) => s + x.totalActivityUnits, 0);
    const created: FairnessFlag[] = [];

    const mentors = (await this.repos.projectMembers.list()).filter(
      (m) => m.projectId === projectId && m.active && m.projectRole === 'MENTOR'
    );
    const studentMembers = (await this.repos.projectMembers.list()).filter(
      (m) =>
        m.projectId === projectId &&
        m.active &&
        (m.projectRole === 'OWNER' || m.projectRole === 'CONTRIBUTOR')
    );

    const recordFlag = async (
      type: FairnessFlag['type'],
      explanation: string,
      affectedUserId?: string | null,
      externalActor?: string | null
    ) => {
      if (hasFlag(type, affectedUserId)) return;
      const flag: FairnessFlag = {
        id: generateUuid(),
        instituteId: project.instituteId,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: 'system',
        projectId,
        type,
        severity: 'ADVISORY',
        periodKey,
        affectedUserId: affectedUserId ?? null,
        externalActor: externalActor ?? null,
        explanation,
        disclaimer: FAIRNESS_DISCLAIMER,
        mentorTaskStatus: 'OPEN',
      };
      await this.repos.fairnessFlags.insert(flag);
      created.push(flag);
      for (const m of mentors) {
        await this.notifications.notify({
          instituteId: project.instituteId,
          userId: m.userId,
          type: 'FAIRNESS_FLAG_TASK',
          title: `Advisory check-in prompt: ${project.code}`,
          body: `${explanation} (${FAIRNESS_DISCLAIMER})`,
          refType: 'PROJECT',
          refId: projectId,
        });
      }
    };

    // 1. SINGLE_CONTRIBUTOR_DOMINANCE
    if (studentMembers.length > 1 && totalUnits >= this.thresholds.dominanceMinEvents) {
      const top = summaries[0];
      if (top && top.sharePct >= this.thresholds.dominanceSharePct) {
        await recordFlag(
          'SINGLE_CONTRIBUTOR_DOMINANCE',
          `One contributor accounts for ${top.sharePct}% of recorded activity units (${top.totalActivityUnits}/${totalUnits}).`,
          top.memberUserId,
          top.externalActor
        );
      }
    }

    // 2. UNMAPPED_COMMITS_PRESENT
    const unmapped = summaries.filter((s) => !s.memberUserId && s.externalActor && s.externalActor !== 'withdrawn');
    if (unmapped.length > 0) {
      await recordFlag(
        'UNMAPPED_COMMITS_PRESENT',
        `${unmapped.length} external GitHub login(s) have unmapped activity on this project.`,
        null,
        unmapped[0].externalActor
      );
    }

    // 3. INACTIVE_MEMBER
    const events = await this.repos.activityEvents.listByProject(projectId);
    for (const sm of studentMembers) {
      const latestForMember = events
        .filter((e) => e.actorUserId === sm.userId)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
      const daysIdle = latestForMember
        ? diffCalendarDays(toIstCalendarDate(latestForMember.occurredAt), todayIst)
        : diffCalendarDays(toIstCalendarDate(sm.createdAt), todayIst);
      if (daysIdle >= this.thresholds.inactiveDays && events.length >= 3) {
        await recordFlag(
          'INACTIVE_MEMBER',
          `Team member has no recorded activity in the past ${daysIdle} day(s). Consider a quick check-in.`,
          sm.userId
        );
      }
    }

    // 4. LATE_BURST (activity clustered right before an upcoming or recent milestone due date)
    const milestones = (await this.repos.milestones.list()).filter((m) => m.projectId === projectId);
    for (const ms of milestones) {
      const windowStart = new Date(new Date(`${ms.dueDate}T23:59:59Z`).getTime() - this.thresholds.lateBurstWindowDays * 86400 * 1000);
      const windowEnd = new Date(`${ms.dueDate}T23:59:59Z`);
      const beforeEvents = events.filter((e: ActivityEvent) => new Date(e.occurredAt) <= windowEnd);
      if (beforeEvents.length >= this.thresholds.lateBurstMinEvents) {
        const burstEvents = beforeEvents.filter((e) => new Date(e.occurredAt) >= windowStart);
        const pct = Math.round((burstEvents.length / beforeEvents.length) * 100);
        if (pct >= this.thresholds.lateBurstSharePct) {
          await recordFlag(
            'LATE_BURST',
            `${pct}% of recorded activity occurred within ${this.thresholds.lateBurstWindowDays} day(s) of milestone "${ms.title}".`
          );
          break;
        }
      }
    }

    return created;
  }

  async runNightlyBuild(instituteId: string): Promise<{ summariesBuilt: number; flagsCreated: number }> {
    const projects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === instituteId && !p.deletedAt && !p.archived
    );
    let summariesBuilt = 0;
    let flagsCreated = 0;
    for (const p of projects) {
      const summaries = await this.computeForProject(p.id, 'month');
      for (const s of summaries) {
        const existing = await this.repos.contributionSummaries.getById(s.id);
        if (existing) await this.repos.contributionSummaries.update(s);
        else await this.repos.contributionSummaries.insert(s);
        summariesBuilt += 1;
      }
      const flags = await this.evaluateFairnessFlags(p.id);
      flagsCreated += flags.length;
    }
    return { summariesBuilt, flagsCreated };
  }

  async getProjectContributions(
    actor: SessionActor,
    projectId: string,
    period: ContributionPeriod = 'month'
  ) {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const iprLinked = (await this.repos.iprRequests.listByProject(project.id)).length > 0;
    const decision = allow(actor, 'activity.view', projectToPolicyResource(project, iprLinked), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

    const summaries = await this.computeForProject(projectId, period);
    const flags = (await this.repos.fairnessFlags.list()).filter((f) => f.projectId === projectId);
    const isDetail = decision.level === 'OWN';

    if (!isDetail) {
      // Scoped monitors see ONLY team-level aggregates + advisory flags (no per-student names or handles).
      const teamTotals = summaries.reduce(
        (acc, s) => ({
          totalActivityUnits: acc.totalActivityUnits + s.totalActivityUnits,
          githubCommits: acc.githubCommits + s.githubCommits,
          githubPrsMerged: acc.githubPrsMerged + s.githubPrsMerged,
          contributorsCount: acc.contributorsCount + (s.totalActivityUnits > 0 ? 1 : 0),
        }),
        { totalActivityUnits: 0, githubCommits: 0, githubPrsMerged: 0, contributorsCount: 0 }
      );
      return {
        accessMode: 'AGGREGATES' as const,
        period,
        teamTotals,
        members: [],
        fairnessFlags: flags.map((f) => ({ ...f, affectedUserId: null, externalActor: null })),
        disclaimer: FAIRNESS_DISCLAIMER,
      };
    }

    // Mask under-18 external identities unless team/mentor (already OWN)
    const users = await this.repos.users.list();
    const userMap = new Map(users.map((u) => [u.id, u]));
    const members = summaries.map((s) => {
      const u = s.memberUserId ? userMap.get(s.memberUserId) : null;
      return {
        ...s,
        memberName: s.anonymised ? 'Withdrawn member' : u?.name ?? s.externalActor ?? 'Unmapped',
        isMinor: u?.dobBand === 'UNDER_18',
      };
    });

    return {
      accessMode: 'DETAIL' as const,
      period,
      teamTotals: null,
      members,
      fairnessFlags: flags,
      disclaimer: FAIRNESS_DISCLAIMER,
    };
  }
}
