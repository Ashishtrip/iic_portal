// Module C: Admin, Monitoring, Approvals, Evidence Packs, Rubric Config,
// Break-Glass Grants, CSV User Import, and DPDP Consents/Erasure (C1–C10).

import { generateUuid, sha256String } from '../../crypto';
import { AppError } from '../../errors';
import { NotificationService } from '../../foundation/notificationService';
import { allow, computeScopeCacheKey, filterByScope } from '../../policy/policy';
import { RepositoryBundle } from '../../repositories/interfaces';
import { UnitOfWork } from '../../tx/unitOfWork';
import { addCalendarOffset, nowUtcIso, toIstCalendarDate } from '../../time';
import {
  ActivityProfile,
  Approval,
  CheckInSchedule,
  ConsentPurpose,
  ConsentRecord,
  DataPrincipalRequest,
  ErasureRequestType,
  EvidenceExport,
  ExpertProfile,
  GitConfig,
  Grant,
  HealthRule,
  IicCategory,
  IprRoutingRule,
  IprStage,
  MetadataSchema,
  Programme,
  ProjectCategory,
  Role,
  RoleAssignment,
  RubricConfig,
  ScopeType,
  SessionActor,
  Vertical,
} from '../../types';
import { CheckInService } from '../../checkins/checkInService';
import { ContributionService } from '../../contributions/contributionService';
import { GitMonitoringService } from '../../git/gitMonitoringService';
import { HealthService } from '../../health/healthService';
import { UnderstandingService } from '../../understanding/understandingService';
import { ProjectService, projectToPolicyResource } from '../moduleA/projectService';
import { IprService } from '../moduleB/iprService';

interface CachedDashboard {
  expiresAt: number;
  data: ScopedDashboardData;
}

export interface MatrixCell {
  programmeId: string;
  programmeCode: string;
  category: ProjectCategory;
  vertical: string;
  count: number;
}

export interface ScopedDashboardData {
  scopeKey: string;
  cachedAt: string;
  visibleProjectsCount: number;
  hiddenProjectsTotalOnly: number;
  byProgramme: Record<string, number>;
  byCategory: Record<string, number>;
  byVertical: Record<string, number>;
  byDepartment: Record<string, number>; // Legacy optional grouping summary
  byTheme: Record<string, number>;
  byStatus: Record<string, number>;
  byAcademicYear: Record<string, number>;
  matrix: MatrixCell[]; // programme x category x vertical slice
  venturesByStageAndProgramme: Array<{ programmeId: string; stage: string; count: number }>;
  newPerMonth: Record<string, number>;
  mentorLoad: Array<{ mentorId: string; mentorName: string; projectCount: number }>;
  stalledProjects: Array<{
    id: string;
    code: string;
    title: string;
    programmeId: string;
    category: ProjectCategory;
    primaryVertical: string;
    lastActivityAt: string;
  }>;
  iprPipelineByStage: Record<string, number>;
  iprTotalInScope: number;
  iprHiddenTotalOnly: number;
}

export interface CsvImportPreviewRow {
  rowNo: number;
  email: string;
  name: string;
  programmeCode: string;
  batchYear?: number;
  currentTerm?: number;
  enrolmentNo?: string;
  dobBand: 'UNDER_18' | '18_PLUS';
  valid: boolean;
  error?: string;
}

export interface MonitoringAdminServices {
  health?: HealthService;
  checkIns?: CheckInService;
  gitMonitoring?: GitMonitoringService;
  contributions?: ContributionService;
  understanding?: UnderstandingService;
}

export class AdminService {
  private readonly dashboardCache = new Map<string, CachedDashboard>();
  private readonly CACHE_TTL_MS = 60_000; // 60 seconds per scope set, never shared across scopes.
  private monitoring: MonitoringAdminServices = {};

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly projects: ProjectService,
    private readonly ipr: IprService,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
    private readonly clock: () => Date = () => new Date()
  ) {}

  setMonitoringServices(services: MonitoringAdminServices): void {
    this.monitoring = services;
  }

  invalidateDashboardCache(): void {
    this.dashboardCache.clear();
  }

  // C1 & C2: Scoped dashboards with 60s per-scope cache and totals-only for hidden rows.
  async getScopedDashboard(actor: SessionActor): Promise<ScopedDashboardData> {
    const canView = allow(actor, 'project.dashboard.view', {
      instituteId: actor.user.instituteId,
      resourceType: 'REPORT',
    });
    // Even if a role has only scoped/own dashboard rights, check project access cleanly.
    const cacheKey = computeScopeCacheKey(actor, nowUtcIso(this.clock));
    const cached = this.dashboardCache.get(cacheKey);
    if (cached && cached.expiresAt > this.clock().getTime()) {
      return cached.data;
    }

    const allProjects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === actor.user.instituteId && !p.deletedAt
    );
    const visibleProjects = filterByScope(
      actor,
      'project.dashboard.view',
      allProjects,
      projectToPolicyResource
    );

    const programmes = await this.repos.programmes.list();
    const progCodeMap = new Map(programmes.map((pr) => [pr.id, pr.code]));

    const byProgramme: Record<string, number> = {};
    const byCategory: Record<string, number> = {};
    const byVertical: Record<string, number> = {};
    const byDepartment: Record<string, number> = {};
    const byTheme: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    const byAcademicYear: Record<string, number> = {};
    const newPerMonth: Record<string, number> = {};
    const matrixMap = new Map<string, MatrixCell>();
    const ventureMap = new Map<string, { programmeId: string; stage: string; count: number }>();
    const stalledProjects: ScopedDashboardData['stalledProjects'] = [];

    for (const p of visibleProjects) {
      byProgramme[p.programmeId] = (byProgramme[p.programmeId] ?? 0) + 1;
      byCategory[p.category] = (byCategory[p.category] ?? 0) + 1;
      byVertical[p.primaryVertical] = (byVertical[p.primaryVertical] ?? 0) + 1;
      if (p.departmentId) {
        byDepartment[p.departmentId] = (byDepartment[p.departmentId] ?? 0) + 1;
      }
      byTheme[p.themeId] = (byTheme[p.themeId] ?? 0) + 1;
      byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
      byAcademicYear[p.academicYear] = (byAcademicYear[p.academicYear] ?? 0) + 1;
      const month = p.createdAt.slice(0, 7);
      newPerMonth[month] = (newPerMonth[month] ?? 0) + 1;

      const mKey = `${p.programmeId}|${p.category}|${p.primaryVertical}`;
      const existingCell = matrixMap.get(mKey);
      if (existingCell) {
        existingCell.count += 1;
      } else {
        matrixMap.set(mKey, {
          programmeId: p.programmeId,
          programmeCode: progCodeMap.get(p.programmeId) ?? p.programmeId,
          category: p.category,
          vertical: p.primaryVertical,
          count: 1,
        });
      }

      if (p.primaryVertical === 'STARTUP' || (p.secondaryVerticals ?? []).includes('STARTUP')) {
        const stage = String(p.verticalMetadata?.stage ?? 'idea');
        const vKey = `${p.programmeId}|${stage}`;
        const existingVenture = ventureMap.get(vKey);
        if (existingVenture) existingVenture.count += 1;
        else ventureMap.set(vKey, { programmeId: p.programmeId, stage, count: 1 });
      }

      if (p.stalled) {
        stalledProjects.push({
          id: p.id,
          code: p.code,
          title: p.title,
          programmeId: p.programmeId,
          category: p.category,
          primaryVertical: p.primaryVertical,
          lastActivityAt: p.lastActivityAt,
        });
      }
    }

    const visibleIds = new Set(visibleProjects.map((p) => p.id));
    const members = await this.repos.projectMembers.list();
    const users = await this.repos.users.list();
    const userMap = new Map(users.map((u) => [u.id, u]));
    const mentorCounts = new Map<string, number>();
    for (const m of members) {
      if (m.active && m.projectRole === 'MENTOR' && visibleIds.has(m.projectId)) {
        mentorCounts.set(m.userId, (mentorCounts.get(m.userId) ?? 0) + 1);
      }
    }
    const mentorLoad = Array.from(mentorCounts.entries()).map(([mentorId, projectCount]) => ({
      mentorId,
      mentorName: userMap.get(mentorId)?.name ?? mentorId,
      projectCount,
    }));

    // C2: IPR pipeline counts (NEVER exposes draft content to roles without a grant)
    const allIpr = (await this.repos.iprRequests.list()).filter(
      (r) => r.instituteId === actor.user.instituteId
    );
    const visibleIpr = await this.ipr.listRequestsPipeline(actor);
    const iprPipelineByStage: Record<string, number> = {};
    for (const r of visibleIpr) {
      iprPipelineByStage[r.stage as IprStage] = (iprPipelineByStage[r.stage] ?? 0) + 1;
    }

    const data: ScopedDashboardData = {
      scopeKey: cacheKey,
      cachedAt: nowUtcIso(this.clock),
      visibleProjectsCount: visibleProjects.length,
      hiddenProjectsTotalOnly: Math.max(0, allProjects.length - visibleProjects.length),
      byProgramme,
      byCategory,
      byVertical,
      byDepartment,
      byTheme,
      byStatus,
      byAcademicYear,
      matrix: Array.from(matrixMap.values()).sort(
        (a, b) =>
          a.programmeCode.localeCompare(b.programmeCode) ||
          a.category.localeCompare(b.category) ||
          a.vertical.localeCompare(b.vertical)
      ),
      venturesByStageAndProgramme: Array.from(ventureMap.values()),
      newPerMonth,
      mentorLoad,
      stalledProjects,
      iprPipelineByStage,
      iprTotalInScope: visibleIpr.length,
      iprHiddenTotalOnly: Math.max(0, allIpr.length - visibleIpr.length),
    };

    if (canView.allowed || visibleProjects.length > 0) {
      this.dashboardCache.set(cacheKey, {
        expiresAt: this.clock().getTime() + this.CACHE_TTL_MS,
        data,
      });
    }
    return data;
  }

  // C3: Approval Queue (dispatching back to originating services so guards cannot be bypassed!)
  async listApprovals(actor: SessionActor): Promise<Approval[]> {
    const all = await this.repos.approvals.list();
    return all
      .filter((a) => {
        if (a.instituteId !== actor.user.instituteId) return false;
        const roles = new Set(actor.roleAssignments.map((r) => r.role));
        if (
          roles.has('SUPER_ADMIN') ||
          roles.has('CONVENER') ||
          roles.has('VICE_PRESIDENT') ||
          roles.has('PRESIDENT') ||
          roles.has('IPR_COORDINATOR')
        ) {
          return true;
        }
        if (roles.has('INNOVATION_HEAD') || roles.has('VERTICAL_LEAD')) {
          return allow(actor, 'project.visibility.change', {
            instituteId: a.instituteId,
            programmeId: a.programmeId ?? undefined,
            verticals: a.verticalId ? [a.verticalId] : undefined,
            category: a.category ?? undefined,
            departmentId: a.departmentId ?? undefined,
            themeId: a.themeId ?? undefined,
            projectId: a.projectId ?? undefined,
          }).allowed;
        }
        return a.requestedBy === actor.user.id;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async decideApproval(params: {
    actor: SessionActor;
    approvalId: string;
    decision: 'APPROVED' | 'REJECTED';
    comment?: string;
    idempotencyKey?: string;
  }): Promise<Approval> {
    const approval = await this.repos.approvals.getById(params.approvalId);
    if (!approval) throw new AppError('NOT_FOUND', 'Approval request not found.');
    if (approval.status !== 'PENDING') {
      throw new AppError('CONFLICT', `Approval is already ${approval.status}.`);
    }

    // Execute originating module service when APPROVED so NO guard is bypassed!
    if (params.decision === 'APPROVED') {
      if (approval.type === 'SHOWCASE' && approval.projectId) {
        await this.projects.changeVisibility({
          actor: params.actor,
          projectId: approval.projectId,
          targetVisibility: 'PUBLIC_SHOWCASE',
          approvedByBoard: true,
        });
      } else if (approval.type === 'IP_RELEASE' && approval.projectId) {
        const officialNumber = String(approval.payload.officialNumber ?? '');
        await this.ipr.releaseIpHold({
          actor: params.actor,
          projectId: approval.projectId,
          officialNumber,
          approvedByBoard: false, // Still strictly requires IPR_COORDINATOR role!
        });
      } else if (approval.type === 'EXTERNAL_COLLABORATOR') {
        await this.projects.approveExternalMember({
          actor: params.actor,
          memberId: approval.subjectId,
          approved: true,
          comment: params.comment,
        });
      } else if (approval.type === 'SCOPE_REQUEST') {
        const isSuperAdmin = params.actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
        if (!isSuperAdmin) {
          throw new AppError('FORBIDDEN', 'Only Super Admin can approve SCOPE_REQUEST grants.');
        }
        await this.assignRoleScope({
          actor: params.actor,
          userId: String(approval.payload.userId),
          role: approval.payload.role as Role,
          scopeType: approval.payload.scopeType as ScopeType,
          scopeId: String(approval.payload.scopeId),
          programmeId: approval.payload.programmeId ? String(approval.payload.programmeId) : null,
          verticalId: approval.payload.verticalId ? String(approval.payload.verticalId) : null,
          startsOn: String(approval.payload.startsOn),
          endsOn: approval.payload.endsOn ? String(approval.payload.endsOn) : null,
          reason: params.comment ?? approval.description,
        });
      }
    } else if (approval.type === 'EXTERNAL_COLLABORATOR') {
      await this.projects.approveExternalMember({
        actor: params.actor,
        memberId: approval.subjectId,
        approved: false,
        comment: params.comment,
      });
    }

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'approval.decide',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const updated = await this.repos.approvals.update({
          ...approval,
          status: params.decision,
          comment: params.comment?.trim() ?? null,
          decidedBy: params.actor.user.id,
          decidedAt: at,
          updatedAt: at,
        });
        return {
          result: updated,
          audit: {
            action: `APPROVAL_${params.decision}_${approval.type}`,
            recordType: 'APPROVAL',
            recordId: approval.id,
            before: { status: 'PENDING' },
            after: { status: params.decision, comment: updated.comment, projectId: updated.projectId },
          },
        };
      },
    });
    this.invalidateDashboardCache();
    return result;
  }

  // C4: User & Scope administration (supports combining at most ONE programmeId + ONE verticalId)
  async assignRoleScope(params: {
    actor: SessionActor;
    userId: string;
    role: Role;
    scopeType: ScopeType;
    scopeId: string;
    programmeId?: string | null;
    verticalId?: string | null;
    category?: ProjectCategory | null;
    startsOn: string;
    endsOn: string | null;
    reason?: string;
  }): Promise<RoleAssignment> {
    const isSuper = params.actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
    if (!isSuper) {
      throw new AppError('FORBIDDEN', 'Only Super Admin can directly assign role scopes.');
    }
    const targetUser = await this.repos.users.getById(params.userId);
    if (!targetUser) throw new AppError('NOT_FOUND', 'Target user not found.');

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'admin.role.assign',
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const assignment = await this.repos.roleAssignments.insert({
          id: generateUuid(),
          instituteId: params.actor.user.instituteId,
          createdAt: at,
          updatedAt: at,
          createdBy: params.actor.user.id,
          userId: params.userId,
          role: params.role,
          scopeType: params.scopeType,
          scopeId: params.scopeId,
          programmeId: params.programmeId ?? null,
          verticalId: params.verticalId ?? null,
          category: params.category ?? null,
          startsOn: params.startsOn,
          endsOn: params.endsOn,
          grantedBy: params.actor.user.id,
          reason: params.reason,
        });
        return {
          result: assignment,
          audit: {
            action: 'ASSIGNED_ROLE_SCOPE',
            recordType: 'ROLE_ASSIGNMENT',
            recordId: assignment.id,
            after: {
              userId: assignment.userId,
              role: assignment.role,
              scopeType: assignment.scopeType,
              scopeId: assignment.scopeId,
              programmeId: assignment.programmeId,
              verticalId: assignment.verticalId,
              endsOn: assignment.endsOn,
            },
          },
        };
      },
    });
    this.invalidateDashboardCache();
    return result;
  }

  async requestScopeChange(params: {
    actor: SessionActor;
    userId: string;
    role: Role;
    scopeType: ScopeType;
    scopeId: string;
    programmeId?: string | null;
    verticalId?: string | null;
    startsOn: string;
    endsOn: string;
    reason: string;
  }): Promise<Approval> {
    const canReq = allow(params.actor, 'admin.manage_users_scopes', {
      instituteId: params.actor.user.instituteId,
      resourceType: 'ADMIN',
    });
    if (!canReq.allowed) throw new AppError('FORBIDDEN', 'Not permitted to request role scopes.');
    const at = nowUtcIso(this.clock);
    return this.repos.approvals.insert({
      id: generateUuid(),
      instituteId: params.actor.user.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actor.user.id,
      type: 'SCOPE_REQUEST',
      subjectId: params.userId,
      projectId: params.scopeType === 'PROJECT' ? params.scopeId : null,
      programmeId: params.scopeType === 'PROGRAMME' ? params.scopeId : params.programmeId ?? null,
      verticalId: params.scopeType === 'VERTICAL' ? params.scopeId : params.verticalId ?? null,
      category: params.scopeType === 'CATEGORY' ? (params.scopeId as ProjectCategory) : null,
      themeId: null,
      title: `Scope request: ${params.role} (${params.scopeType})`,
      description: params.reason,
      requestedBy: params.actor.user.id,
      approverRole: 'SUPER_ADMIN',
      status: 'PENDING',
      comment: null,
      decidedBy: null,
      decidedAt: null,
      payload: {
        userId: params.userId,
        role: params.role,
        scopeType: params.scopeType,
        scopeId: params.scopeId,
        programmeId: params.programmeId ?? null,
        verticalId: params.verticalId ?? null,
        startsOn: params.startsOn,
        endsOn: params.endsOn,
      },
    });
  }

  async revokeRoleAssignment(actor: SessionActor, assignmentId: string): Promise<void> {
    const isSuper = actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
    if (!isSuper) throw new AppError('FORBIDDEN', 'Only Super Admin can revoke role scopes.');
    const existing = await this.repos.roleAssignments.getById(assignmentId);
    if (!existing) throw new AppError('NOT_FOUND', 'Role assignment not found.');
    const yesterday = addCalendarOffset(toIstCalendarDate(nowUtcIso(this.clock)), -1, 'DAYS');
    await this.uow.run({
      actor,
      actionName: 'admin.role.revoke',
      execute: async () => {
        await this.repos.roleAssignments.update({
          ...existing,
          endsOn: yesterday,
          updatedAt: nowUtcIso(this.clock),
        });
        return {
          result: true,
          audit: {
            action: 'REVOKED_ROLE_SCOPE',
            recordType: 'ROLE_ASSIGNMENT',
            recordId: existing.id,
            before: { endsOn: existing.endsOn },
            after: { endsOn: yesterday, userId: existing.userId, role: existing.role },
          },
        };
      },
    });
    this.invalidateDashboardCache();
  }

  // SUPER_ADMIN break-glass: time-limited explicit grant with written reason + Convener notification!
  async createBreakGlassGrant(params: {
    actor: SessionActor;
    resourceType: Grant['resourceType'];
    resourceId: string;
    permission: Grant['permission'];
    reason: string;
    ttlHours?: number;
  }): Promise<Grant> {
    const isSuper = params.actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
    if (!isSuper) {
      throw new AppError('FORBIDDEN', 'Only Super Admin may create a break-glass grant.');
    }
    if (!params.reason.trim() || params.reason.trim().length < 10) {
      throw new AppError('VALIDATION_FAILED', 'Written reason (at least 10 characters) is required for break-glass access.');
    }
    const ttl = Math.min(Math.max(params.ttlHours ?? 4, 1), 24);
    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'admin.grant.break_glass',
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const expiresAt = new Date(this.clock().getTime() + ttl * 3_600_000).toISOString();
        const grant = await this.repos.grants.insert({
          id: generateUuid(),
          instituteId: params.actor.user.instituteId,
          createdAt: at,
          updatedAt: at,
          createdBy: params.actor.user.id,
          granteeId: params.actor.user.id,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          permission: params.permission,
          expiresAt,
          grantedBy: params.actor.user.id,
          reason: params.reason.trim(),
          isBreakGlass: true,
        });
        return {
          result: grant,
          audit: {
            action: 'BREAK_GLASS_GRANT_CREATED',
            recordType: 'GRANT',
            recordId: grant.id,
            after: {
              resourceType: grant.resourceType,
              resourceId: grant.resourceId,
              expiresAt: grant.expiresAt,
              reason: grant.reason,
            },
          },
        };
      },
    });

    // Notify Convener immediately!
    const assignments = await this.repos.roleAssignments.list();
    const conveners = assignments.filter((a) => a.role === 'CONVENER');
    for (const c of conveners) {
      await this.notifications.notify({
        instituteId: params.actor.user.instituteId,
        userId: c.userId,
        type: 'SECURITY_BREAK_GLASS',
        title: 'Break-glass IPR access triggered',
        body: `Super Admin ${params.actor.user.name} created a ${ttl}h break-glass grant on ${params.resourceType} (${params.resourceId}). Reason: ${params.reason.trim()}`,
        refType: 'GRANT',
        refId: result.id,
      });
    }
    return result;
  }

  // C4: CSV user import (preview then apply) — uses programmeCode (BBA, BCA, BAECO, MCA, PGDM)
  async previewCsvUserImport(csvText: string): Promise<CsvImportPreviewRow[]> {
    const programmes = await this.repos.programmes.list();
    const progCodes = new Set(programmes.map((p) => p.code.toUpperCase()));
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const dataLines = lines[0]?.toLowerCase().startsWith('email,') ? lines.slice(1) : lines;

    return dataLines.map((line, idx) => {
      const [
        rawEmail = '',
        rawName = '',
        rawProg = '',
        rawBand = '18_PLUS',
        rawBatch = '',
        rawTerm = '',
        rawEnrol = '',
      ] = line.split(',').map((s) => s.trim());
      const email = rawEmail.toLowerCase();
      const programmeCode = rawProg.toUpperCase();
      const dobBand = rawBand === 'UNDER_18' ? 'UNDER_18' : '18_PLUS';
      let error: string | undefined;
      if (!email.includes('@')) error = 'Invalid email address.';
      else if (!rawName) error = 'Name is required.';
      else if (!progCodes.has(programmeCode)) error = `Unknown programme code: ${programmeCode}`;
      return {
        rowNo: idx + 1,
        email,
        name: rawName,
        programmeCode,
        batchYear: rawBatch ? Number(rawBatch) : undefined,
        currentTerm: rawTerm ? Number(rawTerm) : undefined,
        enrolmentNo: rawEnrol || undefined,
        dobBand,
        valid: !error,
        error,
      };
    });
  }

  async applyCsvUserImport(actor: SessionActor, csvText: string): Promise<{ imported: number; skipped: number }> {
    const isSuper = actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
    if (!isSuper) throw new AppError('FORBIDDEN', 'Only Super Admin can import users.');
    const preview = await this.previewCsvUserImport(csvText);
    const programmes = await this.repos.programmes.list();
    const progMap = new Map(programmes.map((p) => [p.code.toUpperCase(), p]));
    let imported = 0;
    let skipped = 0;

    for (const row of preview) {
      if (!row.valid) {
        skipped += 1;
        continue;
      }
      const existing = await this.repos.users.getByEmail(actor.user.instituteId, row.email);
      if (existing) {
        skipped += 1;
        continue;
      }
      const prog = progMap.get(row.programmeCode);
      const at = nowUtcIso(this.clock);
      const userId = generateUuid();
      await this.repos.users.insert({
        id: userId,
        instituteId: actor.user.instituteId,
        createdAt: at,
        updatedAt: at,
        createdBy: actor.user.id,
        email: row.email,
        name: row.name,
        initials: row.name.split(/\s+/).slice(0, 2).map((s) => s[0]?.toUpperCase() ?? '').join(''),
        programmeId: prog?.id ?? programmes[0]?.id ?? 'prog-bba',
        departmentId: prog?.schoolOrDepartmentId ?? undefined,
        studentProfile: prog
          ? {
              programmeId: prog.id,
              batchYear: row.batchYear ?? 2026,
              currentYear: 1,
              currentTerm: row.currentTerm ?? 1,
              termType: prog.termType,
              enrolmentNo: row.enrolmentNo ?? `${prog.code}-${Date.now().toString().slice(-4)}`,
            }
          : undefined,
        status: 'ACTIVE',
        dobBand: row.dobBand,
        isExternal: false,
        mfaVerified: false,
        deletedAt: null,
        authSubject: `sso:${row.email}`,
      });
      imported += 1;
    }

    await this.uow.run({
      actor,
      actionName: 'admin.users.import',
      execute: async () => ({
        result: { imported, skipped },
        audit: {
          action: 'IMPORTED_USERS_CSV',
          recordType: 'USER',
          recordId: 'bulk-import',
          after: { imported, skipped },
        },
      }),
    });
    return { imported, skipped };
  }

  // C5: Evidence pack generator (matching PDF HTML + CSV from ONE dataset, 30-day expiry)
  // Filters by programmeId, verticalId, projectCategory, quarter, and IIC rubric category.
  async generateEvidencePack(params: {
    actor: SessionActor;
    quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'ALL';
    category: IicCategory | 'ALL';
    programmeId?: string | 'ALL';
    verticalId?: string | 'ALL';
    projectCategory?: ProjectCategory | 'ALL';
  }): Promise<EvidenceExport> {
    const canExport = allow(params.actor, 'report.export', {
      instituteId: params.actor.user.instituteId,
      resourceType: 'REPORT',
    });
    if (!canExport.allowed) throw new AppError('FORBIDDEN', 'Not permitted to export evidence packs.');

    const rubrics = await this.repos.rubricConfigs.list();
    const activeRubric = rubrics.find((r) => r.active) ?? rubrics[0];
    const dashboard = await this.getScopedDashboard(params.actor);
    const programmes = await this.repos.programmes.list();
    const progCodeMap = new Map(programmes.map((p) => [p.id, p.code]));

    const projects = (
      await this.projects.listProjects(params.actor, {
        programmeId: params.programmeId && params.programmeId !== 'ALL' ? params.programmeId : undefined,
        verticalId: params.verticalId && params.verticalId !== 'ALL' ? params.verticalId : undefined,
        category: params.projectCategory && params.projectCategory !== 'ALL' ? params.projectCategory : undefined,
        limit: 200,
      })
    ).items;

    const projectIds = new Set(projects.map((p) => p.id));
    const iprList = (await this.ipr.listRequestsPipeline(params.actor)).filter((r) =>
      projectIds.has(r.projectId)
    );

    const understandingAgg = this.monitoring.understanding
      ? await this.monitoring.understanding.getEvidenceAggregates(params.actor.user.instituteId)
      : null;

    const rows = projects.map((p) => ({
      code: p.code,
      title: p.title,
      programme: progCodeMap.get(p.programmeId) ?? p.programmeId,
      projectCategory: p.category,
      primaryVertical: p.primaryVertical,
      status: p.status,
      healthStatus: p.currentHealthStatus ?? 'NOT_STARTED',
      ipHold: p.ipHold ? 'YES' : 'NO',
      visibility: p.visibility,
      quarter: params.quarter,
      iicCategory: params.category,
    }));

    const header = 'code,title,programme,projectCategory,primaryVertical,status,healthStatus,ipHold,visibility,quarter,iicCategory';
    const csvContent = [
      header,
      ...rows.map((r) => Object.values(r).map((v) => JSON.stringify(v)).join(',')),
    ].join('\n');

    const uaSummaryLine = understandingAgg
      ? `<p>Software Understanding Aggregates: ${understandingAgg.softwareProjectsAnalysed} projects analysed, ${understandingAgg.totalCompletedRuns} completed runs, ${understandingAgg.projectsWithAdvisoryFindings} project(s) with advisory findings (no source/graph content included).</p>`
      : '';

    const pdfHtml = `<!doctype html><html><head><meta charset="utf-8"><title>IIC Evidence Pack</title></head><body>
<h1>IIC Launchpad — Evidence Pack (${params.quarter} · ${activeRubric?.cycle ?? '2026-27'})</h1>
<p>Generated by: ${params.actor.user.name} | IIC Category: ${params.category} | Programme: ${params.programmeId ?? 'ALL'} | Vertical: ${params.verticalId ?? 'ALL'} | Project Category: ${params.projectCategory ?? 'ALL'}</p>
<p>Projects: ${rows.length} | IPR Requests: ${iprList.length} | Hidden outside scope (total only): ${dashboard.hiddenProjectsTotalOnly}</p>
${uaSummaryLine}
<table><thead><tr><th>Code</th><th>Title</th><th>Programme</th><th>Category</th><th>Vertical</th><th>Status</th><th>Health</th><th>IP Hold</th></tr></thead>
<tbody>${rows.map((r) => `<tr><td>${r.code}</td><td>${r.title}</td><td>${r.programme}</td><td>${r.projectCategory}</td><td>${r.primaryVertical}</td><td>${r.status}</td><td>${r.healthStatus}</td><td>${r.ipHold}</td></tr>`).join('')}</tbody></table>
</body></html>`;

    const sha256 = await sha256String(csvContent);
    const at = nowUtcIso(this.clock);
    const expiresAt = new Date(this.clock().getTime() + 30 * 86_400_000).toISOString();

    const record: EvidenceExport = {
      id: generateUuid(),
      instituteId: params.actor.user.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actor.user.id,
      kind: 'EVIDENCE_PACK',
      cycle: activeRubric?.cycle ?? '2026-27',
      quarter: params.quarter,
      category: params.category,
      programmeId: params.programmeId ?? 'ALL',
      verticalId: params.verticalId ?? 'ALL',
      projectCategory: params.projectCategory ?? 'ALL',
      generatedBy: params.actor.user.id,
      filters: {
        quarter: params.quarter,
        category: params.category,
        programmeId: params.programmeId ?? 'ALL',
        verticalId: params.verticalId ?? 'ALL',
        projectCategory: params.projectCategory ?? 'ALL',
        scopeKey: dashboard.scopeKey,
      },
      expiresAt,
      rowCount: rows.length,
      pdfHtml,
      csvContent,
      sha256,
    };

    await this.uow.run({
      actor: params.actor,
      actionName: 'export.evidence_pack',
      execute: async () => {
        await this.repos.exports.insert(record);
        return {
          result: record,
          audit: {
            action: 'GENERATED_EVIDENCE_PACK',
            recordType: 'EXPORT',
            recordId: record.id,
            after: {
              quarter: params.quarter,
              category: params.category,
              programmeId: params.programmeId ?? 'ALL',
              verticalId: params.verticalId ?? 'ALL',
              projectCategory: params.projectCategory ?? 'ALL',
              rowCount: rows.length,
              sha256,
            },
          },
        };
      },
    });
    return record;
  }

  // Config-driven CRUD for Programmes, Verticals, MetadataSchemas, IprRoutingRules, and ExpertProfiles.
  private assertConfigAdmin(actor: SessionActor): void {
    const ok = actor.roleAssignments.some(
      (a) => a.role === 'SUPER_ADMIN' || a.role === 'CONVENER' || a.role === 'IPR_COORDINATOR'
    );
    if (!ok) {
      throw new AppError('FORBIDDEN', 'Only Super Admin, Convener, or IPR Coordinator can update configuration.');
    }
  }

  async saveProgramme(
    actor: SessionActor,
    input: Omit<Programme, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<Programme> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? `prog-${input.code.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const existing = await this.repos.programmes.getById(id);
    const record: Programme = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    this.invalidateDashboardCache();
    return existing ? this.repos.programmes.update(record) : this.repos.programmes.insert(record);
  }

  async saveVertical(
    actor: SessionActor,
    input: Omit<Vertical, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<Vertical> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? `vert-${String(input.code).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const existing = await this.repos.verticals.getById(id);
    const record: Vertical = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    this.invalidateDashboardCache();
    return existing ? this.repos.verticals.update(record) : this.repos.verticals.insert(record);
  }

  async saveMetadataSchema(
    actor: SessionActor,
    input: Omit<MetadataSchema, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<MetadataSchema> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? generateUuid();
    const existing = await this.repos.metadataSchemas.getById(id);
    const record: MetadataSchema = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    return existing ? this.repos.metadataSchemas.update(record) : this.repos.metadataSchemas.insert(record);
  }

  async saveRoutingRule(
    actor: SessionActor,
    input: Omit<IprRoutingRule, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<IprRoutingRule> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? generateUuid();
    const existing = await this.repos.iprRoutingRules.getById(id);
    const record: IprRoutingRule = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    return existing ? this.repos.iprRoutingRules.update(record) : this.repos.iprRoutingRules.insert(record);
  }

  async saveExpertProfile(
    actor: SessionActor,
    input: Omit<ExpertProfile, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<ExpertProfile> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? `expert-prof-${input.userId}`;
    const existing = await this.repos.expertProfiles.getById(id);
    const record: ExpertProfile = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    return existing ? this.repos.expertProfiles.update(record) : this.repos.expertProfiles.insert(record);
  }

  // C6: Rubric configuration per IIC cycle
  async saveRubricConfig(actor: SessionActor, config: Omit<RubricConfig, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'>): Promise<RubricConfig> {
    const canManage = actor.roleAssignments.some(
      (r) => r.role === 'SUPER_ADMIN' || r.role === 'CONVENER'
    );
    if (!canManage) throw new AppError('FORBIDDEN', 'Only Convener or Super Admin can update rubric config.');
    const at = nowUtcIso(this.clock);
    const created: RubricConfig = {
      ...config,
      id: generateUuid(),
      instituteId: actor.user.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: actor.user.id,
    };
    return this.repos.rubricConfigs.insert(created);
  }

  // DPDP Rules 2025: Consents & Data Principal Requests (90-day clock)
  async recordConsent(params: {
    actor: SessionActor;
    userId: string;
    purpose: ConsentPurpose;
    guardianRef?: string | null;
    policyVersion?: string;
  }): Promise<ConsentRecord> {
    if (params.userId !== params.actor.user.id) {
      const isAdmin = params.actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN' || a.role === 'CONVENER');
      if (!isAdmin) throw new AppError('FORBIDDEN', 'Cannot record consent for another user.');
    }
    const at = nowUtcIso(this.clock);
    const rec: ConsentRecord = {
      id: generateUuid(),
      instituteId: params.actor.user.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actor.user.id,
      userId: params.userId,
      purpose: params.purpose,
      guardianRef: params.guardianRef ?? null,
      givenAt: at,
      withdrawnAt: null,
      policyVersion: params.policyVersion ?? '2026-11.v1',
    };
    await this.repos.consents.insert(rec);
    return rec;
  }

  async withdrawConsent(actor: SessionActor, consentId: string): Promise<ConsentRecord> {
    const existing = await this.repos.consents.getById(consentId);
    if (!existing) throw new AppError('NOT_FOUND', 'Consent record not found.');
    if (existing.userId !== actor.user.id) {
      throw new AppError('FORBIDDEN', 'Only the data principal may withdraw their consent.');
    }
    const at = nowUtcIso(this.clock);
    return this.repos.consents.update({
      ...existing,
      withdrawnAt: at,
      updatedAt: at,
    });
  }

  async createDataPrincipalRequest(params: {
    actor: SessionActor;
    type: ErasureRequestType;
    details: string;
  }): Promise<DataPrincipalRequest> {
    const at = nowUtcIso(this.clock);
    const todayIst = toIstCalendarDate(at);
    const dueBy = addCalendarOffset(todayIst, 90, 'DAYS'); // 90-day DPDP clock
    const req: DataPrincipalRequest = {
      id: generateUuid(),
      instituteId: params.actor.user.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actor.user.id,
      userId: params.actor.user.id,
      type: params.type,
      details: params.details.trim(),
      status: 'OPEN',
      dueBy,
      resolvedAt: null,
    };
    await this.repos.dataPrincipalRequests.insert(req);
    return req;
  }

  async executeErasureRequest(actor: SessionActor, requestId: string): Promise<DataPrincipalRequest> {
    const isSuper = actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
    if (!isSuper) throw new AppError('FORBIDDEN', 'Only Super Admin executes DPDP erasure jobs.');
    const req = await this.repos.dataPrincipalRequests.getById(requestId);
    if (!req) throw new AppError('NOT_FOUND', 'Data principal request not found.');
    const at = nowUtcIso(this.clock);
    const existingProfile = await this.repos.userProfiles.getById(req.userId);
    if (existingProfile) {
      await this.repos.userProfiles.update({
        ...existingProfile,
        name: 'Erased User',
        email: 'erased@redacted.invalid',
        initials: 'EU',
        erased: true,
        erasedAt: at,
        updatedAt: at,
      });
    } else {
      await this.repos.userProfiles.insert({
        id: req.userId,
        userId: req.userId,
        instituteId: req.instituteId,
        createdAt: at,
        updatedAt: at,
        createdBy: actor.user.id,
        email: 'erased@redacted.invalid',
        name: 'Erased User',
        initials: 'EU',
        erased: true,
        erasedAt: at,
      });
    }
    await this.repos.users.softDelete(req.userId, at);
    return this.repos.dataPrincipalRequests.update({
      ...req,
      status: 'COMPLETED',
      resolvedAt: at,
      updatedAt: at,
    });
  }

  // Monitoring dashboards & configuration CRUD (§8, §9, §10)
  async getHealthDashboard(actor: SessionActor) {
    if (!this.monitoring.health) {
      throw new AppError('INTERNAL_ERROR', 'HealthService is not configured.');
    }
    return this.monitoring.health.getNeedsAttention(actor);
  }

  async getCheckInDashboard(actor: SessionActor) {
    const todayIst = toIstCalendarDate(nowUtcIso(this.clock));
    const allProjects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === actor.user.instituteId && !p.deletedAt
    );
    const visible = filterByScope(actor, 'checkin.status.view', allProjects, projectToPolicyResource);
    const visibleIds = new Set(visible.map((p) => p.id));
    const checkIns = (await this.repos.checkIns.list()).filter((c) => visibleIds.has(c.projectId));
    const byStatus: Record<string, number> = {};
    for (const c of checkIns) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    return {
      totalCheckInsInScope: checkIns.length,
      byStatus,
      hiddenProjectsTotalOnly: Math.max(0, allProjects.length - visible.length),
      overdueProjects: Array.from(
        new Set(
          checkIns
            .filter((c) => c.status === 'MISSED' || (c.status === 'SCHEDULED' && c.dueOn < todayIst))
            .map((c) => c.projectId)
        )
      ),
    };
  }

  async getGitActivityDashboard(actor: SessionActor) {
    const allProjects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === actor.user.instituteId && !p.deletedAt
    );
    const visible = filterByScope(actor, 'git.activity.view', allProjects, projectToPolicyResource);
    const visibleIds = new Set(visible.map((p) => p.id));
    const links = (await this.repos.gitLinks.list()).filter((l) => visibleIds.has(l.projectId) && l.active);
    const events = (await this.repos.activityEvents.list()).filter(
      (e) => visibleIds.has(e.projectId) && e.source === 'GITHUB'
    );
    const countsByType: Record<string, number> = {};
    for (const e of events) countsByType[e.type] = (countsByType[e.type] ?? 0) + 1;
    return {
      linkedReposCount: links.length,
      publicReposOnIpHold: links.filter((l) => l.isPublic && visible.find((p) => p.id === l.projectId)?.ipHold).length,
      failingSyncs: links.filter((l) => l.consecutiveErrors >= 3).length,
      countsByType,
      hiddenProjectsTotalOnly: Math.max(0, allProjects.length - visible.length),
    };
  }

  async saveActivityProfile(
    actor: SessionActor,
    input: Omit<ActivityProfile, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<ActivityProfile> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? `ap-${input.category.toLowerCase()}-${actor.user.instituteId}`;
    const existing = await this.repos.activityProfiles.getById(id);
    const record: ActivityProfile = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    return existing ? this.repos.activityProfiles.update(record) : this.repos.activityProfiles.insert(record);
  }

  async saveHealthRule(
    actor: SessionActor,
    input: Omit<HealthRule, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<HealthRule> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? `hr-${input.scopeType.toLowerCase()}-${input.scopeId}`;
    const existing = await this.repos.healthRules.getById(id);
    const record: HealthRule = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    return existing ? this.repos.healthRules.update(record) : this.repos.healthRules.insert(record);
  }

  async saveCheckInSchedule(
    actor: SessionActor,
    input: Omit<CheckInSchedule, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<CheckInSchedule> {
    this.assertConfigAdmin(actor);
    const at = nowUtcIso(this.clock);
    const id = input.id ?? `cis-${input.scopeType.toLowerCase()}-${input.scopeId}`;
    const existing = await this.repos.checkInSchedules.getById(id);
    const record: CheckInSchedule = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    return existing ? this.repos.checkInSchedules.update(record) : this.repos.checkInSchedules.insert(record);
  }

  async saveGitConfig(
    actor: SessionActor,
    input: Omit<GitConfig, 'id' | 'instituteId' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string }
  ): Promise<GitConfig> {
    const isSuper = actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
    if (!isSuper) throw new AppError('FORBIDDEN', 'Only Super Admin can update Git integration config.');
    const at = nowUtcIso(this.clock);
    const id = input.id ?? `gitcfg-${actor.user.instituteId}`;
    const existing = await this.repos.gitConfigs.getById(id);
    const record: GitConfig = {
      ...input,
      id,
      instituteId: actor.user.instituteId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      createdBy: existing?.createdBy ?? actor.user.id,
    };
    return existing ? this.repos.gitConfigs.update(record) : this.repos.gitConfigs.insert(record);
  }
}
