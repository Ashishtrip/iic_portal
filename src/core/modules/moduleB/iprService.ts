// Module B: IPR Filing Workflow Service (B1–B12).
// Starting a request atomically forces project.ipHold=true & visibility=PRIVATE.

import { ActivityService } from '../../activity/activityService';
import { canonicalJson, generateUuid, sha256String } from '../../crypto';
import { AppError } from '../../errors';
import { DomainEventBus } from '../../events';
import { NotificationService } from '../../foundation/notificationService';
import { allow } from '../../policy/policy';
import { RepositoryBundle } from '../../repositories/interfaces';
import { sanitizeRichText } from '../../sanitize';
import { UnitOfWork } from '../../tx/unitOfWork';
import { nowUtcIso, toIstCalendarDate } from '../../time';
import {
  ApplicantType,
  Comment,
  DraftFigure,
  IdeaFormData,
  IprDraft,
  IprInventor,
  IprRequest,
  IprReview,
  IprType,
  IprWorkKind,
  PostFilingStatus,
  PriorArtRecord,
  Project,
  ProjectCategory,
  SessionActor,
  TriageOutcome,
  ValidationResult,
} from '../../types';
import { computeDeadlinesForTrigger, suggestFeeSchedule } from './deadlineFeeEngine';
import { generateFilingDossier } from './dossierGenerator';
import { RoutingEngine } from './routingEngine';
import {
  diffDraftVersions,
  findTransitionRule,
  IprTransitionName,
  SectionDiff,
} from './stateMachine';
import { TemplateEngine } from './templateEngine';
import { validateDraftAgainstTemplate } from './validators';

export interface TransitionPayload {
  comment?: string;
  reason?: string;
  triageOutcome?: TriageOutcome;
  routingOverrideReason?: string;
  publicationDisclosureOverrideReason?: string;
  expertId?: string;
  applicantType?: ApplicantType;
  checklistJson?: Record<string, boolean>;
  officialNumber?: string;
  filedOn?: string;
  postFilingStatus?: PostFilingStatus;
}

function iprToPolicyResource(req: IprRequest, project?: Project | null, extra?: { locked?: boolean; resourceType?: 'PROJECT' | 'IPR_REQUEST' | 'IPR_DRAFT'; resourceId?: string }) {
  return {
    instituteId: req.instituteId,
    programmeId: req.programmeId ?? project?.programmeId,
    coProgrammeIds: project?.coProgrammeIds ?? [],
    verticals: project
      ? [project.primaryVertical, ...(project.secondaryVerticals ?? [])].filter(Boolean)
      : ['IPR'],
    category: req.category ?? project?.category,
    departmentId: req.departmentId,
    themeId: req.themeId,
    projectId: req.projectId,
    assignedExpertId: req.expertId,
    locked: extra?.locked,
    resourceType: extra?.resourceType ?? 'IPR_REQUEST',
    resourceId: extra?.resourceId ?? req.id,
  };
}

function deriveWorkKind(category: ProjectCategory, requested?: IprWorkKind): IprWorkKind {
  if (requested) return requested;
  if (category === 'HARDWARE') return 'HARDWARE_DEVICE';
  if (category === 'THESIS_WHITE_PAPER') return 'LITERARY_WORK';
  return 'SOFTWARE_CODE';
}

export class IprService {
  private readonly routing: RoutingEngine;
  private activityService: ActivityService | null = null;

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly templates: TemplateEngine,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
    private readonly events: DomainEventBus,
    private readonly clock: () => Date = () => new Date(),
    routingEngine?: RoutingEngine
  ) {
    this.routing = routingEngine ?? new RoutingEngine(repos);
  }

  setActivityService(activity: ActivityService): void {
    this.activityService = activity;
  }

  private async computeDraftManifestHash(contentJson: Record<string, string>, figures: DraftFigure[]): Promise<string> {
    return sha256String(
      canonicalJson({
        contentJson,
        figures: figures.map((f) => ({ figureNo: f.figureNo, sha256: f.sha256, caption: f.caption })),
      })
    );
  }

  // B1 & A6: Create IPR request -> atomically sets project.ipHold=true, visibility=PRIVATE,
  // auto-adds 'IPR' secondary vertical, and records routing recommendation + screening flags.
  // Supports MULTIPLE IPR requests per project sharing IP Hold.
  async createIprRequest(params: {
    actor: SessionActor;
    projectId: string;
    type: IprType;
    workKind?: IprWorkKind;
    ideaForm: IdeaFormData;
    inventors?: Array<{ userId?: string; externalName?: string; externalEmail?: string; contribution: string }>;
    idempotencyKey?: string;
  }): Promise<IprRequest> {
    const project = await this.repos.projects.getById(params.projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');

    const decision = allow(params.actor, 'ipr.request.start', {
      instituteId: project.instituteId,
      programmeId: project.programmeId,
      coProgrammeIds: project.coProgrammeIds ?? [],
      verticals: [project.primaryVertical, ...(project.secondaryVerticals ?? [])].filter(Boolean),
      category: project.category,
      departmentId: project.departmentId,
      themeId: project.themeId,
      projectId: project.id,
      resourceType: 'PROJECT',
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found or action not permitted.');

    const template = await this.templates.getLatestPublished(params.type, 1, project.category);
    if (!template) {
      throw new AppError('CONFLICT', `No published Draft 1 template available for ${params.type}.`);
    }

    const routingEval = await this.routing.evaluateIdeaRouting({
      instituteId: project.instituteId,
      category: project.category,
      ideaForm: params.ideaForm,
      categoryMetadata: project.categoryMetadata,
    });

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'ipr.create',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const existing = await this.repos.iprRequests.list();
        const codePrefix = params.type === 'PATENT' ? 'PAT' : 'COP';
        const code = `IIC-2026-${codePrefix}-${String(existing.length + 101).padStart(3, '0')}`;

        const disclosureFlagged =
          params.ideaForm.hasPriorDisclosure ||
          params.ideaForm.priorPublicDisclosures.length > 0 ||
          Boolean(params.ideaForm.plannedPublicationDate);

        const workKind = deriveWorkKind(project.category, params.workKind ?? params.ideaForm.workKind);

        const request: IprRequest = {
          id: generateUuid(),
          instituteId: project.instituteId,
          createdAt: at,
          updatedAt: at,
          createdBy: params.actor.user.id,
          code,
          projectId: project.id,
          programmeId: project.programmeId,
          departmentId: project.departmentId,
          themeId: project.themeId,
          category: project.category,
          type: params.type,
          route: params.type,
          workKind,
          routingRecommendation: routingEval.recommendedRoute,
          routingScreeningFlags: routingEval.screeningFlags,
          routingOverrideReason: null,
          publicationDisclosureOverrideReason: null,
          triageOutcome: null,
          stage: 'DRAFT_IDEA',
          status: 'OPEN',
          applicantType: params.ideaForm.applicantTypeRequest,
          templateVersionId: template.id,
          expertId: null,
          expertMatchWarning: null,
          officialNumber: null,
          filedOn: null,
          postFilingStatus: null,
          holdReason: null,
          ipHoldReleasedIndividually: false,
          ipHoldReleaseNumber: null,
          ideaForm: {
            ...params.ideaForm,
            workKind,
            title: params.ideaForm.title.trim() || project.title,
          },
          disclosureFlagged,
          priorArt: null,
          draft2ExpertApproved: false,
          draft2CoordinatorApproved: false,
          dossierHash: null,
          dossierGeneratedAt: null,
          dossierHtml: null,
        };

        await this.repos.iprRequests.insert(request);

        // Enforce IP HOLD + force PRIVATE + auto-add 'IPR' vertical inside the SAME transaction!
        const beforeVis = project.visibility;
        const nextSecondary =
          project.primaryVertical === 'IPR' || (project.secondaryVerticals ?? []).includes('IPR')
            ? project.secondaryVerticals ?? []
            : [...(project.secondaryVerticals ?? []), 'IPR'];

        await this.repos.projects.update({
          ...project,
          secondaryVerticals: nextSecondary,
          ipHold: true,
          visibility: 'PRIVATE',
          showcaseSnapshot: null,
          lastActivityAt: at,
          updatedAt: at,
        });

        // Seed inventors from request payload or active project members
        const invList: Array<{
          userId?: string;
          externalName?: string;
          externalEmail?: string;
          contribution: string;
        }> =
          params.inventors && params.inventors.length > 0
            ? params.inventors
            : (await this.repos.projectMembers.list())
                .filter((m) => m.projectId === project.id && m.active && m.projectRole !== 'VIEWER')
                .map((m) => ({
                  userId: m.userId,
                  contribution: m.projectRole === 'OWNER' ? 'Lead inventor / author' : 'Co-contributor',
                }));

        const institute = await this.repos.institutes.getById(project.instituteId);
        const sigMethod = institute?.signatureMethod ?? 'IN_APP_HASH';

        for (const inv of invList) {
          await this.repos.iprInventors.insert({
            id: generateUuid(),
            instituteId: project.instituteId,
            createdAt: at,
            updatedAt: at,
            createdBy: params.actor.user.id,
            requestId: request.id,
            userId: inv.userId ?? null,
            externalName: inv.externalName ?? null,
            externalEmail: inv.externalEmail ?? null,
            contribution: inv.contribution,
            confirmedAt: null,
            confirmedHash: null,
            signatureMethod: sigMethod,
          });
        }

        return {
          result: request,
          audit: {
            action: 'STARTED_IPR_REQUEST_AND_IP_HOLD',
            recordType: 'IPR_REQUEST',
            recordId: request.id,
            before: { visibility: beforeVis, ipHold: project.ipHold },
            after: {
              projectId: project.id,
              programmeId: project.programmeId,
              category: project.category,
              route: request.route,
              workKind: request.workKind,
              routingRecommendation: request.routingRecommendation,
              routingScreeningFlags: request.routingScreeningFlags,
              ipHold: true,
              visibility: 'PRIVATE',
              disclosureFlagged,
            },
          },
        };
      },
    });

    await this.events.publish({
      type: 'project.visibility_changed',
      at: nowUtcIso(this.clock),
      instituteId: project.instituteId,
      actorId: params.actor.user.id,
      payload: { projectId: project.id, visibility: 'PRIVATE', reason: 'IP_HOLD_ACTIVATED' },
    });

    return result;
  }

  // Metadata-only access check vs draft content access (always checks explicit grant for non-team).
  async getRequestById(actor: SessionActor, requestId: string): Promise<IprRequest> {
    const req = await this.repos.iprRequests.getById(requestId);
    if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');

    const project = await this.repos.projects.getById(req.projectId);
    const res = iprToPolicyResource(req, project);
    const projectDecision = allow(actor, 'project.dashboard.view', res);
    const draftDecision = allow(actor, 'ipr.draft.read', res);
    const isAssignedExpert = req.expertId === actor.user.id;

    if (!projectDecision.allowed && !draftDecision.allowed && !isAssignedExpert) {
      throw new AppError('NOT_FOUND', 'IPR request not found.');
    }

    // Monitoring roles without explicit IPR grant see pipeline metadata only (never idea disclosures/dossier!).
    if (!draftDecision.allowed) {
      return {
        ...req,
        ideaForm: {
          ...req.ideaForm,
          problem: '[Protected — explicit IPR grant required]',
          existingSolutions: '[Protected]',
          whatIsNew: '[Protected]',
          howItWorks: '[Protected]',
          ownershipDeclaration: '[Protected]',
          softwareTechnicalProblem: undefined,
          softwareTechnicalEffect: undefined,
        },
        dossierHtml: null,
        priorArt: null,
      };
    }

    // Log every audited read of IPR draft content.
    await this.uow.run({
      actor,
      actionName: 'ipr.read',
      execute: async () => ({
        result: true,
        audit: {
          action: 'READ_IPR_CONTENT',
          recordType: 'IPR_REQUEST',
          recordId: req.id,
          after: { projectId: req.projectId, grantUsed: draftDecision.usedGrantId ?? null },
        },
      }),
    });

    return req;
  }

  async listRequestsPipeline(actor: SessionActor): Promise<IprRequest[]> {
    const all = await this.repos.iprRequests.list();
    const projects = await this.repos.projects.list();
    const projectMap = new Map(projects.map((p) => [p.id, p]));

    const visible = all.filter((req) => {
      if (req.instituteId !== actor.user.instituteId) return false;
      // Students NEVER see other students' IPR records, even in the same programme.
      if (actor.projectRoles[req.projectId]) return true;
      if (req.expertId === actor.user.id) return true;
      const canDash = allow(
        actor,
        'project.dashboard.view',
        iprToPolicyResource(req, projectMap.get(req.projectId))
      ).allowed;
      return canDash;
    });

    // Redact draft/idea content for callers without explicit grant.
    return visible.map((req) => {
      const canReadDraft = allow(
        actor,
        'ipr.draft.read',
        iprToPolicyResource(req, projectMap.get(req.projectId))
      ).allowed;
      if (canReadDraft) return req;
      return {
        ...req,
        ideaForm: {
          ...req.ideaForm,
          problem: '[Protected]',
          existingSolutions: '[Protected]',
          whatIsNew: '[Protected]',
          howItWorks: '[Protected]',
        },
        dossierHtml: null,
      };
    });
  }

  async saveIdeaForm(actor: SessionActor, requestId: string, ideaForm: IdeaFormData): Promise<IprRequest> {
    const req = await this.repos.iprRequests.getById(requestId);
    if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');
    const project = await this.repos.projects.getById(req.projectId);
    const dec = allow(actor, 'ipr.draft.write', iprToPolicyResource(req, project));
    if (!dec.allowed) throw new AppError('NOT_FOUND', 'IPR request not found.');
    if (req.stage !== 'DRAFT_IDEA' && req.stage !== 'IDEA_RETURNED') {
      throw new AppError('INVALID_TRANSITION', 'Idea form can only be edited in DRAFT_IDEA or IDEA_RETURNED stage.');
    }
    const disclosureFlagged =
      ideaForm.hasPriorDisclosure ||
      ideaForm.priorPublicDisclosures.length > 0 ||
      Boolean(ideaForm.plannedPublicationDate);
    return this.repos.iprRequests.update({
      ...req,
      ideaForm,
      disclosureFlagged,
      applicantType: ideaForm.applicantTypeRequest,
      updatedAt: nowUtcIso(this.clock),
    });
  }

  async setPriorArtRecord(actor: SessionActor, requestId: string, priorArt: PriorArtRecord): Promise<IprRequest> {
    const req = await this.repos.iprRequests.getById(requestId);
    if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');
    const project = await this.repos.projects.getById(req.projectId);
    const dec = allow(actor, 'ipr.draft.write', iprToPolicyResource(req, project));
    if (!dec.allowed) throw new AppError('NOT_FOUND', 'IPR request not found.');
    return this.repos.iprRequests.update({
      ...req,
      priorArt,
      updatedAt: nowUtcIso(this.clock),
    });
  }

  async getOrCreateWorkingDraft(actor: SessionActor, requestId: string, draftNo: 1 | 2): Promise<IprDraft> {
    const req = await this.repos.iprRequests.getById(requestId);
    if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');
    const project = await this.repos.projects.getById(req.projectId);
    const canRead = allow(actor, 'ipr.draft.read', iprToPolicyResource(req, project));
    if (!canRead.allowed) throw new AppError('NOT_FOUND', 'IPR draft not found.');

    const existing = (await this.repos.iprDrafts.listByRequest(requestId)).filter((d) => d.draftNo === draftNo);
    const unlocked = existing.find((d) => !d.locked);
    if (unlocked) return unlocked;
    if (existing.length > 0 && !allow(actor, 'ipr.draft.write', iprToPolicyResource(req, project)).allowed) {
      return existing[0];
    }

    const template = await this.templates.getLatestPublished(req.type, draftNo, req.category);
    if (!template) {
      throw new AppError('CONFLICT', `No published Draft ${draftNo} template found for ${req.type}.`);
    }

    const nextVersionNo = existing.length > 0 ? Math.max(...existing.map((d) => d.versionNo)) + 1 : 1;
    const seedContent: Record<string, string> = {};
    if (existing.length > 0) {
      // Carry forward previous returned version content into the new editable version
      Object.assign(seedContent, existing[0].contentJson);
    } else if (draftNo === 1) {
      seedContent.title = req.ideaForm.title;
    }

    const at = nowUtcIso(this.clock);
    const draft: IprDraft = {
      id: generateUuid(),
      instituteId: req.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: actor.user.id,
      requestId: req.id,
      projectId: req.projectId,
      draftNo,
      versionNo: nextVersionNo,
      templateVersionId: template.id,
      contentJson: seedContent,
      figures: existing[0]?.figures ?? [],
      contentHash: null,
      submittedAt: null,
      locked: false,
      optimisticVersion: 1,
      lastValidation: null,
    };
    return this.repos.iprDrafts.insert(draft);
  }

  async saveDraftContent(params: {
    actor: SessionActor;
    draftId: string;
    contentJson: Record<string, string>;
    figures?: DraftFigure[];
    expectedOptimisticVersion: number;
  }): Promise<IprDraft> {
    const draft = await this.repos.iprDrafts.getById(params.draftId);
    if (!draft) throw new AppError('NOT_FOUND', 'Draft not found.');
    const req = await this.repos.iprRequests.getById(draft.requestId);
    if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');

    const project = await this.repos.projects.getById(req.projectId);
    const decision = allow(
      params.actor,
      'ipr.draft.write',
      iprToPolicyResource(req, project, {
        locked: draft.locked,
        resourceType: 'IPR_DRAFT',
        resourceId: draft.id,
      })
    );
    if (!decision.allowed) {
      if (draft.locked) throw new AppError('IMMUTABLE_RECORD', 'Draft is locked and immutable.');
      throw new AppError('NOT_FOUND', 'Draft not found.');
    }

    const cleanContent: Record<string, string> = {};
    for (const [k, v] of Object.entries(params.contentJson)) {
      cleanContent[k] = sanitizeRichText(v);
    }

    const updated = await this.repos.iprDrafts.update({
      ...draft,
      contentJson: cleanContent,
      figures: params.figures ?? draft.figures,
      optimisticVersion: params.expectedOptimisticVersion,
      updatedAt: nowUtcIso(this.clock),
    });
    return updated;
  }

  async validateDraft(actor: SessionActor, draftId: string): Promise<ValidationResult> {
    const draft = await this.repos.iprDrafts.getById(draftId);
    if (!draft) throw new AppError('NOT_FOUND', 'Draft not found.');
    const req = await this.repos.iprRequests.getById(draft.requestId);
    if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');
    const project = await this.repos.projects.getById(req.projectId);
    const canRead = allow(actor, 'ipr.draft.read', iprToPolicyResource(req, project));
    if (!canRead.allowed) throw new AppError('NOT_FOUND', 'Draft not found.');

    const template = await this.repos.templateVersions.getById(draft.templateVersionId);
    if (!template) throw new AppError('NOT_FOUND', 'Pinned template version not found.');

    const institute = await this.repos.institutes.getById(req.instituteId);
    const hasAuthorNoc =
      draft.draftNo === 1
        ? true
        : Boolean(draft.contentJson.author_noc?.trim() || req.applicantType === 'STUDENT');

    const validation = validateDraftAgainstTemplate({
      template,
      contentJson: draft.contentJson,
      figures: draft.figures,
      ideaForm: req.ideaForm,
      hasAuthorNoc,
      applicantType: req.applicantType,
      projectCategory: req.category,
      categoryMetadata: project?.categoryMetadata,
      route: req.route ?? req.type,
      similarityThresholdPct: institute?.similarityThresholdPct ?? null,
      publicationDisclosureOverrideReason: req.publicationDisclosureOverrideReason,
    });

    if (!draft.locked) {
      await this.repos.iprDrafts.update({
        ...draft,
        lastValidation: validation,
        updatedAt: nowUtcIso(this.clock),
      });
    }
    return validation;
  }

  async compareDrafts(actor: SessionActor, requestId: string, draftAId?: string, draftBId?: string): Promise<SectionDiff[]> {
    const req = await this.getRequestById(actor, requestId);
    const drafts = await this.repos.iprDrafts.listByRequest(req.id);
    const curr = draftBId ? drafts.find((d) => d.id === draftBId) : drafts[0];
    if (!curr) return [];
    const prev = draftAId
      ? drafts.find((d) => d.id === draftAId) ?? null
      : drafts.find((d) => d.id !== curr.id) ?? null;
    return diffDraftVersions(prev, curr);
  }

  async addAnchoredComment(params: {
    actor: SessionActor;
    draftId: string;
    sectionKey: string;
    charStart: number;
    charEnd: number;
    body: string;
  }): Promise<Comment> {
    const draft = await this.repos.iprDrafts.getById(params.draftId);
    if (!draft) throw new AppError('NOT_FOUND', 'Draft not found.');
    const req = await this.getRequestById(params.actor, draft.requestId);
    const at = nowUtcIso(this.clock);
    return this.repos.comments.insert({
      id: generateUuid(),
      instituteId: req.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actor.user.id,
      projectId: req.projectId,
      refType: 'DRAFT',
      refId: draft.id,
      authorId: params.actor.user.id,
      body: sanitizeRichText(params.body.trim()),
      mentions: [],
      draftVersionId: draft.id,
      sectionKey: params.sectionKey,
      charStart: params.charStart,
      charEnd: params.charEnd,
      resolved: false,
    });
  }

  // B6: Inventor / author confirmation with timestamp & manifest hash.
  async confirmInventor(params: {
    actor: SessionActor;
    requestId: string;
    inventorId: string;
    idempotencyKey?: string;
  }): Promise<IprInventor> {
    const req = await this.repos.iprRequests.getById(params.requestId);
    if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');
    const inventor = await this.repos.iprInventors.getById(params.inventorId);
    if (!inventor || inventor.requestId !== req.id) {
      throw new AppError('NOT_FOUND', 'Inventor record not found.');
    }

    const isSelf = inventor.userId === params.actor.user.id;
    const isCoord = params.actor.roleAssignments.some((a) => a.role === 'IPR_COORDINATOR');
    if (!isSelf && !isCoord) {
      throw new AppError('FORBIDDEN', 'Only the inventor/author or IPR Coordinator can record confirmation.');
    }

    const drafts = await this.repos.iprDrafts.listByRequest(req.id);
    const latestDraft = drafts.find((d) => d.draftNo === 2) ?? drafts[0];
    if (!latestDraft || !latestDraft.contentHash) {
      throw new AppError('CONFLICT', 'A submitted locked draft with manifest hash is required before confirmation.');
    }

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'ipr.inventor.confirm',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const updated = await this.repos.iprInventors.update({
          ...inventor,
          confirmedAt: at,
          confirmedHash: latestDraft.contentHash,
          updatedAt: at,
        });
        return {
          result: updated,
          audit: {
            action: 'CONFIRMED_FINAL_DRAFT',
            recordType: 'IPR_INVENTOR',
            recordId: updated.id,
            after: { requestId: req.id, confirmedHash: latestDraft.contentHash, confirmedAt: at },
          },
        };
      },
    });
    return result;
  }

  // B.1: THE ONLY WAY to change ipr_requests.stage!
  async transition(params: {
    actor: SessionActor;
    requestId: string;
    transitionName: IprTransitionName;
    payload?: TransitionPayload;
    idempotencyKey?: string;
  }): Promise<{ request: IprRequest; replayed: boolean }> {
    const rule = findTransitionRule(params.transitionName);
    if (!rule) {
      throw new AppError('VALIDATION_FAILED', `Unknown transition: ${params.transitionName}`);
    }

    const initialReq = await this.repos.iprRequests.getById(params.requestId);
    if (!initialReq) throw new AppError('NOT_FOUND', 'IPR request not found.');

    const payload = params.payload ?? {};

    const { result, replayed } = await this.uow.run({
      actor: params.actor,
      actionName: `ipr.transition.${params.transitionName}`,
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const req = await this.repos.iprRequests.getById(params.requestId);
        if (!req) throw new AppError('NOT_FOUND', 'IPR request not found.');

        if (!rule.from.includes(req.stage)) {
          throw new AppError(
            'INVALID_TRANSITION',
            `Illegal transition ${params.transitionName} from stage ${req.stage}.`
          );
        }

        // Check caller role against transition allowedRoles.
        const projectRole = params.actor.projectRoles[req.projectId];
        const effectiveRoles = new Set(params.actor.roleAssignments.map((a) => a.role));
        if (projectRole === 'OWNER') effectiveRoles.add('STUDENT_OWNER');
        if (projectRole === 'CONTRIBUTOR') effectiveRoles.add('TEAM_MEMBER');
        if (projectRole === 'MENTOR') effectiveRoles.add('FACULTY_MENTOR');

        const roleMatch = rule.allowedRoles.some((r) => effectiveRoles.has(r));
        if (!roleMatch) {
          throw new AppError('FORBIDDEN', `Role not authorized for transition ${params.transitionName}.`);
        }

        // Experts may only act on requests assigned to them.
        const isCoord = effectiveRoles.has('IPR_COORDINATOR');
        if (
          effectiveRoles.has('IP_EXPERT') &&
          !isCoord &&
          req.expertId !== params.actor.user.id
        ) {
          throw new AppError('NOT_FOUND', 'IPR request not found.');
        }

        const at = nowUtcIso(this.clock);
        let nextStage = rule.to;
        let nextStatus = req.status;
        const patch: Partial<IprRequest> = {};

        // Guard checks per transition
        if (params.transitionName === 'SUBMIT_IDEA') {
          const f = req.ideaForm;
          if (!f.title.trim() || !f.problem.trim() || !f.whatIsNew.trim() || !f.howItWorks.trim()) {
            throw new AppError('VALIDATION_FAILED', 'Idea form missing required problem/novelty/working fields.');
          }
          if (f.hasPriorDisclosure && f.priorPublicDisclosures.length === 0) {
            throw new AppError('VALIDATION_FAILED', 'Disclosure questions marked Yes require date and venue entries.');
          }
          if (f.isSoftwareRelated && (!f.softwareTechnicalProblem?.trim() || !f.softwareTechnicalEffect?.trim())) {
            throw new AppError(
              'VALIDATION_FAILED',
              'Software inventions must answer s.3(k) technical problem and technical effect questions.'
            );
          }
        }

        if (params.transitionName === 'APPROVE_IDEA') {
          if (!payload.triageOutcome || !payload.expertId || !payload.applicantType) {
            throw new AppError(
              'VALIDATION_FAILED',
              'Approving an idea requires triageOutcome, assigned expertId, and applicantType.'
            );
          }

          // Coordinator route override tracking (audit-logged when differing from recommendation).
          if (
            (payload.triageOutcome === 'PATENT' || payload.triageOutcome === 'COPYRIGHT') &&
            req.routingRecommendation &&
            payload.triageOutcome !== req.routingRecommendation
          ) {
            if (!payload.routingOverrideReason?.trim()) {
              throw new AppError(
                'VALIDATION_FAILED',
                `Overriding recommended route ${req.routingRecommendation} to ${payload.triageOutcome} requires routingOverrideReason.`
              );
            }
            patch.routingOverrideReason = payload.routingOverrideReason.trim();
            patch.route = payload.triageOutcome;
            patch.type = payload.triageOutcome;
          }

          if (payload.publicationDisclosureOverrideReason?.trim()) {
            patch.publicationDisclosureOverrideReason = payload.publicationDisclosureOverrideReason.trim();
          }

          // ExpertProfile category matching check (warn if no matching expert exists or assigned expert mismatches).
          const profiles = (await this.repos.expertProfiles.list()).filter(
            (p) => p.instituteId === req.instituteId && p.active
          );
          const assignedProfile = profiles.find((p) => p.userId === payload.expertId);
          const matchingAny = profiles.filter((p) => p.categories.includes(req.category));
          let matchWarning: string | null = null;
          if (!assignedProfile) {
            matchWarning = `No ExpertProfile found for assigned reviewer ${payload.expertId} on category ${req.category}.`;
          } else if (!assignedProfile.categories.includes(req.category)) {
            matchWarning =
              matchingAny.length === 0
                ? `No expert in the institute lists category ${req.category}. Assigned outside domain.`
                : `Assigned expert does not list category ${req.category} in their ExpertProfile (available matches: ${matchingAny.length}).`;
          }

          patch.triageOutcome = payload.triageOutcome;
          patch.expertId = payload.expertId;
          patch.expertMatchWarning = matchWarning;
          patch.applicantType = payload.applicantType;
          // Auto-create explicit read/review grant for the assigned IP Expert!
          await this.repos.grants.insert({
            id: generateUuid(),
            instituteId: req.instituteId,
            createdAt: at,
            updatedAt: at,
            createdBy: params.actor.user.id,
            granteeId: payload.expertId,
            resourceType: 'IPR_REQUEST',
            resourceId: req.id,
            permission: 'ipr.review',
            expiresAt: new Date(this.clock().getTime() + 90 * 86_400_000).toISOString(),
            grantedBy: params.actor.user.id,
            reason: `Assigned reviewer for ${req.code}`,
            isBreakGlass: false,
          });
        }

        if (
          params.transitionName === 'RETURN_IDEA' ||
          params.transitionName === 'RETURN_DRAFT1' ||
          params.transitionName === 'RETURN_DRAFT2'
        ) {
          if (!payload.comment?.trim()) {
            throw new AppError('VALIDATION_FAILED', 'A reviewer comment is required when returning a stage.');
          }
          if (params.transitionName === 'RETURN_DRAFT2') {
            patch.draft2ExpertApproved = false;
            patch.draft2CoordinatorApproved = false;
          }
        }

        if (params.transitionName === 'SUBMIT_DRAFT1' || params.transitionName === 'SUBMIT_DRAFT2') {
          const draftNo: 1 | 2 = params.transitionName === 'SUBMIT_DRAFT1' ? 1 : 2;
          if (draftNo === 2 && req.type === 'PATENT' && !req.priorArt) {
            throw new AppError(
              'VALIDATION_FAILED',
              'Patent route Draft 2 requires a completed prior-art search record before submission.'
            );
          }
          const drafts = (await this.repos.iprDrafts.listByRequest(req.id)).filter((d) => d.draftNo === draftNo);
          const draft = drafts.find((d) => !d.locked);
          if (!draft) {
            throw new AppError('VALIDATION_FAILED', `No editable Draft ${draftNo} found to submit.`);
          }
          const template = await this.repos.templateVersions.getById(draft.templateVersionId);
          if (!template) throw new AppError('NOT_FOUND', 'Draft template missing.');
          const proj = await this.repos.projects.getById(req.projectId);
          const inst = await this.repos.institutes.getById(req.instituteId);
          const validation = validateDraftAgainstTemplate({
            template,
            contentJson: draft.contentJson,
            figures: draft.figures,
            ideaForm: req.ideaForm,
            hasAuthorNoc:
              draftNo === 1
                ? true
                : Boolean(draft.contentJson.author_noc?.trim() || req.applicantType === 'STUDENT'),
            applicantType: req.applicantType,
            projectCategory: req.category,
            categoryMetadata: proj?.categoryMetadata,
            route: req.route ?? req.type,
            similarityThresholdPct: inst?.similarityThresholdPct ?? null,
            publicationDisclosureOverrideReason: req.publicationDisclosureOverrideReason,
          });
          if (!validation.passed) {
            throw new AppError(
              'VALIDATION_FAILED',
              `Draft ${draftNo} failed ${validation.blockingCount} blocking validation check(s).`,
              validation.issues
            );
          }
          const contentHash = await this.computeDraftManifestHash(draft.contentJson, draft.figures);
          await this.repos.iprDrafts.update({
            ...draft,
            contentHash,
            submittedAt: at,
            locked: true,
            lastValidation: validation,
            updatedAt: at,
          });
        }

        if (params.transitionName === 'ACCEPT_DRAFT1') {
          const checklist = payload.checklistJson ?? {};
          const keys = Object.keys(checklist);
          if (keys.length === 0 || !keys.every((k) => checklist[k] === true)) {
            throw new AppError('VALIDATION_FAILED', 'Complete all stage checklist items before accepting Draft 1.');
          }
          const latestDraft = (await this.repos.iprDrafts.listByRequest(req.id)).find((d) => d.draftNo === 1);
          if (latestDraft) {
            await this.repos.iprReviews.insert({
              id: generateUuid(),
              instituteId: req.instituteId,
              createdAt: at,
              updatedAt: at,
              createdBy: params.actor.user.id,
              requestId: req.id,
              draftId: latestDraft.id,
              reviewerId: params.actor.user.id,
              reviewerRole: isCoord ? 'IPR_COORDINATOR' : 'IP_EXPERT',
              checklistJson: checklist,
              decision: 'ACCEPT',
              comment: payload.comment ?? 'Draft 1 accepted.',
            });
          }
        }

        // Dual approval guard: BOTH Expert AND IPR Coordinator must record approval!
        if (params.transitionName === 'APPROVE_DRAFT2') {
          const expertApproved = req.draft2ExpertApproved || (effectiveRoles.has('IP_EXPERT') && req.expertId === params.actor.user.id);
          const coordApproved = req.draft2CoordinatorApproved || effectiveRoles.has('IPR_COORDINATOR');
          patch.draft2ExpertApproved = expertApproved;
          patch.draft2CoordinatorApproved = coordApproved;

          const latestDraft = (await this.repos.iprDrafts.listByRequest(req.id)).find((d) => d.draftNo === 2);
          if (latestDraft) {
            await this.repos.iprReviews.insert({
              id: generateUuid(),
              instituteId: req.instituteId,
              createdAt: at,
              updatedAt: at,
              createdBy: params.actor.user.id,
              requestId: req.id,
              draftId: latestDraft.id,
              reviewerId: params.actor.user.id,
              reviewerRole: isCoord ? 'IPR_COORDINATOR' : 'IP_EXPERT',
              checklistJson: payload.checklistJson ?? { finalCheck: true },
              decision: 'APPROVE',
              comment: payload.comment ?? 'Approved Draft 2.',
            });
          }

          if (!(expertApproved && coordApproved)) {
            // Stay at DRAFT2_SUBMITTED until both approvals are recorded!
            nextStage = 'DRAFT2_SUBMITTED';
          }
        }

        if (params.transitionName === 'MARK_FILING_READY') {
          const inventors = (await this.repos.iprInventors.list()).filter((i) => i.requestId === req.id);
          if (inventors.length === 0 || inventors.some((i) => !i.confirmedAt)) {
            throw new AppError(
              'VALIDATION_FAILED',
              'Every inventor/author must confirm the final draft before marking FILING_READY.'
            );
          }
          const latestDraft = (await this.repos.iprDrafts.listByRequest(req.id)).find((d) => d.draftNo === 2);
          if (!latestDraft) throw new AppError('CONFLICT', 'Final Draft 2 missing.');
          const tpl = await this.repos.templateVersions.getById(latestDraft.templateVersionId);
          if (!tpl) throw new AppError('CONFLICT', 'Template version missing.');
          const feeRules = await this.repos.feeRules.list();
          const dossier = await generateFilingDossier({
            request: req,
            draft: latestDraft,
            template: tpl,
            inventors,
            feeRules,
            generatedAtIso: at,
          });
          patch.dossierHash = dossier.hash;
          patch.dossierGeneratedAt = dossier.generatedAt;
          patch.dossierHtml = dossier.html;
        }

        if (params.transitionName === 'RECORD_FILED') {
          if (!payload.officialNumber?.trim() || !payload.filedOn?.trim()) {
            throw new AppError(
              'VALIDATION_FAILED',
              'Official application/diary number and filing date (YYYY-MM-DD) are required.'
            );
          }
          patch.officialNumber = payload.officialNumber.trim();
          patch.filedOn = payload.filedOn.trim();
          patch.postFilingStatus = 'FILED';
        }

        if (params.transitionName === 'CLOSE_REQUEST') {
          if (!payload.postFilingStatus) {
            throw new AppError('VALIDATION_FAILED', 'Final post-filing status is required to close request.');
          }
          patch.postFilingStatus = payload.postFilingStatus;
          nextStatus = 'CLOSED';
        }

        if (params.transitionName === 'PUT_ON_HOLD') {
          if (!payload.reason?.trim()) {
            throw new AppError('VALIDATION_FAILED', 'A reason is required to place the request ON_HOLD.');
          }
          patch.holdReason = payload.reason.trim();
          nextStatus = 'ON_HOLD';
        }

        if (params.transitionName === 'WITHDRAW') {
          if (!payload.reason?.trim()) {
            throw new AppError('VALIDATION_FAILED', 'A reason is required to withdraw the request.');
          }
          patch.holdReason = payload.reason.trim();
          nextStatus = 'WITHDRAWN';
        }

        const updated = await this.repos.iprRequests.update({
          ...req,
          ...patch,
          stage: nextStage,
          status: nextStatus,
          updatedAt: at,
        });

        return {
          result: updated,
          audit: {
            action: `IPR_${params.transitionName}`,
            recordType: 'IPR_REQUEST',
            recordId: req.id,
            before: { stage: req.stage, status: req.status },
            after: {
              stage: updated.stage,
              status: updated.status,
              projectId: updated.projectId,
              programmeId: updated.programmeId,
              route: updated.route,
              routingOverrideReason: updated.routingOverrideReason,
              expertMatchWarning: updated.expertMatchWarning ?? null,
              comment: payload.comment ?? payload.reason ?? null,
            },
          },
        };
      },
    });

    if (!replayed) {
      await this.events.publish({
        type: 'ipr.stage_changed',
        at: nowUtcIso(this.clock),
        instituteId: initialReq.instituteId,
        actorId: params.actor.user.id,
        payload: {
          requestId: result.id,
          code: result.code,
          from: initialReq.stage,
          to: result.stage,
        },
      });

      // Mandatory notification to project owner (no draft content in email).
      const owners = (await this.repos.projectMembers.list()).filter(
        (m) => m.projectId === result.projectId && m.projectRole === 'OWNER' && m.active
      );
      for (const o of owners) {
        await this.notifications.notify({
          instituteId: result.instituteId,
          userId: o.userId,
          type: 'IPR_STAGE_CHANGED',
          title: `${result.code} moved to ${result.stage}`,
          body: `IPR request ${result.code} transitioned via ${params.transitionName}.`,
          refType: 'IPR_REQUEST',
          refId: result.id,
        });
      }
      if (this.activityService) {
        await this.activityService.record({
          instituteId: result.instituteId,
          projectId: result.projectId,
          source: 'PORTAL',
          type: 'IPR_STAGE_PROGRESS',
          actorUserId: params.actor.user.id,
          occurredAt: result.updatedAt,
          meta: { requestId: result.id, stage: result.stage, type: result.type },
          externalEventId: `portal:ipr:${result.id}:${result.stage}:${result.updatedAt}`,
        });
      }
    }

    return { request: result, replayed };
  }

  // A6 & §5: Release IP Hold ONLY with official application/diary number by IPR Coordinator.
  // Multi-IPR rule: project.ipHold clears ONLY when ALL open IPR requests on the project
  // are either CLOSED/WITHDRAWN OR individually released with their own official number.
  async releaseIpHold(params: {
    actor: SessionActor;
    projectId: string;
    requestId?: string;
    officialNumber: string;
    approvedByBoard?: boolean;
    idempotencyKey?: string;
  }): Promise<{
    released: boolean;
    projectHoldStillActive: boolean;
    openUnreleasedRequestIds: string[];
    officialNumber: string;
  }> {
    const isCoord = params.actor.roleAssignments.some((a) => a.role === 'IPR_COORDINATOR');
    if (!isCoord && !params.approvedByBoard) {
      throw new AppError('FORBIDDEN', 'Only the IPR Coordinator can release a project from IP Hold.');
    }
    if (!params.officialNumber.trim()) {
      throw new AppError(
        'VALIDATION_FAILED',
        'Official application or diary number is required to release IP Hold.'
      );
    }
    const project = await this.repos.projects.getById(params.projectId);
    if (!project) throw new AppError('NOT_FOUND', 'Project not found.');

    const { result } = await this.uow.run({
      actor: params.actor,
      actionName: 'ipr.release_ip_hold',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const at = nowUtcIso(this.clock);
        const officialNo = params.officialNumber.trim();
        const projectRequests = await this.repos.iprRequests.listByProject(project.id);

        if (params.requestId) {
          const target = projectRequests.find((r) => r.id === params.requestId);
          if (!target) throw new AppError('NOT_FOUND', 'IPR request not found on this project.');
          await this.repos.iprRequests.update({
            ...target,
            ipHoldReleasedIndividually: true,
            ipHoldReleaseNumber: officialNo,
            officialNumber: target.officialNumber ?? officialNo,
            updatedAt: at,
          });
        } else if (projectRequests.length <= 1 && projectRequests[0]) {
          // Single-request convenience: mark the lone request released as well.
          await this.repos.iprRequests.update({
            ...projectRequests[0],
            ipHoldReleasedIndividually: true,
            ipHoldReleaseNumber: officialNo,
            officialNumber: projectRequests[0].officialNumber ?? officialNo,
            updatedAt: at,
          });
        }

        // Re-check all IPR requests on the project.
        const refreshed = await this.repos.iprRequests.listByProject(project.id);
        const openUnreleased = refreshed.filter(
          (r) =>
            r.status !== 'CLOSED' &&
            r.status !== 'WITHDRAWN' &&
            !r.ipHoldReleasedIndividually
        );

        const canReleaseProject = openUnreleased.length === 0;
        if (canReleaseProject) {
          await this.repos.projects.update({
            ...project,
            ipHold: false,
            ipHoldReleasedAt: at,
            ipHoldReleaseNumber: officialNo,
            updatedAt: at,
          });
        }

        return {
          result: {
            released: canReleaseProject,
            projectHoldStillActive: !canReleaseProject,
            openUnreleasedRequestIds: openUnreleased.map((r) => r.id),
            officialNumber: officialNo,
          },
          audit: {
            action: canReleaseProject ? 'RELEASED_IP_HOLD' : 'RELEASED_SINGLE_IPR_HOLD_ENTRY',
            recordType: 'PROJECT',
            recordId: project.id,
            before: { ipHold: project.ipHold },
            after: {
              ipHold: !canReleaseProject,
              requestId: params.requestId ?? null,
              officialNumber: officialNo,
              openUnreleasedCount: openUnreleased.length,
              programmeId: project.programmeId,
            },
          },
        };
      },
    });
    return result;
  }

  async getReviewerLoadByCategory(actor: SessionActor): Promise<
    Array<{
      userId: string;
      name: string;
      domains: string[];
      categories: ProjectCategory[];
      activeByCategory: Record<ProjectCategory, number>;
      totalActive: number;
      maxActiveReviews: number;
    }>
  > {
    const canView =
      actor.roleAssignments.some(
        (a) =>
          a.role === 'IPR_COORDINATOR' ||
          a.role === 'CONVENER' ||
          a.role === 'VICE_PRESIDENT' ||
          a.role === 'PRESIDENT' ||
          a.role === 'SUPER_ADMIN'
      );
    if (!canView) {
      throw new AppError('FORBIDDEN', 'Only IPR Coordinator or office bearers can view reviewer load.');
    }

    const profiles = (await this.repos.expertProfiles.list()).filter(
      (p) => p.instituteId === actor.user.instituteId
    );
    const users = await this.repos.users.list();
    const userMap = new Map(users.map((u) => [u.id, u]));
    const openReqs = (await this.repos.iprRequests.list()).filter(
      (r) => r.instituteId === actor.user.instituteId && r.status === 'OPEN'
    );

    return profiles.map((p) => {
      const assigned = openReqs.filter((r) => r.expertId === p.userId);
      const activeByCategory: Record<ProjectCategory, number> = {
        SOFTWARE: assigned.filter((r) => r.category === 'SOFTWARE').length,
        HARDWARE: assigned.filter((r) => r.category === 'HARDWARE').length,
        THESIS_WHITE_PAPER: assigned.filter((r) => r.category === 'THESIS_WHITE_PAPER').length,
      };
      return {
        userId: p.userId,
        name: userMap.get(p.userId)?.name ?? p.userId,
        domains: p.domains,
        categories: p.categories,
        activeByCategory,
        totalActive: assigned.length,
        maxActiveReviews: p.maxActiveReviews,
      };
    });
  }

  async evaluateRouting(params: {
    actor: SessionActor;
    category: ProjectCategory;
    ideaForm?: Partial<IdeaFormData>;
    categoryMetadata?: Record<string, unknown>;
  }) {
    return this.routing.evaluateIdeaRouting({
      instituteId: params.actor.user.instituteId,
      category: params.category,
      ideaForm: params.ideaForm,
      categoryMetadata: params.categoryMetadata,
    });
  }

  async getDeadlinesAndFees(actor: SessionActor, requestId: string) {
    const req = await this.getRequestById(actor, requestId);
    const deadlineRules = await this.repos.deadlineRules.list();
    const feeRules = await this.repos.feeRules.list();
    const todayIst = toIstCalendarDate(nowUtcIso(this.clock));
    const triggerDate = req.filedOn ?? toIstCalendarDate(req.createdAt);
    const triggerEvent =
      req.type === 'COPYRIGHT'
        ? 'DIARY_NUMBER_ISSUED'
        : req.filedOn
        ? 'PROVISIONAL_FILED'
        : 'APPLICATION_FILED';

    return {
      deadlines: computeDeadlinesForTrigger({
        rules: deadlineRules,
        filingType: req.type,
        triggerEvent,
        triggerDateIst: triggerDate,
        todayIst,
      }),
      fees: suggestFeeSchedule({
        feeRules,
        filingType: req.type,
        applicantType: req.applicantType,
        todayIst,
      }),
    };
  }
}
