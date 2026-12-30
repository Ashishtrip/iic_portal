// Module A: Project Repository & Collaboration Services (A1–A14).
// Single visibility writer enforces IP Hold invariant (ipHold=true => PRIVATE).

import { ActivityService } from '../../activity/activityService';
import { generateUuid, sha256String } from '../../crypto';
import { AppError } from '../../errors';
import { DomainEventBus } from '../../events';
import { NotificationService } from '../../foundation/notificationService';
import { allow, filterByScope } from '../../policy/policy';
import { GitVisibilityChecker, RepositoryBundle } from '../../repositories/interfaces';
import { isSafeHttpUrl, sanitizeRichText } from '../../sanitize';
import {
  validateMetadataAgainstSchema,
  VERTICAL_MILESTONE_TEMPLATES,
} from '../../schemas/metadataSchemas';
import { UnitOfWork } from '../../tx/unitOfWork';
import { nowUtcIso, toIstCalendarDate } from '../../time';
import {
  Approval,
  Comment,
  Milestone,
  PaginatedResult,
  Project,
  ProjectCategory,
  ProjectMember,
  ProjectRole,
  ProjectStatus,
  SessionActor,
  ShowcaseSnapshot,
  VerticalCode,
  Visibility,
} from '../../types';

export interface ProjectListFilter {
  query?: string;
  programmeId?: string;
  verticalId?: string;
  category?: ProjectCategory;
  departmentId?: string; // Optional grouping filter
  themeId?: string;
  academicYear?: string;
  status?: ProjectStatus;
  techTag?: string;
  mentorId?: string;
  cursor?: string;
  limit?: number;
}

export function projectToPolicyResource(project: Project) {
  return {
    instituteId: project.instituteId,
    programmeId: project.programmeId,
    coProgrammeIds: project.coProgrammeIds ?? [],
    verticals: [project.primaryVertical, ...(project.secondaryVerticals ?? [])].filter(Boolean),
    category: project.category,
    departmentId: project.departmentId,
    themeId: project.themeId,
    projectId: project.id,
    archived: project.archived,
    ipHold: project.ipHold,
    resourceType: 'PROJECT' as const,
    resourceId: project.id,
  };
}

export class ProjectService {
  private activityService: ActivityService | null = null;

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
    private readonly events: DomainEventBus,
    private readonly gitChecker: GitVisibilityChecker,
    private readonly clock: () => Date = () => new Date()
  ) {}

  setActivityService(activity: ActivityService): void {
    this.activityService = activity;
  }

  private async validateMetadataForTarget(
    instituteId: string,
    targetType: 'CATEGORY' | 'VERTICAL',
    targetCode: string,
    data: Record<string, unknown>,
    enforceRequired = true
  ): Promise<void> {
    const schemas = await this.repos.metadataSchemas.list();
    const schema = schemas.find(
      (s) =>
        s.instituteId === instituteId &&
        s.active &&
        s.targetType === targetType &&
        s.targetCode === targetCode
    );
    if (!schema) return;
    const issues = validateMetadataAgainstSchema(schema, data, { enforceRequired });
    if (issues.length > 0) {
      throw new AppError(
        'VALIDATION_FAILED',
        `Metadata validation failed for ${targetType} ${targetCode}: ${issues.map((i) => i.message).join(' ')}`,
        { targetType, targetCode, issues }
      );
    }
  }

  async createProject(params: {
    actor: SessionActor;
    title: string;
    abstract: string;
    domain: string;
    themeId: string;
    sdgTags: string[];
    techTags?: string[];
    programmeId: string;
    coProgrammeIds?: string[];
    departmentId?: string;
    category: ProjectCategory;
    categoryMetadata?: Record<string, unknown>;
    primaryVertical: VerticalCode | string;
    secondaryVerticals?: string[];
    verticalMetadata?: Record<string, unknown>;
    academicYear: string;
    term?: number;
    status?: ProjectStatus;
    mentorUserId?: string;
    applyMilestoneTemplate?: boolean;
    strictMetadata?: boolean;
    idempotencyKey?: string;
  }): Promise<Project> {
    if (!params.title.trim()) {
      throw new AppError('VALIDATION_FAILED', 'Project title is required.');
    }
    if (!params.programmeId) {
      throw new AppError('VALIDATION_FAILED', 'Primary programme (programmeId) is required.');
    }
    if (!params.category || !['SOFTWARE', 'HARDWARE', 'THESIS_WHITE_PAPER'].includes(params.category)) {
      throw new AppError(
        'VALIDATION_FAILED',
        'Project category is required and must be SOFTWARE, HARDWARE, or THESIS_WHITE_PAPER.'
      );
    }
    if (!params.primaryVertical) {
      throw new AppError('VALIDATION_FAILED', 'Primary vertical is required.');
    }

    const catMeta = params.categoryMetadata ?? {};
    const vertMeta = params.verticalMetadata ?? {};
    const enforceReq = params.strictMetadata ?? Object.keys(catMeta).length > 0;
    if (enforceReq) {
      await this.validateMetadataForTarget(
        params.actor.user.instituteId,
        'CATEGORY',
        params.category,
        catMeta,
        true
      );
    }
    if (params.strictMetadata || params.verticalMetadata !== undefined) {
      await this.validateMetadataForTarget(
        params.actor.user.instituteId,
        'VERTICAL',
        params.primaryVertical,
        vertMeta,
        true
      );
    }

    const programme = await this.repos.programmes.getById(params.programmeId);
    const derivedDeptId = params.departmentId ?? programme?.schoolOrDepartmentId ?? undefined;
    const coProgrammeIds = Array.from(
      new Set((params.coProgrammeIds ?? []).filter((id) => id && id !== params.programmeId))
    );
    const secondaryVerticals = Array.from(
      new Set((params.secondaryVerticals ?? []).filter((v) => v && v !== params.primaryVertical))
    );

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'project.create',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const existing = await this.repos.projects.list();
        const codeNum = String(existing.length + 1).padStart(3, '0');
        const project: Project = {
          id: generateUuid(),
          instituteId: params.actor.user.instituteId,
          createdAt: at,
          updatedAt: at,
          createdBy: params.actor.user.id,
          code: `IIC-2026-PRJ-${codeNum}`,
          title: params.title.trim(),
          abstract: sanitizeRichText(params.abstract.trim()),
          domain: params.domain.trim(),
          themeId: params.themeId,
          sdgTags: params.sdgTags,
          techTags: params.techTags ?? [],
          programmeId: params.programmeId,
          coProgrammeIds,
          departmentId: derivedDeptId,
          category: params.category,
          categoryMetadata: catMeta,
          primaryVertical: params.primaryVertical,
          secondaryVerticals,
          verticalMetadata: vertMeta,
          academicYear: params.academicYear,
          term: params.term ?? 1,
          status: params.status ?? 'IDEA',
          visibility: 'PRIVATE', // Private by default (A5)
          ipHold: false,
          ipHoldReleasedAt: null,
          ipHoldReleaseNumber: null,
          gitUrl: null,
          gitVisibility: 'UNKNOWN',
          archived: false,
          archivedAt: null,
          lastActivityAt: at,
          stalled: false,
          showcaseSnapshot: null,
          deletedAt: null,
        };
        await this.repos.projects.insert(project);

        await this.repos.projectMembers.insert({
          id: generateUuid(),
          instituteId: project.instituteId,
          createdAt: at,
          updatedAt: at,
          createdBy: params.actor.user.id,
          projectId: project.id,
          userId: params.actor.user.id,
          projectRole: 'OWNER',
          isExternal: false,
          ownerApproved: true,
          mentorApproved: true,
          active: true,
          removedAt: null,
        });

        params.actor.projectRoles[project.id] = 'OWNER';

        if (params.mentorUserId && params.mentorUserId !== params.actor.user.id) {
          const mentor = await this.repos.users.getById(params.mentorUserId);
          if (mentor && !mentor.deletedAt) {
            await this.repos.projectMembers.insert({
              id: generateUuid(),
              instituteId: project.instituteId,
              createdAt: at,
              updatedAt: at,
              createdBy: params.actor.user.id,
              projectId: project.id,
              userId: mentor.id,
              projectRole: 'MENTOR',
              isExternal: mentor.isExternal,
              ownerApproved: true,
              mentorApproved: true,
              active: true,
              removedAt: null,
            });
          }
        }

        if (params.applyMilestoneTemplate) {
          const verts = await this.repos.verticals.list();
          const vertEntity = verts.find(
            (v) => v.instituteId === project.instituteId && v.code === project.primaryVertical
          );
          const templateRows =
            vertEntity?.milestoneTemplate ??
            VERTICAL_MILESTONE_TEMPLATES[project.primaryVertical as VerticalCode] ??
            [];
          for (const row of templateRows) {
            const due = new Date(this.clock().getTime() + row.order * 30 * 86400000)
              .toISOString()
              .slice(0, 10);
            await this.repos.milestones.insert({
              id: generateUuid(),
              instituteId: project.instituteId,
              createdAt: at,
              updatedAt: at,
              createdBy: params.actor.user.id,
              projectId: project.id,
              title: row.title,
              ownerId: params.actor.user.id,
              dueDate: due,
              status: 'PENDING',
              mentorReviewed: false,
              reviewedBy: null,
              reviewedAt: null,
            });
          }
        }

        return {
          result: project,
          audit: {
            action: 'CREATED_PROJECT',
            recordType: 'PROJECT',
            recordId: project.id,
            after: {
              code: project.code,
              programmeId: project.programmeId,
              coProgrammeIds: project.coProgrammeIds,
              category: project.category,
              primaryVertical: project.primaryVertical,
              visibility: project.visibility,
            },
          },
        };
      },
    });

    if (params.mentorUserId && params.mentorUserId !== params.actor.user.id) {
      await this.notifications.notify({
        instituteId: result.instituteId,
        userId: params.mentorUserId,
        type: 'PROJECT_MEMBER_ADDED',
        title: `Added as mentor on ${result.title}`,
        body: `${params.actor.user.name} added you as faculty mentor on ${result.code}.`,
        refType: 'PROJECT',
        refId: result.id,
        createdBy: params.actor.user.id,
      });
    }

    return result;
  }

  // Returns NOT_FOUND for unauthorized records so hidden projects never leak existence.
  async getProjectById(actor: SessionActor, projectId: string): Promise<Project> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) {
      throw new AppError('NOT_FOUND', 'Project not found.');
    }
    const decision = allow(actor, 'project.dashboard.view', projectToPolicyResource(project));
    if (!decision.allowed) {
      throw new AppError('NOT_FOUND', 'Project not found.');
    }
    return project;
  }

  async listProjects(
    actor: SessionActor,
    filter: ProjectListFilter = {}
  ): Promise<PaginatedResult<Project>> {
    const raw = filter.query
      ? await this.repos.projects.searchByText(actor.user.instituteId, filter.query)
      : await this.repos.projects.listByProgrammeAndStatus(
          actor.user.instituteId,
          filter.programmeId,
          filter.status
        );

    // Build scope filter FIRST before counting or paginating!
    let scoped = filterByScope(actor, 'project.dashboard.view', raw, projectToPolicyResource);

    if (filter.programmeId) {
      scoped = scoped.filter(
        (p) => p.programmeId === filter.programmeId || (p.coProgrammeIds ?? []).includes(filter.programmeId!)
      );
    }
    if (filter.verticalId) {
      scoped = scoped.filter(
        (p) => p.primaryVertical === filter.verticalId || (p.secondaryVerticals ?? []).includes(filter.verticalId!)
      );
    }
    if (filter.category) {
      scoped = scoped.filter((p) => p.category === filter.category);
    }
    if (filter.departmentId) scoped = scoped.filter((p) => p.departmentId === filter.departmentId);
    if (filter.themeId) scoped = scoped.filter((p) => p.themeId === filter.themeId);
    if (filter.academicYear) scoped = scoped.filter((p) => p.academicYear === filter.academicYear);
    if (filter.status) scoped = scoped.filter((p) => p.status === filter.status);
    if (filter.techTag) {
      const t = filter.techTag.toLowerCase();
      scoped = scoped.filter((p) => p.techTags.some((tag) => tag.toLowerCase() === t));
    }
    if (filter.mentorId) {
      const members = await this.repos.projectMembers.list();
      const mentoredIds = new Set(
        members
          .filter((m) => m.active && m.projectRole === 'MENTOR' && m.userId === filter.mentorId)
          .map((m) => m.projectId)
      );
      scoped = scoped.filter((p) => mentoredIds.has(p.id));
    }

    scoped.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const totalInScope = scoped.length;
    const limit = Math.max(1, Math.min(filter.limit ?? 50, 200));
    const startIdx = filter.cursor ? Number(filter.cursor) || 0 : 0;
    const items = scoped.slice(startIdx, startIdx + limit);
    const nextCursor = startIdx + limit < totalInScope ? String(startIdx + limit) : null;

    return { items, nextCursor, totalInScope };
  }

  async updateProject(params: {
    actor: SessionActor;
    projectId: string;
    patch: Partial<
      Pick<
        Project,
        | 'title'
        | 'abstract'
        | 'domain'
        | 'themeId'
        | 'sdgTags'
        | 'techTags'
        | 'status'
        | 'coProgrammeIds'
        | 'category'
        | 'categoryMetadata'
        | 'primaryVertical'
        | 'secondaryVerticals'
        | 'verticalMetadata'
        | 'term'
      >
    >;
    idempotencyKey?: string;
  }): Promise<Project> {
    const project = await this.repos.projects.getById(params.projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(params.actor, 'project.record.write', projectToPolicyResource(project));
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

    // Mentors can comment only; scoped heads of co-programmes are blocked by policy (primary only).
    if (decision.level === 'OWN_COMMENT') {
      throw new AppError('FORBIDDEN', 'Mentors may comment on projects but cannot edit project records.');
    }

    // Category lock: changing category once ANY file OR ANY IPR request exists is blocked!
    if (params.patch.category && params.patch.category !== project.category) {
      const files = (await this.repos.files.list()).filter((f) => f.projectId === project.id);
      const iprRequests = await this.repos.iprRequests.listByProject(project.id);
      if (files.length > 0 || iprRequests.length > 0) {
        throw new AppError(
          'CONFLICT',
          `Cannot change project category from ${project.category} to ${params.patch.category} because this project already has ${files.length} file(s) and ${iprRequests.length} IPR request(s).`,
          { fileCount: files.length, iprRequestCount: iprRequests.length }
        );
      }
    }

    const nextCategory = params.patch.category ?? project.category;
    const nextCatMeta = params.patch.categoryMetadata ?? project.categoryMetadata;
    const nextPrimaryVertical = params.patch.primaryVertical ?? project.primaryVertical;
    const nextVertMeta = params.patch.verticalMetadata ?? project.verticalMetadata;

    if (params.patch.categoryMetadata) {
      await this.validateMetadataForTarget(
        project.instituteId,
        'CATEGORY',
        nextCategory,
        nextCatMeta,
        true
      );
    }
    if (params.patch.verticalMetadata) {
      await this.validateMetadataForTarget(
        project.instituteId,
        'VERTICAL',
        nextPrimaryVertical,
        nextVertMeta,
        true
      );
    }

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'project.update',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const before = {
          title: project.title,
          status: project.status,
          category: project.category,
          primaryVertical: project.primaryVertical,
        };
        const nextCoProgrammes = params.patch.coProgrammeIds
          ? Array.from(new Set(params.patch.coProgrammeIds.filter((id) => id && id !== project.programmeId)))
          : project.coProgrammeIds;
        const nextSecondaryVerticals = params.patch.secondaryVerticals
          ? Array.from(new Set(params.patch.secondaryVerticals.filter((v) => v && v !== nextPrimaryVertical)))
          : project.secondaryVerticals;

        const updated = await this.repos.projects.update({
          ...project,
          title: params.patch.title !== undefined ? params.patch.title.trim() : project.title,
          abstract: params.patch.abstract !== undefined ? sanitizeRichText(params.patch.abstract.trim()) : project.abstract,
          domain: params.patch.domain !== undefined ? params.patch.domain.trim() : project.domain,
          themeId: params.patch.themeId ?? project.themeId,
          sdgTags: params.patch.sdgTags ?? project.sdgTags,
          techTags: params.patch.techTags ?? project.techTags,
          status: params.patch.status ?? project.status,
          coProgrammeIds: nextCoProgrammes,
          category: nextCategory,
          categoryMetadata: nextCatMeta,
          primaryVertical: nextPrimaryVertical,
          secondaryVerticals: nextSecondaryVerticals,
          verticalMetadata: nextVertMeta,
          term: params.patch.term ?? project.term,
          lastActivityAt: at,
          stalled: false,
          updatedAt: at,
        });
        return {
          result: updated,
          audit: {
            action: 'UPDATED_PROJECT',
            recordType: 'PROJECT',
            recordId: updated.id,
            before,
            after: {
              title: updated.title,
              status: updated.status,
              programmeId: updated.programmeId,
              category: updated.category,
              primaryVertical: updated.primaryVertical,
            },
          },
        };
      },
    });
    return result;
  }

  // A2: Add member (external collaborators require both owner AND mentor approval).
  async addMember(params: {
    actor: SessionActor;
    projectId: string;
    email: string;
    projectRole: ProjectRole;
    isExternal?: boolean;
  }): Promise<{ member: ProjectMember; approvalRequired: boolean }> {
    const project = await this.repos.projects.getById(params.projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const actorRole = params.actor.projectRoles[project.id];
    const isAdmin = params.actor.roleAssignments.some((a) => a.role === 'SUPER_ADMIN');
    if (actorRole !== 'OWNER' && !isAdmin) {
      throw new AppError('FORBIDDEN', 'Only the project owner can manage members.');
    }

    const email = params.email.trim().toLowerCase();
    let user = await this.repos.users.getByEmail(project.instituteId, email);
    const isExternal = Boolean(params.isExternal || user?.isExternal);

    if (!user) {
      const at = nowUtcIso(this.clock);
      user = await this.repos.users.insert({
        id: generateUuid(),
        instituteId: project.instituteId,
        createdAt: at,
        updatedAt: at,
        createdBy: params.actor.user.id,
        email,
        name: email.split('@')[0],
        initials: email.slice(0, 2).toUpperCase(),
        programmeId: project.programmeId,
        departmentId: project.departmentId,
        status: 'INVITED',
        dobBand: '18_PLUS',
        isExternal: true,
        mfaVerified: false,
        deletedAt: null,
        authSubject: `ext:${email}`,
      });
    }

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'project.member.add',
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const member = await this.repos.projectMembers.insert({
          id: generateUuid(),
          instituteId: project.instituteId,
          createdAt: at,
          updatedAt: at,
          createdBy: params.actor.user.id,
          projectId: project.id,
          userId: user!.id,
          projectRole: params.projectRole,
          isExternal,
          ownerApproved: true,
          mentorApproved: !isExternal, // External requires mentor sign-off
          active: !isExternal,
          removedAt: null,
        });

        if (isExternal) {
          await this.repos.approvals.insert({
            id: generateUuid(),
            instituteId: project.instituteId,
            createdAt: at,
            updatedAt: at,
            createdBy: params.actor.user.id,
            type: 'EXTERNAL_COLLABORATOR',
            subjectId: member.id,
            projectId: project.id,
            programmeId: project.programmeId,
            verticalId: project.primaryVertical,
            category: project.category,
            departmentId: project.departmentId,
            themeId: project.themeId,
            title: `External collaborator: ${user!.name}`,
            description: `Approve external collaborator ${user!.email} on ${project.code}.`,
            requestedBy: params.actor.user.id,
            approverRole: 'FACULTY_MENTOR',
            status: 'PENDING',
            comment: null,
            decidedBy: null,
            decidedAt: null,
            payload: { memberId: member.id, projectId: project.id },
          });
        }

        return {
          result: { member, approvalRequired: isExternal },
          audit: {
            action: 'ADDED_PROJECT_MEMBER',
            recordType: 'PROJECT_MEMBER',
            recordId: member.id,
            after: { projectId: project.id, userId: user!.id, projectRole: params.projectRole, isExternal },
          },
        };
      },
    });

    if (!isExternal) {
      await this.notifications.notify({
        instituteId: project.instituteId,
        userId: user.id,
        type: 'PROJECT_MEMBER_ADDED',
        title: `Added to project ${project.code}`,
        body: `You were added as ${params.projectRole} to "${project.title}".`,
        refType: 'PROJECT',
        refId: project.id,
      });
    }
    return result;
  }

  async approveExternalMember(params: {
    actor: SessionActor;
    memberId: string;
    approved: boolean;
    comment?: string;
  }): Promise<ProjectMember> {
    const member = await this.repos.projectMembers.getById(params.memberId);
    if (!member) throw new AppError('NOT_FOUND', 'Member record not found.');
    const actorRole = params.actor.projectRoles[member.projectId];
    const hasFacultyRole = params.actor.roleAssignments.some((a) => a.role === 'FACULTY_MENTOR');
    if (actorRole !== 'MENTOR' && !hasFacultyRole) {
      throw new AppError('FORBIDDEN', 'Mentor approval is required for external collaborators.');
    }

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'project.member.approve_external',
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const updated = await this.repos.projectMembers.update({
          ...member,
          mentorApproved: params.approved,
          active: params.approved && member.ownerApproved,
          updatedAt: at,
        });
        return {
          result: updated,
          audit: {
            action: params.approved ? 'APPROVED_EXTERNAL_COLLABORATOR' : 'REJECTED_EXTERNAL_COLLABORATOR',
            recordType: 'PROJECT_MEMBER',
            recordId: updated.id,
            after: { projectId: updated.projectId, active: updated.active, comment: params.comment ?? '' },
          },
        };
      },
    });
    return result;
  }

  // Removing a member ends access immediately while preserving past contribution attribution.
  async removeMember(actor: SessionActor, projectId: string, userId: string): Promise<ProjectMember> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    if (actor.projectRoles[projectId] !== 'OWNER') {
      throw new AppError('FORBIDDEN', 'Only the project owner can remove members.');
    }
    const members = await this.repos.projectMembers.list();
    const target = members.find((m) => m.projectId === projectId && m.userId === userId && m.active);
    if (!target) throw new AppError('NOT_FOUND', 'Active member not found.');

    const { result } = await this.uow.run({
      actor,
      actionName: 'project.member.remove',
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const updated = await this.repos.projectMembers.update({
          ...target,
          active: false,
          removedAt: at,
          updatedAt: at,
        });
        return {
          result: updated,
          audit: {
            action: 'REMOVED_PROJECT_MEMBER',
            recordType: 'PROJECT_MEMBER',
            recordId: updated.id,
            after: { projectId, userId, contributionsRetained: true },
          },
        };
      },
    });
    return result;
  }

  // A4: Store Git URL only + visibility flag (never code). Warn on held projects if PUBLIC.
  async linkGitRepository(params: {
    actor: SessionActor;
    projectId: string;
    gitUrl: string;
  }): Promise<{ project: Project; warning: string | null }> {
    if (!isSafeHttpUrl(params.gitUrl)) {
      throw new AppError('VALIDATION_FAILED', 'Only valid http/https repository URLs are allowed.');
    }
    const project = await this.repos.projects.getById(params.projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(params.actor, 'project.record.write', projectToPolicyResource(project));
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

    const detected = await this.gitChecker.checkVisibility(params.gitUrl);
    const warning =
      project.ipHold && detected === 'PUBLIC'
        ? 'WARNING: This Git repository appears PUBLIC while the project is under IP Hold. Public disclosure in India can destroy patent novelty.'
        : null;

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'project.git.link',
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const updated = await this.repos.projects.update({
          ...project,
          gitUrl: params.gitUrl.trim(),
          gitVisibility: detected,
          lastActivityAt: at,
          updatedAt: at,
        });
        return {
          result: { project: updated, warning },
          audit: {
            action: 'LINKED_GIT_REPOSITORY',
            recordType: 'PROJECT',
            recordId: updated.id,
            after: { gitUrl: updated.gitUrl, gitVisibility: detected, ipHoldWarning: Boolean(warning) },
          },
        };
      },
    });

    if (warning) {
      const assignments = await this.repos.roleAssignments.list();
      const coordinators = assignments.filter((a) => a.role === 'IPR_COORDINATOR');
      for (const c of coordinators) {
        await this.notifications.notify({
          instituteId: project.instituteId,
          userId: c.userId,
          type: 'GIT_PUBLIC_WARNING',
          title: `Public Git repo linked on IP-held project ${project.code}`,
          body: warning,
          refType: 'PROJECT',
          refId: project.id,
        });
      }
    }

    return result;
  }

  // A5 & A6: SINGLE service function allowed to change project visibility!
  async changeVisibility(params: {
    actor: SessionActor;
    projectId: string;
    targetVisibility: Visibility;
    approvedByBoard?: boolean; // Set true only when invoked by ApprovalService
    idempotencyKey?: string;
  }): Promise<{ project: Project; approvalQueued?: Approval }> {
    const project = await this.repos.projects.getById(params.projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');

    const decision = allow(params.actor, 'project.visibility.change', projectToPolicyResource(project));
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found or visibility change denied.');

    if (project.ipHold && params.targetVisibility !== 'PRIVATE') {
      throw new AppError(
        'IP_HOLD_ACTIVE',
        'Pre-disclosure blocked: Project is under IP Hold. The IPR Coordinator must release the hold with an official application/diary number before changing visibility.'
      );
    }

    if (project.ipHoldPublicRepoAlert && params.targetVisibility === 'PUBLIC_SHOWCASE') {
      throw new AppError(
        'IP_HOLD_ACTIVE',
        'Public showcase blocked: A linked Git repository is currently PUBLIC on an IP-held project. Resolve the IP_HOLD_PUBLIC_REPO alert first.'
      );
    }

    // Thesis publication disclosure warning (category-specific rule §3).
    const thesisWarning = await this.computeThesisShowcaseWarning(project);

    // Requesting PUBLIC_SHOWCASE queues an approval if not already approved by Convener/Innovation Head.
    if (
      params.targetVisibility === 'PUBLIC_SHOWCASE' &&
      !params.approvedByBoard &&
      decision.level !== 'APPROVE_SHOWCASE'
    ) {
      const { result } = await this.uow.run({
        actor: params.actor,
        actionName: 'project.visibility.request_showcase',
        idempotencyKey: params.idempotencyKey,
        execute: async () => {
          const at = nowUtcIso(this.clock);
          const approval = await this.repos.approvals.insert({
            id: generateUuid(),
            instituteId: project.instituteId,
            createdAt: at,
            updatedAt: at,
            createdBy: params.actor.user.id,
            type: 'SHOWCASE',
            subjectId: project.id,
            projectId: project.id,
            programmeId: project.programmeId,
            verticalId: project.primaryVertical,
            category: project.category,
            departmentId: project.departmentId,
            themeId: project.themeId,
            title: `Public showcase request: ${project.title}`,
            description: `Approval requested to publish an allow-listed snapshot of ${project.code}.`,
            warning: thesisWarning,
            requestedBy: params.actor.user.id,
            approverRole: 'INNOVATION_HEAD',
            status: 'PENDING',
            comment: null,
            decidedBy: null,
            decidedAt: null,
            payload: {
              projectId: project.id,
              targetVisibility: 'PUBLIC_SHOWCASE',
              thesisPublicationWarning: thesisWarning,
            },
          });
          return {
            result: { project, approvalQueued: approval, warning: thesisWarning },
            audit: {
              action: 'REQUESTED_PUBLIC_SHOWCASE',
              recordType: 'PROJECT',
              recordId: project.id,
              after: {
                approvalId: approval.id,
                programmeId: project.programmeId,
                thesisPublicationWarning: thesisWarning,
              },
            },
          };
        },
      });
      return result;
    }

    // Build allow-listed Public Showcase snapshot (A11) with under-18 guardian consent suppression.
    let snapshot: ShowcaseSnapshot | null = project.showcaseSnapshot;
    if (params.targetVisibility === 'PUBLIC_SHOWCASE') {
      snapshot = await this.buildShowcaseSnapshot(params.actor, project);
    }

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'project.visibility.change',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const before = { visibility: project.visibility };
        const updated = await this.repos.projects.update({
          ...project,
          visibility: params.targetVisibility,
          showcaseSnapshot: snapshot,
          lastActivityAt: at,
          updatedAt: at,
        });
        return {
          result: { project: updated },
          audit: {
            action: 'CHANGED_PROJECT_VISIBILITY',
            recordType: 'PROJECT',
            recordId: updated.id,
            before,
            after: { visibility: updated.visibility, programmeId: updated.programmeId },
          },
        };
      },
    });

    await this.events.publish({
      type: 'project.visibility_changed',
      at: nowUtcIso(this.clock),
      instituteId: project.instituteId,
      actorId: params.actor.user.id,
      payload: { projectId: project.id, visibility: params.targetVisibility },
    });

    return result;
  }

  async computeThesisShowcaseWarning(project: Project): Promise<string | null> {
    if (project.category !== 'THESIS_WHITE_PAPER') return null;
    const pubStatus = String(project.categoryMetadata?.publicationStatus ?? 'none');
    if (pubStatus !== 'none' && pubStatus !== 'submitted') return null;
    const iprRequests = await this.repos.iprRequests.listByProject(project.id);
    if (iprRequests.length === 0) return null;
    return 'WARNING: Thesis/white paper has publicationStatus "' + pubStatus + '" while an IPR request exists. Public showcase may affect publication timing and novelty.';
  }

  // A11: Allow-listed snapshot only; members UNDER_18 omitted unless active guardian consent exists!
  async buildShowcaseSnapshot(actor: SessionActor, project: Project): Promise<ShowcaseSnapshot> {
    const members = (await this.repos.projectMembers.list()).filter(
      (m) => m.projectId === project.id && m.active
    );
    const consents = await this.repos.consents.list();
    const theme = await this.repos.themes.getById(project.themeId);
    const programme = await this.repos.programmes.getById(project.programmeId);
    const dept = project.departmentId ? await this.repos.departments.getById(project.departmentId) : null;
    const thesisWarning = await this.computeThesisShowcaseWarning(project);

    const teamDisplay: ShowcaseSnapshot['teamDisplay'] = [];
    for (const m of members) {
      const user = await this.repos.users.getById(m.userId);
      if (!user || user.deletedAt) continue;
      const isMinor = user.dobBand === 'UNDER_18';
      const hasGuardian = consents.some(
        (c) =>
          c.userId === user.id &&
          c.purpose === 'GUARDIAN_CONSENT' &&
          Boolean(c.guardianRef) &&
          !c.withdrawnAt
      );
      const hasPhotoConsent = consents.some(
        (c) =>
          c.userId === user.id &&
          c.purpose === 'PUBLIC_SHOWCASE_PHOTO' &&
          !c.withdrawnAt
      );
      const hasNameConsent = consents.some(
        (c) =>
          c.userId === user.id &&
          c.purpose === 'PUBLIC_SHOWCASE_NAME' &&
          !c.withdrawnAt
      );

      if (isMinor && !hasGuardian) {
        teamDisplay.push({
          userId: user.id,
          name: 'Team Member (Under 18)',
          role: m.projectRole,
          redactedMinor: true,
          photoAllowed: false,
        });
      } else {
        teamDisplay.push({
          userId: user.id,
          name: hasNameConsent ? user.name : 'Team Member',
          role: m.projectRole,
          redactedMinor: false,
          photoAllowed: isMinor ? hasGuardian && hasPhotoConsent : hasPhotoConsent,
        });
      }
    }

    const files = (await this.repos.files.list()).filter(
      (f) => f.projectId === project.id && !f.quarantinedFlaggedBy
    );
    const approvedImages: ShowcaseSnapshot['approvedImages'] = [];
    for (const f of files) {
      if (/\.(png|jpe?g|webp)$/i.test(f.name)) {
        approvedImages.push({
          fileId: f.id,
          fileName: f.name,
          caption: `${project.title} — ${f.name}`,
        });
      }
    }

    return {
      approvedAt: nowUtcIso(this.clock),
      approvedBy: actor.user.id,
      title: project.title,
      abstract: project.abstract,
      themeId: project.themeId,
      themeName: theme?.name ?? project.domain,
      programmeId: project.programmeId,
      programmeName: programme?.name ?? project.programmeId,
      departmentName: dept?.name,
      category: project.category,
      primaryVertical: project.primaryVertical,
      verticals: [project.primaryVertical, ...(project.secondaryVerticals ?? [])],
      tags: [...project.sdgTags, ...project.techTags],
      thesisPublicationWarning: thesisWarning,
      approvedImages,
      teamDisplay,
    };
  }

  async getPublicShowcaseProject(projectId: string): Promise<ShowcaseSnapshot> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt || project.ipHold || project.visibility !== 'PUBLIC_SHOWCASE') {
      throw new AppError('NOT_FOUND', 'Public showcase project not found.');
    }
    if (!project.showcaseSnapshot) {
      throw new AppError('NOT_FOUND', 'Approved showcase snapshot unavailable.');
    }
    return project.showcaseSnapshot;
  }

  async listPublicShowcases(instituteId: string): Promise<Array<{ projectId: string; code: string; snapshot: ShowcaseSnapshot }>> {
    const projects = await this.repos.projects.list();
    return projects
      .filter((p) => p.instituteId === instituteId && !p.deletedAt && !p.ipHold && p.visibility === 'PUBLIC_SHOWCASE' && p.showcaseSnapshot)
      .map((p) => ({
        projectId: p.id,
        code: p.code,
        snapshot: p.showcaseSnapshot!,
      }));
  }

  // A7: Milestones
  async addMilestone(params: {
    actor: SessionActor;
    projectId: string;
    title: string;
    ownerId: string;
    dueDate: string;
  }): Promise<Milestone> {
    const project = await this.getProjectById(params.actor, params.projectId);
    if (project.archived) throw new AppError('FORBIDDEN', 'Project is archived.');
    const at = nowUtcIso(this.clock);
    const milestone = await this.repos.milestones.insert({
      id: generateUuid(),
      instituteId: project.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actor.user.id,
      projectId: project.id,
      title: params.title.trim(),
      ownerId: params.ownerId,
      dueDate: params.dueDate,
      status: 'PENDING',
      mentorReviewed: false,
      reviewedBy: null,
      reviewedAt: null,
    });
    if (this.activityService) {
      await this.activityService.record({
        instituteId: project.instituteId,
        projectId: project.id,
        source: 'PORTAL',
        type: 'MILESTONE_CREATED',
        actorUserId: params.actor.user.id,
        occurredAt: at,
        meta: { milestoneId: milestone.id },
        externalEventId: `portal:ms-create:${milestone.id}`,
      });
    }
    return milestone;
  }

  async reviewMilestone(actor: SessionActor, milestoneId: string): Promise<Milestone> {
    const ms = await this.repos.milestones.getById(milestoneId);
    if (!ms) throw new AppError('NOT_FOUND', 'Milestone not found.');
    const isMentor = actor.projectRoles[ms.projectId] === 'MENTOR' || actor.roleAssignments.some((a) => a.role === 'FACULTY_MENTOR');
    if (!isMentor) throw new AppError('FORBIDDEN', 'Only a mentor can mark a milestone reviewed.');
    const at = nowUtcIso(this.clock);
    return this.repos.milestones.update({
      ...ms,
      mentorReviewed: true,
      reviewedBy: actor.user.id,
      reviewedAt: at,
      updatedAt: at,
    });
  }

  // A8: Polymorphic comments + mentions
  async addComment(params: {
    actor: SessionActor;
    projectId: string;
    refType: Comment['refType'];
    refId: string;
    body: string;
    mentions?: string[];
  }): Promise<Comment> {
    const project = await this.getProjectById(params.actor, params.projectId);
    const at = nowUtcIso(this.clock);
    const comment = await this.repos.comments.insert({
      id: generateUuid(),
      instituteId: project.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actor.user.id,
      projectId: project.id,
      refType: params.refType,
      refId: params.refId,
      authorId: params.actor.user.id,
      body: sanitizeRichText(params.body.trim()),
      mentions: params.mentions ?? [],
    });
    await this.repos.projects.update({
      ...project,
      lastActivityAt: at,
      stalled: false,
      updatedAt: at,
    });
    for (const userId of comment.mentions) {
      await this.notifications.notify({
        instituteId: project.instituteId,
        userId,
        type: 'COMMENT_MENTION',
        title: `Mentioned on ${project.code}`,
        body: `${params.actor.user.name} mentioned you in a comment.`,
        refType: comment.refType,
        refId: comment.refId,
      });
    }
    if (this.activityService) {
      await this.activityService.record({
        instituteId: project.instituteId,
        projectId: project.id,
        source: 'PORTAL',
        type: 'COMMENT_ADDED',
        actorUserId: params.actor.user.id,
        occurredAt: at,
        meta: { commentId: comment.id, refType: comment.refType },
        externalEventId: `portal:cmt:${comment.id}`,
      });
    }
    return comment;
  }

  // A12: YUKTI/reporting export data
  async exportProjectForYukti(actor: SessionActor, projectId: string): Promise<{
    json: Record<string, unknown>;
    csv: string;
    sha256: string;
  }> {
    const project = await this.getProjectById(actor, projectId);
    const programme = await this.repos.programmes.getById(project.programmeId);
    const theme = await this.repos.themes.getById(project.themeId);
    const payload = {
      code: project.code,
      title: project.title,
      abstract: project.abstract,
      programme: programme?.name ?? project.programmeId,
      coProgrammes: (project.coProgrammeIds ?? []).join('; '),
      category: project.category,
      primaryVertical: project.primaryVertical,
      secondaryVerticals: (project.secondaryVerticals ?? []).join('; '),
      theme: theme?.name ?? project.themeId,
      academicYear: project.academicYear,
      term: project.term ?? '',
      status: project.status,
      sdgTags: project.sdgTags.join('; '),
      ipHold: project.ipHold,
      exportedAtIst: toIstCalendarDate(nowUtcIso(this.clock)),
    };
    const header = Object.keys(payload).join(',');
    const row = Object.values(payload).map((v) => JSON.stringify(v)).join(',');
    const csv = `${header}\n${row}`;
    const sha256 = await sha256String(csv);
    return { json: payload, csv, sha256 };
  }

  // A13: Archive at year end (read-only)
  async archiveProject(actor: SessionActor, projectId: string): Promise<Project> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const canArchive = allow(actor, 'project.record.write', projectToPolicyResource(project));
    if (!canArchive.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

    const { result } = await this.uow.run({
      actor,
      actionName: 'project.archive',
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const updated = await this.repos.projects.update({
          ...project,
          archived: true,
          archivedAt: at,
          updatedAt: at,
        });
        return {
          result: updated,
          audit: {
            action: 'ARCHIVED_PROJECT',
            recordType: 'PROJECT',
            recordId: updated.id,
            after: { archived: true, programmeId: updated.programmeId },
          },
        };
      },
    });
    return result;
  }
}
