// Structured Mentor Check-ins Service (§6):
// Scheduler with holiday pauses, 2-mentor completion, single student ack+reply,
// mentorPrivateNote isolation, immutable completed check-ins (+ amendments), overdue escalation,
// mentor workload view, and optional Understanding diff summary attachment for SOFTWARE projects.

import { ActivityService, projectToPolicyResource } from '../activity/activityService';
import { generateUuid } from '../crypto';
import { AppError } from '../errors';
import { DomainEventBus } from '../events';
import { NotificationService } from '../foundation/notificationService';
import { allow, resolveActiveAssignments } from '../policy/policy';
import { RepositoryBundle } from '../repositories/interfaces';
import { addCalendarOffset, diffCalendarDays, nowUtcIso, toIstCalendarDate } from '../time';
import { UnitOfWork } from '../tx/unitOfWork';
import {
  CheckIn,
  CheckInAmendment,
  CheckInSchedule,
  CheckInStatus,
  SessionActor,
  UnderstandingCheckInDiffSummary,
} from '../types';

export interface CheckInUnderstandingProvider {
  getCheckInDiffSummary(projectId: string): Promise<UnderstandingCheckInDiffSummary | null>;
}

export function createStarterCheckInSchedule(instituteId: string, now: string): CheckInSchedule {
  return {
    id: `cis-default-${instituteId}`,
    instituteId,
    createdAt: now,
    updatedAt: now,
    createdBy: 'system',
    scopeType: 'INSTITUTE',
    scopeId: 'ALL',
    frequencyDays: 14,
    graceDays: 3,
    remindDays: 2,
    holidayWindows: [
      { label: 'Winter Exam Window', startsOn: '2026-12-24', endsOn: '2027-01-05' },
    ],
    active: true,
  };
}

function isDateInHoliday(dateIst: string, schedule: CheckInSchedule): boolean {
  return schedule.holidayWindows.some((w) => dateIst >= w.startsOn && dateIst <= w.endsOn);
}

export class CheckInService {
  private understandingProvider: CheckInUnderstandingProvider | null = null;

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
    private readonly events: DomainEventBus,
    private readonly clock: () => Date = () => new Date()
  ) {}

  setUnderstandingProvider(provider: CheckInUnderstandingProvider): void {
    this.understandingProvider = provider;
  }

  async resolveSchedule(
    instituteId: string,
    programmeId: string,
    category: string,
    verticals: string[]
  ): Promise<CheckInSchedule> {
    const schedules = (await this.repos.checkInSchedules.list()).filter(
      (s) => s.instituteId === instituteId && s.active
    );
    const prog = schedules.find((s) => s.scopeType === 'PROGRAMME' && s.scopeId === programmeId);
    if (prog) return prog;
    const cat = schedules.find((s) => s.scopeType === 'CATEGORY' && s.scopeId === category);
    if (cat) return cat;
    const vert = schedules.find((s) => s.scopeType === 'VERTICAL' && verticals.includes(s.scopeId));
    if (vert) return vert;
    const def = schedules.find((s) => s.scopeType === 'INSTITUTE');
    return def ?? createStarterCheckInSchedule(instituteId, nowUtcIso(this.clock));
  }

  // Redact mentorPrivateNote and optionally summary per §6 & §11 permissions.
  private async redactCheckInForViewer(
    actor: SessionActor,
    project: import('../types').Project,
    checkIn: CheckIn
  ): Promise<Partial<CheckIn> & { understandingDiff?: UnderstandingCheckInDiffSummary | null }> {
    const resource = projectToPolicyResource(project);
    const isMentor = actor.projectRoles[project.id] === 'MENTOR';
    const isTeam = Boolean(actor.projectRoles[project.id]);
    const canSummary =
      isTeam ||
      allow(actor, 'checkin.summary.view', resource, { asOf: this.clock() }).allowed;

    const out: Partial<CheckIn> & { understandingDiff?: UnderstandingCheckInDiffSummary | null } = {
      ...checkIn,
      mentorPrivateNote: isMentor ? checkIn.mentorPrivateNote ?? null : undefined,
      summary: canSummary ? checkIn.summary : '[Private — owner sharing disabled]',
    };

    if (isMentor && this.understandingProvider && project.category === 'SOFTWARE') {
      out.understandingDiff = await this.understandingProvider.getCheckInDiffSummary(project.id);
    }
    return out;
  }

  async listProjectCheckIns(actor: SessionActor, projectId: string) {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const iprLinked = (await this.repos.iprRequests.listByProject(project.id)).length > 0;
    const decision = allow(actor, 'checkin.status.view', projectToPolicyResource(project, iprLinked), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

    const list = await this.repos.checkIns.listByProject(projectId);
    return Promise.all(list.map((c) => this.redactCheckInForViewer(actor, project, c)));
  }

  async createCheckIn(
    actor: SessionActor,
    params: { projectId: string; dueOn?: string; idempotencyKey?: string }
  ): Promise<CheckIn> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'checkin.create',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const project = await this.repos.projects.getById(params.projectId);
        if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
        const decision = allow(actor, 'checkin.complete', projectToPolicyResource(project), {
          asOf: this.clock(),
        });
        if (!decision.allowed) throw new AppError('FORBIDDEN', 'Only an assigned mentor can schedule a check-in.');
        const schedule = await this.resolveSchedule(
          project.instituteId,
          project.programmeId,
          project.category,
          [project.primaryVertical, ...project.secondaryVerticals]
        );
        const now = nowUtcIso(this.clock);
        const dueOn = params.dueOn ?? addCalendarOffset(toIstCalendarDate(now), schedule.frequencyDays, 'DAYS');
        const checkIn: CheckIn = {
          id: generateUuid(),
          instituteId: project.instituteId,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.user.id,
          projectId: project.id,
          mentorId: actor.user.id,
          dueOn,
          completedOn: null,
          status: 'SCHEDULED',
          summary: '',
          nextSteps: [],
          mentorPrivateNote: null,
          evidenceRefs: [],
          locked: false,
        };
        await this.repos.checkIns.insert(checkIn);
        return {
          result: checkIn,
          audit: {
            action: 'CHECKIN_CREATED',
            recordType: 'CHECK_IN',
            recordId: checkIn.id,
            before: null,
            after: { projectId: project.id, dueOn },
          },
        };
      },
    });
    return result;
  }

  async completeCheckIn(
    actor: SessionActor,
    params: {
      checkInId: string;
      status: Exclude<CheckInStatus, 'SCHEDULED' | 'MISSED'>;
      summary: string;
      nextSteps: string[];
      mentorPrivateNote?: string | null;
      evidenceRefs?: string[];
      idempotencyKey?: string;
    }
  ): Promise<CheckIn> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'checkin.complete',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const existing = await this.repos.checkIns.getById(params.checkInId);
        if (!existing) throw new AppError('NOT_FOUND', 'Check-in not found.');
        const project = await this.repos.projects.getById(existing.projectId);
        if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
        // Either assigned mentor on the project may complete.
        const decision = allow(actor, 'checkin.complete', projectToPolicyResource(project), {
          asOf: this.clock(),
        });
        if (!decision.allowed) throw new AppError('FORBIDDEN', 'Only an assigned project mentor can complete a check-in.');
        if (existing.locked) throw new AppError('IMMUTABLE_RECORD', 'Check-in is already completed and locked.');

        const now = nowUtcIso(this.clock);
        const updated: CheckIn = {
          ...existing,
          completedByMentorId: actor.user.id,
          completedOn: now,
          status: params.status,
          summary: params.summary.trim(),
          nextSteps: params.nextSteps.map((s) => s.trim()).filter(Boolean),
          mentorPrivateNote: params.mentorPrivateNote?.trim() || null,
          evidenceRefs: params.evidenceRefs ?? [],
          locked: true,
          updatedAt: now,
        };
        await this.repos.checkIns.update(updated);

        await this.activity.record({
          instituteId: project.instituteId,
          projectId: project.id,
          source: 'PORTAL',
          type: 'CHECKIN_COMPLETED',
          actorUserId: actor.user.id,
          occurredAt: now,
          meta: { checkInId: updated.id, status: updated.status },
        });

        // Schedule next check-in immediately
        const schedule = await this.resolveSchedule(
          project.instituteId,
          project.programmeId,
          project.category,
          [project.primaryVertical, ...project.secondaryVerticals]
        );
        let nextDue = addCalendarOffset(toIstCalendarDate(now), schedule.frequencyDays, 'DAYS');
        if (!isDateInHoliday(nextDue, schedule)) {
          await this.repos.checkIns.insert({
            id: generateUuid(),
            instituteId: project.instituteId,
            createdAt: now,
            updatedAt: now,
            createdBy: 'system',
            projectId: project.id,
            mentorId: existing.mentorId,
            dueOn: nextDue,
            completedOn: null,
            status: 'SCHEDULED',
            summary: '',
            nextSteps: [],
            evidenceRefs: [],
            locked: false,
          });
        }

        await this.events.publish({
          type: 'checkin.completed',
          at: now,
          instituteId: project.instituteId,
          actorId: actor.user.id,
          payload: { checkInId: updated.id, projectId: project.id, status: updated.status },
        });

        return {
          result: updated,
          audit: {
            action: 'CHECKIN_COMPLETED',
            recordType: 'CHECK_IN',
            recordId: updated.id,
            before: { status: existing.status, locked: false },
            after: { status: updated.status, locked: true },
          },
        };
      },
    });
    return result;
  }

  async acknowledgeCheckIn(
    actor: SessionActor,
    params: { checkInId: string; reply?: string; idempotencyKey?: string }
  ): Promise<CheckIn> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'checkin.acknowledge',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const existing = await this.repos.checkIns.getById(params.checkInId);
        if (!existing) throw new AppError('NOT_FOUND', 'Check-in not found.');
        const project = await this.repos.projects.getById(existing.projectId);
        if (!project) throw new AppError('NOT_FOUND', 'Project not found.');
        const pRole = actor.projectRoles[project.id];
        if (pRole !== 'OWNER' && pRole !== 'CONTRIBUTOR') {
          throw new AppError('FORBIDDEN', 'Only the student team can acknowledge a check-in.');
        }
        if (existing.studentAcknowledgedAt) {
          throw new AppError('CONFLICT', 'Check-in has already been acknowledged.');
        }
        const now = nowUtcIso(this.clock);
        const updated: CheckIn = {
          ...existing,
          studentAcknowledgedAt: now,
          studentAcknowledgedBy: actor.user.id,
          studentReply: params.reply?.trim() || null,
          updatedAt: now,
        };
        await this.repos.checkIns.update(updated);
        return {
          result: updated,
          audit: {
            action: 'CHECKIN_ACKNOWLEDGED',
            recordType: 'CHECK_IN',
            recordId: updated.id,
            before: { studentAcknowledgedAt: null },
            after: { studentAcknowledgedAt: now },
          },
        };
      },
    });
    return result;
  }

  async amendCheckIn(
    actor: SessionActor,
    params: { checkInId: string; field: CheckInAmendment['field']; newValue: string; reason: string }
  ): Promise<CheckInAmendment> {
    const existing = await this.repos.checkIns.getById(params.checkInId);
    if (!existing) throw new AppError('NOT_FOUND', 'Check-in not found.');
    const project = await this.repos.projects.getById(existing.projectId);
    if (!project) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(actor, 'checkin.complete', projectToPolicyResource(project), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('FORBIDDEN', 'Only an assigned mentor can amend a check-in.');
    const now = nowUtcIso(this.clock);
    const amendment: CheckInAmendment = {
      id: generateUuid(),
      instituteId: project.instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.user.id,
      checkInId: existing.id,
      projectId: project.id,
      authorId: actor.user.id,
      reason: params.reason.trim(),
      field: params.field,
      previousValue:
        params.field === 'nextSteps' ? existing.nextSteps.join('; ') : String(existing[params.field]),
      newValue: params.newValue.trim(),
    };
    return this.repos.checkInAmendments.insert(amendment);
  }

  async runScheduler(instituteId: string): Promise<{
    scheduled: number;
    markedMissed: number;
    pausedForHoliday: number;
  }> {
    const now = nowUtcIso(this.clock);
    const todayIst = toIstCalendarDate(now);
    const projects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === instituteId && !p.deletedAt && !p.archived && p.status !== 'COMPLETED'
    );
    const members = await this.repos.projectMembers.list();

    let scheduled = 0;
    let markedMissed = 0;
    let pausedForHoliday = 0;

    for (const p of projects) {
      const schedule = await this.resolveSchedule(
        instituteId,
        p.programmeId,
        p.category,
        [p.primaryVertical, ...p.secondaryVerticals]
      );
      if (isDateInHoliday(todayIst, schedule)) {
        pausedForHoliday += 1;
        continue;
      }
      const list = await this.repos.checkIns.listByProject(p.id);
      for (const c of list) {
        if (c.status === 'SCHEDULED' && diffCalendarDays(c.dueOn, todayIst) > schedule.graceDays) {
          await this.repos.checkIns.update({ ...c, status: 'MISSED', updatedAt: now });
          markedMissed += 1;
        }
      }
      const updatedList = await this.repos.checkIns.listByProject(p.id);
      const hasOpen = updatedList.some((c) => c.status === 'SCHEDULED');
      if (!hasOpen) {
        const mentor = members.find((m) => m.projectId === p.id && m.active && m.projectRole === 'MENTOR');
        if (mentor) {
          await this.repos.checkIns.insert({
            id: generateUuid(),
            instituteId,
            createdAt: now,
            updatedAt: now,
            createdBy: 'system',
            projectId: p.id,
            mentorId: mentor.userId,
            dueOn: addCalendarOffset(todayIst, schedule.frequencyDays, 'DAYS'),
            completedOn: null,
            status: 'SCHEDULED',
            summary: '',
            nextSteps: [],
            evidenceRefs: [],
            locked: false,
          });
          scheduled += 1;
        }
      }
    }

    return { scheduled, markedMissed, pausedForHoliday };
  }

  async runReminders(instituteId: string): Promise<{ reminded: number; escalated: number }> {
    const now = nowUtcIso(this.clock);
    const todayIst = toIstCalendarDate(now);
    const allCheckIns = (await this.repos.checkIns.list()).filter(
      (c) => c.instituteId === instituteId && c.status === 'SCHEDULED'
    );
    const assignments = resolveActiveAssignments(await this.repos.roleAssignments.list(), this.clock());
    let reminded = 0;
    let escalated = 0;

    for (const c of allCheckIns) {
      const p = await this.repos.projects.getById(c.projectId);
      if (!p || p.deletedAt || p.archived || p.status === 'COMPLETED') continue;
      const schedule = await this.resolveSchedule(
        instituteId,
        p.programmeId,
        p.category,
        [p.primaryVertical, ...p.secondaryVerticals]
      );
      if (isDateInHoliday(todayIst, schedule)) continue;

      const daysPastDue = diffCalendarDays(c.dueOn, todayIst);
      const daysUntilDue = -daysPastDue;

      if (daysPastDue > schedule.graceDays && !c.overdueEscalatedAt) {
        await this.notifications.notify({
          instituteId,
          userId: c.mentorId,
          type: 'CHECKIN_OVERDUE',
          title: `Overdue check-in: ${p.code}`,
          body: `Check-in due on ${c.dueOn} is ${daysPastDue} day(s) past due.`,
          refType: 'CHECK_IN',
          refId: c.id,
        });
        const leads = assignments.filter(
          (a) =>
            a.instituteId === instituteId &&
            ((a.role === 'INNOVATION_HEAD' && a.scopeType === 'PROGRAMME' && a.scopeId === p.programmeId) ||
              (a.role === 'VERTICAL_LEAD' && a.scopeType === 'VERTICAL' && [p.primaryVertical, ...p.secondaryVerticals].includes(a.scopeId)))
        );
        for (const l of leads) {
          await this.notifications.notify({
            instituteId,
            userId: l.userId,
            type: 'CHECKIN_OVERDUE',
            title: `Escalated overdue check-in: ${p.code}`,
            body: `Check-in due on ${c.dueOn} exceeded ${schedule.graceDays}-day grace period.`,
            refType: 'CHECK_IN',
            refId: c.id,
          });
        }
        await this.repos.checkIns.update({ ...c, overdueEscalatedAt: now, updatedAt: now });
        escalated += 1;
      } else if (daysUntilDue === 0 && !c.remindedOnDueAt) {
        await this.notifications.notify({
          instituteId,
          userId: c.mentorId,
          type: 'CHECKIN_DUE',
          title: `Check-in due today: ${p.code}`,
          body: `Mentor check-in for ${p.title} is due today (${c.dueOn}).`,
          refType: 'CHECK_IN',
          refId: c.id,
        });
        await this.repos.checkIns.update({ ...c, remindedOnDueAt: now, updatedAt: now });
        reminded += 1;
      } else if (daysUntilDue > 0 && daysUntilDue <= schedule.remindDays && !c.remindedBeforeDueAt) {
        await this.notifications.notify({
          instituteId,
          userId: c.mentorId,
          type: 'CHECKIN_DUE',
          title: `Upcoming check-in (${daysUntilDue}d): ${p.code}`,
          body: `Mentor check-in for ${p.title} is due on ${c.dueOn}.`,
          refType: 'CHECK_IN',
          refId: c.id,
        });
        await this.repos.checkIns.update({ ...c, remindedBeforeDueAt: now, updatedAt: now });
        reminded += 1;
      }
    }

    return { reminded, escalated };
  }

  async getMentorWorkload(actor: SessionActor, mentorId: string) {
    const members = (await this.repos.projectMembers.list()).filter(
      (m) => m.instituteId === actor.user.instituteId && m.userId === mentorId && m.projectRole === 'MENTOR' && m.active
    );
    const todayIst = toIstCalendarDate(nowUtcIso(this.clock));
    const checkIns = await this.repos.checkIns.listByMentor(mentorId);
    const projects = [];
    for (const m of members) {
      const p = await this.repos.projects.getById(m.projectId);
      if (!p || p.deletedAt || p.archived) continue;
      if (actor.user.id !== mentorId) {
        const canSee = allow(actor, 'checkin.status.view', projectToPolicyResource(p), {
          asOf: this.clock(),
        }).allowed;
        if (!canSee) continue;
      }
      projects.push(p);
    }
    const dueCount = checkIns.filter((c) => c.status === 'SCHEDULED' && c.dueOn >= todayIst).length;
    const overdueCount = checkIns.filter(
      (c) => c.status === 'MISSED' || (c.status === 'SCHEDULED' && c.dueOn < todayIst)
    ).length;
    const completedCount = checkIns.filter((c) => Boolean(c.completedOn)).length;
    return {
      mentorId,
      assignedProjectCount: projects.length,
      dueCount,
      overdueCount,
      completedCount,
      overloaded: projects.length >= 6 || overdueCount >= 3,
      projects: projects.map((p) => ({ id: p.id, code: p.code, title: p.title, status: p.currentHealthStatus ?? p.status })),
    };
  }
}
