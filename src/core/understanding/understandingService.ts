// Core Project Understanding Service (SOFTWARE projects only).
// Enforces AnalysisPolicy, owner consent (UNDERSTANDING_ANALYSIS), IP Hold LLM blocking
// with expiring reasoned IPR coordinator override, monthly budget per project, queue concurrency,
// caching, incremental runs, cancellation, SSE progress events, secret redaction logging,
// ActivityEvent emission, audit trail, break-glass grants, dashboard aggregates, and check-in diffs.

import { projectToPolicyResource } from '../activity/activityService';
import { ActivityService } from '../activity/activityService';
import { generateUuid, sha256Hex } from '../crypto';
import { AppError } from '../errors';
import { DomainEventBus } from '../events';
import { NotificationService } from '../foundation/notificationService';
import { allow, resolveActiveAssignments, resolveActiveGrants } from '../policy/policy';
import { RepositoryBundle } from '../repositories/interfaces';
import { nowUtcIso } from '../time';
import { UnitOfWork } from '../tx/unitOfWork';
import {
  AnalysisPolicy,
  DomainGraph,
  GraphAggregationLevel,
  GraphArtifact,
  GraphDiff,
  GraphEdgeKind,
  GraphNode,
  GraphNodeKind,
  GraphViewResponse,
  Grant,
  SessionActor,
  SummaryProviderMode,
  TourStep,
  UnderstandingCheckInDiffSummary,
  UnderstandingDashboardResponse,
  UnderstandingMode,
  UnderstandingOverviewResponse,
  UnderstandingProgressEvent,
  UnderstandingRun,
  UnderstandingTrendPoint,
} from '../types';
import {
  ADVISORY_DISCLAIMER,
  buildAggregatedGraphView,
  computeGraphDiff,
  computeImpactAnalysis,
  computeUnderstandingTrend,
  exportGraphArtifact,
  findShortestDependencyPath,
  GraphExportFormat,
  searchGraphNodes,
} from './analytics';
import { SourceFileInput } from './nativeAnalyser';
import {
  SandboxLifecycleHook,
  UnderstandingProvider,
} from './providers';

type ProgressListener = (event: UnderstandingProgressEvent) => void;

export function createDefaultAnalysisPolicy(instituteId: string, now: string): AnalysisPolicy {
  return {
    id: `ua-policy-${instituteId}`,
    instituteId,
    createdAt: now,
    updatedAt: now,
    createdBy: 'system',
    enabledModes: ['IMPORT', 'NATIVE'],
    defaultMode: 'IMPORT',
    toolRunnerFeatureFlag: false, // Spike only, OFF by default
    allowedSummaryProviders: ['NONE', 'LOCAL', 'COLLEGE_APPROVED_CLOUD'],
    monthlyBudgetPerProject: {
      maxTokensIn: 500_000,
      maxTokensOut: 100_000,
      maxEstimatedCostInr: 500,
    },
    maxRepoSizeMb: 25,
    maxArtifactSizeBytes: 25 * 1024 * 1024,
    maxFiles: 5000,
    maxNodes: 100_000,
    concurrencyLimit: 2,
    allowedLanguages: [
      'TypeScript',
      'JavaScript',
      'Python',
      'Java',
      'C',
      'C++',
      'C#',
      'PHP',
      'SQL',
      'HTML',
      'CSS',
    ],
    allowCloudOnIpHoldWithOverrideOnly: true,
    materialChangeNodeDeltaPct: 5,
  };
}

export class UnderstandingService {
  private readonly providers = new Map<UnderstandingMode, UnderstandingProvider>();
  private readonly progressListeners = new Map<string, Set<ProgressListener>>();
  private readonly abortControllers = new Map<string, AbortController>();
  private activeCount = 0;

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
    private readonly events: DomainEventBus,
    providers: UnderstandingProvider[],
    private readonly clock: () => Date = () => new Date()
  ) {
    for (const p of providers) {
      this.providers.set(p.mode, p);
    }
  }

  registerProvider(provider: UnderstandingProvider): void {
    this.providers.set(provider.mode, provider);
  }

  subscribeProgress(runId: string, listener: ProgressListener): () => void {
    if (!this.progressListeners.has(runId)) {
      this.progressListeners.set(runId, new Set());
    }
    this.progressListeners.get(runId)!.add(listener);
    return () => {
      this.progressListeners.get(runId)?.delete(listener);
    };
  }

  private emitProgress(event: UnderstandingProgressEvent, instituteId: string, actorId: string): void {
    this.progressListeners.get(event.runId)?.forEach((fn) => fn(event));
    void this.events.publish({
      type: 'understanding.progress',
      at: event.at,
      instituteId,
      actorId,
      payload: { runId: event.runId, stage: event.stage, progressPct: event.progressPct },
    });
  }

  async getOrDefaultPolicy(instituteId: string): Promise<AnalysisPolicy> {
    const existing = (await this.repos.understandingPolicies.list()).find(
      (p) => p.instituteId === instituteId
    );
    if (existing) return existing;
    return createDefaultAnalysisPolicy(instituteId, nowUtcIso(this.clock));
  }

  async savePolicy(
    actor: SessionActor,
    patch: Partial<AnalysisPolicy>,
    idempotencyKey?: string
  ): Promise<AnalysisPolicy> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'understanding.policy.save',
      idempotencyKey,
      execute: async () => {
        const decision = allow(
          actor,
          'understanding.config.manage',
          { instituteId: actor.user.instituteId, resourceType: 'CONFIG' },
          { asOf: this.clock() }
        );
        if (!decision.allowed || decision.level === 'REQUEST') {
          throw new AppError('FORBIDDEN', 'Only SUPER_ADMIN may update understanding analysis policy.');
        }
        const current = await this.getOrDefaultPolicy(actor.user.instituteId);
        const now = nowUtcIso(this.clock);
        const next: AnalysisPolicy = {
          ...current,
          ...patch,
          id: current.id,
          instituteId: actor.user.instituteId,
          updatedAt: now,
        };
        const exists = await this.repos.understandingPolicies.getById(current.id);
        const saved = exists
          ? await this.repos.understandingPolicies.update(next)
          : await this.repos.understandingPolicies.insert(next);
        return {
          result: saved,
          audit: {
            action: 'UNDERSTANDING_POLICY_UPDATED',
            recordType: 'ANALYSIS_POLICY',
            recordId: saved.id,
            before: { defaultMode: current.defaultMode, toolRunnerFeatureFlag: current.toolRunnerFeatureFlag },
            after: { defaultMode: saved.defaultMode, toolRunnerFeatureFlag: saved.toolRunnerFeatureFlag },
          },
        };
      },
    });
    return result;
  }

  async hasOwnerConsent(projectId: string): Promise<boolean> {
    const owners = (await this.repos.projectMembers.list()).filter(
      (m) => m.projectId === projectId && m.projectRole === 'OWNER' && m.active
    );
    if (owners.length === 0) return false;
    const ownerIds = new Set(owners.map((o) => o.userId));
    const consents = await this.repos.consents.list();
    return consents.some(
      (c) =>
        ownerIds.has(c.userId) &&
        c.purpose === 'UNDERSTANDING_ANALYSIS' &&
        !c.withdrawnAt
    );
  }

  private async getMonthlyBudgetUsed(projectId: string): Promise<{
    tokensIn: number;
    tokensOut: number;
    estimatedCostInr: number;
  }> {
    const monthPrefix = nowUtcIso(this.clock).slice(0, 7); // YYYY-MM
    const runs = await this.repos.understandingRuns.listByProject(projectId);
    let tokensIn = 0;
    let tokensOut = 0;
    let estimatedCostInr = 0;
    for (const r of runs) {
      if (r.startedAt.slice(0, 7) === monthPrefix) {
        tokensIn += r.tokenUsage.tokensIn;
        tokensOut += r.tokenUsage.tokensOut;
        estimatedCostInr += r.tokenUsage.estimatedCostInr;
      }
    }
    return { tokensIn, tokensOut, estimatedCostInr: Number(estimatedCostInr.toFixed(4)) };
  }

  private async findActivePolicyOverrideGrant(projectId: string, instituteId: string): Promise<Grant | null> {
    const grants = resolveActiveGrants(await this.repos.grants.list(), nowUtcIso(this.clock));
    return (
      grants.find(
        (g) =>
          g.instituteId === instituteId &&
          g.resourceType === 'PROJECT' &&
          g.resourceId === projectId &&
          g.permission === 'understanding.policy.override'
      ) ?? null
    );
  }

  // IPR Coordinator grants a reasoned, time-bounded override allowing cloud LLM on an IP-held project.
  async grantIpHoldCloudOverride(
    actor: SessionActor,
    params: { projectId: string; reason: string; expiresInHours?: number; idempotencyKey?: string }
  ): Promise<Grant> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'understanding.override.grant',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const project = await this.repos.projects.getById(params.projectId);
        if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
        const decision = allow(
          actor,
          'understanding.policy.override',
          projectToPolicyResource(project),
          { asOf: this.clock() }
        );
        if (!decision.allowed) {
          throw new AppError('FORBIDDEN', 'Only IPR Coordinator may grant a cloud analysis override on IP-held projects.');
        }
        if (!params.reason || params.reason.trim().length < 8) {
          throw new AppError('VALIDATION_FAILED', 'A clear written reason (min 8 chars) is required for an override.');
        }
        const hours = Math.max(1, Math.min(params.expiresInHours ?? 24, 168));
        const now = nowUtcIso(this.clock);
        const expiresAt = new Date(this.clock().getTime() + hours * 3600 * 1000).toISOString();
        const grant: Grant = {
          id: generateUuid(),
          instituteId: project.instituteId,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.user.id,
          granteeId: actor.user.id,
          resourceType: 'PROJECT',
          resourceId: project.id,
          permission: 'understanding.policy.override',
          expiresAt,
          grantedBy: actor.user.id,
          reason: params.reason.trim(),
          isBreakGlass: false,
        };
        await this.repos.grants.insert(grant);
        return {
          result: grant,
          audit: {
            action: 'UNDERSTANDING_POLICY_OVERRIDE_GRANTED',
            recordType: 'GRANT',
            recordId: grant.id,
            before: null,
            after: { projectId: project.id, expiresAt, reason: grant.reason },
          },
        };
      },
    });
    return result;
  }

  // Trigger an understanding run (IMPORT, NATIVE, or gated TOOL_RUNNER).
  async startRun(
    actor: SessionActor,
    params: {
      projectId: string;
      mode?: UnderstandingMode;
      summaryProvider?: SummaryProviderMode;
      rawGraphJson?: string | Record<string, unknown>;
      sourceFiles?: SourceFileInput[];
      sourcePath?: string | null;
      commitSha?: string | null;
      branch?: string | null;
      forceRerun?: boolean;
      idempotencyKey?: string;
      sandboxHook?: SandboxLifecycleHook;
    }
  ): Promise<UnderstandingRun> {
    const project = await this.repos.projects.getById(params.projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');

    // Hard rule: SOFTWARE category only!
    if (project.category !== 'SOFTWARE') {
      throw new AppError(
        'VALIDATION_FAILED',
        `Project Understanding is available only for SOFTWARE projects (this project is ${project.category}).`
      );
    }

    const decision = allow(
      actor,
      'understanding.run.manage',
      projectToPolicyResource(project),
      { asOf: this.clock() }
    );
    if (!decision.allowed) {
      throw new AppError('NOT_FOUND', 'Project not found.');
    }

    const policy = await this.getOrDefaultPolicy(project.instituteId);
    const mode: UnderstandingMode = params.mode ?? policy.defaultMode;
    const summaryProvider: SummaryProviderMode = params.summaryProvider ?? 'NONE';

    if (mode === 'TOOL_RUNNER' && !policy.toolRunnerFeatureFlag) {
      throw new AppError(
        'FORBIDDEN',
        'TOOL_RUNNER mode is disabled by policy feature flag (spike only, OFF by default).'
      );
    }
    if (!policy.enabledModes.includes(mode) && mode !== 'TOOL_RUNNER') {
      throw new AppError('FORBIDDEN', `Understanding mode ${mode} is disabled by institute policy.`);
    }
    if (!policy.allowedSummaryProviders.includes(summaryProvider)) {
      throw new AppError('FORBIDDEN', `Summary provider ${summaryProvider} is disallowed by policy.`);
    }

    // Explicit owner opt-in consent required for analysis
    const consented = await this.hasOwnerConsent(project.id);
    if (!consented) {
      throw new AppError(
        'FORBIDDEN',
        'Explicit project owner consent (UNDERSTANDING_ANALYSIS) is required before running analysis.'
      );
    }

    // IP Hold rule: block cloud LLM on ipHold=true or open IPR request unless LOCAL/NONE or override grant.
    const openIprs = (await this.repos.iprRequests.listByProject(project.id)).filter(
      (r) => r.status === 'OPEN' || r.status === 'ON_HOLD'
    );
    const isIpProtected = project.ipHold || openIprs.length > 0;
    let overrideGrantId: string | null = null;
    if (isIpProtected && summaryProvider === 'COLLEGE_APPROVED_CLOUD') {
      const override = await this.findActivePolicyOverrideGrant(project.id, project.instituteId);
      if (!override) {
        throw new AppError(
          'IP_HOLD_ACTIVE',
          'Cloud LLM summarisation is blocked while the project is on IP Hold or has an open IPR request. Use LOCAL or NONE, or request an expiring reasoned override from the IPR Coordinator.'
        );
      }
      overrideGrantId = override.id;
    }

    // Monthly budget enforcement (for cloud summariser)
    const budgetUsed = await this.getMonthlyBudgetUsed(project.id);
    if (
      summaryProvider === 'COLLEGE_APPROVED_CLOUD' &&
      (budgetUsed.tokensIn >= policy.monthlyBudgetPerProject.maxTokensIn ||
        budgetUsed.tokensOut >= policy.monthlyBudgetPerProject.maxTokensOut ||
        budgetUsed.estimatedCostInr >= policy.monthlyBudgetPerProject.maxEstimatedCostInr)
    ) {
      const owners = (await this.repos.projectMembers.list()).filter(
        (m) => m.projectId === project.id && m.projectRole === 'OWNER' && m.active
      );
      for (const o of owners) {
        await this.notifications.notify({
          instituteId: project.instituteId,
          userId: o.userId,
          type: 'UNDERSTANDING_BUDGET_REACHED',
          title: `Understanding budget reached: ${project.code}`,
          body: 'Monthly token/cost budget reached. Use IMPORT or NONE summarisation mode until next month.',
          refType: 'PROJECT',
          refId: project.id,
        });
      }
      throw new AppError(
        'RATE_LIMITED',
        'Monthly understanding budget reached for this project. Switch to IMPORT or NONE mode.'
      );
    }

    // Concurrency queue check (default 2)
    if (this.activeCount >= policy.concurrencyLimit) {
      throw new AppError(
        'RATE_LIMITED',
        `Analysis queue is at concurrency limit (${policy.concurrencyLimit}). Please retry shortly.`
      );
    }

    const provider = this.providers.get(mode);
    if (!provider) {
      throw new AppError('NOT_FOUND', `Understanding provider for mode ${mode} is not registered.`);
    }

    // Compute deterministic cache key by (repo/project, commitSha, toolVersion, fileHash)
    const rawPayloadStr =
      params.rawGraphJson !== undefined
        ? typeof params.rawGraphJson === 'string'
          ? params.rawGraphJson
          : JSON.stringify(params.rawGraphJson)
        : params.sourceFiles
          ? JSON.stringify(params.sourceFiles.map((f) => [f.path, f.content.length]))
          : '';
    const fileHash = rawPayloadStr ? await sha256Hex(rawPayloadStr) : null;
    const cacheKey = `${project.id}|${params.commitSha ?? 'head'}|${mode}|${summaryProvider}|${fileHash ?? 'none'}`;

    const cached = !params.forceRerun ? await this.repos.understandingCache.get(cacheKey) : null;
    if (cached) {
      const cachedRun = await this.repos.understandingRuns.getById(cached.runId);
      if (cachedRun && cachedRun.status === 'COMPLETED') {
        const now = nowUtcIso(this.clock);
        const hitRun: UnderstandingRun = {
          ...cachedRun,
          id: generateUuid(),
          createdAt: now,
          updatedAt: now,
          createdBy: actor.user.id,
          triggeredBy: actor.user.id,
          cacheHit: true,
          startedAt: now,
          finishedAt: now,
          durationMs: 0,
        };
        await this.repos.understandingRuns.insert(hitRun);
        const cachedArtifact = await this.repos.graphArtifacts.getByRunId(cachedRun.id);
        if (cachedArtifact) {
          await this.repos.graphArtifacts.put({ ...cachedArtifact, runId: hitRun.id, createdAt: now });
        }
        return hitRun;
      }
    }

    const prevRuns = (await this.repos.understandingRuns.listByProject(project.id)).filter(
      (r) => r.status === 'COMPLETED'
    );
    const prevRun = prevRuns[0] ?? null;

    const runId = generateUuid();
    const startedAt = nowUtcIso(this.clock);
    const startMs = Date.now();
    let run: UnderstandingRun = {
      id: runId,
      instituteId: project.instituteId,
      createdAt: startedAt,
      updatedAt: startedAt,
      createdBy: actor.user.id,
      projectId: project.id,
      programmeId: project.programmeId,
      category: project.category,
      verticals: [project.primaryVertical, ...project.secondaryVerticals],
      mode,
      summaryProvider,
      status: 'QUEUED',
      triggeredBy: actor.user.id,
      commitSha: params.commitSha ?? null,
      branch: params.branch ?? null,
      sourcePath: params.sourcePath ?? null,
      toolName: mode === 'IMPORT' ? 'understand-anything-import' : mode === 'NATIVE' ? 'native-tree-sitter' : 'tool-runner-stub',
      toolVersion: 'pending',
      schemaVariant: 'pending',
      synthetic: false,
      fileHash,
      cacheKey,
      cacheHit: false,
      incrementalFromRunId: prevRun?.id ?? null,
      ipHoldAtRunTime: isIpProtected,
      overrideGrantId,
      nodeCount: 0,
      edgeCount: 0,
      layerCount: 0,
      clusterCount: 0,
      redactedSecretCount: 0,
      advisoryFindingCount: 0,
      tokenUsage: { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0, provider: summaryProvider, model: null },
      errorReason: null,
      startedAt,
      finishedAt: null,
      durationMs: null,
      rawSha256: null,
      rawStorageKey: null,
      cancelledBy: null,
      cancelledAt: null,
      progressLog: [],
    };
    await this.repos.understandingRuns.insert(run);

    const ac = new AbortController();
    this.abortControllers.set(runId, ac);
    this.activeCount += 1;

    try {
      let finalResult: import('./providers').UnderstandingResult | null = null;

      for await (const item of provider.analyze({
        runId,
        projectId: project.id,
        instituteId: project.instituteId,
        mode,
        summaryProviderMode: summaryProvider,
        rawGraphJson: params.rawGraphJson,
        sourcePath: params.sourcePath,
        sourceFiles: params.sourceFiles,
        allowedLanguages: policy.allowedLanguages,
        maxArtifactSizeBytes: policy.maxArtifactSizeBytes,
        maxNodes: policy.maxNodes,
        maxFiles: policy.maxFiles,
        toolRunnerEnabled: policy.toolRunnerFeatureFlag,
        signal: ac.signal,
        sandboxHook: params.sandboxHook,
      })) {
        if (ac.signal.aborted) {
          throw new AppError('CONFLICT', 'Run cancelled by owner.');
        }
        if (item.kind === 'progress') {
          run = {
            ...run,
            status: item.event.stage,
            progressLog: [...run.progressLog, item.event],
            updatedAt: nowUtcIso(this.clock),
          };
          if (item.event.stage !== 'COMPLETED' && item.event.stage !== 'FAILED' && item.event.stage !== 'CANCELLED') {
            await this.repos.understandingRuns.update(run);
          }
          this.emitProgress(item.event, project.instituteId, actor.user.id);
        } else {
          finalResult = item.result;
        }
      }

      if (!finalResult) {
        throw new AppError('INTERNAL_ERROR', 'Provider ended without producing a graph artifact.');
      }

      const finishedAt = nowUtcIso(this.clock);
      const artifact: GraphArtifact = {
        runId,
        projectId: project.id,
        instituteId: project.instituteId,
        createdAt: finishedAt,
        toolName: finalResult.toolName,
        toolVersion: finalResult.toolVersion,
        schemaVariant: finalResult.schemaVariant,
        synthetic: finalResult.synthetic,
        rawSha256: finalResult.rawSha256,
        rawStorageKey: null,
        redactedSecretCount: finalResult.redactedSecretCount,
        nodes: finalResult.analysed.nodes,
        edges: finalResult.analysed.edges,
        layers: finalResult.analysed.layers,
        clusters: finalResult.analysed.clusters,
        tour: finalResult.analysed.tour,
        domain: finalResult.analysed.domain,
        metrics: finalResult.analysed.metrics,
        layouts: finalResult.analysed.layouts,
      };
      await this.repos.graphArtifacts.put(artifact);

      // Compute diff vs previous completed run if present
      let materialChange = true;
      if (prevRun) {
        const prevArt = await this.repos.graphArtifacts.getByRunId(prevRun.id);
        if (prevArt) {
          const diff = computeGraphDiff(prevArt, artifact, policy.materialChangeNodeDeltaPct);
          await this.repos.graphDiffs.put(diff);
          materialChange = diff.materialChange;
        }
      }

      const completedRun: UnderstandingRun = {
        ...run,
        status: 'COMPLETED',
        toolName: finalResult.toolName,
        toolVersion: finalResult.toolVersion,
        schemaVariant: finalResult.schemaVariant,
        synthetic: finalResult.synthetic,
        nodeCount: artifact.metrics.nodeCount,
        edgeCount: artifact.metrics.edgeCount,
        layerCount: artifact.metrics.layerCount,
        clusterCount: artifact.metrics.clusterCount,
        redactedSecretCount: finalResult.redactedSecretCount,
        advisoryFindingCount: artifact.metrics.cycleCount + artifact.metrics.layerViolationCount,
        tokenUsage: {
          tokensIn: finalResult.tokensIn,
          tokensOut: finalResult.tokensOut,
          estimatedCostInr: finalResult.estimatedCostInr,
          provider: summaryProvider,
          model: finalResult.model,
        },
        rawSha256: finalResult.rawSha256,
        finishedAt,
        durationMs: Math.max(0, Date.now() - startMs),
        updatedAt: finishedAt,
      };
      await this.repos.understandingRuns.update(completedRun);
      await this.repos.understandingCache.set(cacheKey, completedRun.id, finishedAt);

      // Emit SECRET_REDACTED event & notify owner (NO secret values!)
      if (finalResult.redactedSecretCount > 0) {
        await this.activity.record({
          instituteId: project.instituteId,
          projectId: project.id,
          source: 'PORTAL',
          type: 'SECRET_REDACTED',
          actorUserId: actor.user.id,
          meta: {
            runId,
            redactedCount: finalResult.redactedSecretCount,
            categoriesCount: finalResult.redactedCategories.length,
          },
        });
        const owners = (await this.repos.projectMembers.list()).filter(
          (m) => m.projectId === project.id && m.projectRole === 'OWNER' && m.active
        );
        for (const o of owners) {
          await this.notifications.notify({
            instituteId: project.instituteId,
            userId: o.userId,
            type: 'UNDERSTANDING_SECRET_REDACTED',
            title: `Secret(s) redacted in ${project.code} graph`,
            body: `Redacted ${finalResult.redactedSecretCount} key-like string(s). Please rotate any leaked credentials immediately.`,
            refType: 'PROJECT',
            refId: project.id,
          });
        }
      }

      // Emit UNDERSTANDING_RUN_COMPLETED (counts only; flag materialChange in meta)
      await this.activity.record({
        instituteId: project.instituteId,
        projectId: project.id,
        source: 'PORTAL',
        type: 'UNDERSTANDING_RUN_COMPLETED',
        actorUserId: actor.user.id,
        meta: {
          runId,
          mode,
          nodeCount: completedRun.nodeCount,
          edgeCount: completedRun.edgeCount,
          cycleCount: artifact.metrics.cycleCount,
          materialChange,
        },
      });

      await this.uow.run({
        actor,
        actionName: 'understanding.run.audit',
        idempotencyKey: params.idempotencyKey ? `${params.idempotencyKey}-audit` : undefined,
        execute: async () => ({
          result: true,
          audit: {
            action: mode === 'IMPORT' ? 'UNDERSTANDING_GRAPH_IMPORTED' : 'UNDERSTANDING_RUN_CREATED',
            recordType: 'UNDERSTANDING_RUN',
            recordId: completedRun.id,
            before: null,
            after: {
              projectId: project.id,
              mode,
              summaryProvider,
              nodeCount: completedRun.nodeCount,
              edgeCount: completedRun.edgeCount,
              redactedSecretCount: completedRun.redactedSecretCount,
              overrideGrantId,
            },
          },
        }),
      });

      await this.events.publish({
        type: 'understanding.completed',
        at: finishedAt,
        instituteId: project.instituteId,
        actorId: actor.user.id,
        payload: { runId: completedRun.id, projectId: project.id, nodeCount: completedRun.nodeCount },
      });

      return completedRun;
    } catch (err) {
      const finishedAt = nowUtcIso(this.clock);
      const isCancelled = ac.signal.aborted;
      const errMsg = err instanceof Error ? err.message : 'Understanding run failed.';
      const terminal: UnderstandingRun = {
        ...run,
        status: isCancelled ? 'CANCELLED' : 'FAILED',
        errorReason: errMsg.slice(0, 300),
        finishedAt,
        durationMs: Math.max(0, Date.now() - startMs),
        cancelledBy: isCancelled ? actor.user.id : null,
        cancelledAt: isCancelled ? finishedAt : null,
        updatedAt: finishedAt,
      };
      await this.repos.understandingRuns.update(terminal);
      await this.activity.record({
        instituteId: project.instituteId,
        projectId: project.id,
        source: 'PORTAL',
        type: 'UNDERSTANDING_RUN_FAILED',
        actorUserId: actor.user.id,
        meta: { runId, mode, cancelled: isCancelled },
      });
      throw err;
    } finally {
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.abortControllers.delete(runId);
    }
  }

  async cancelRun(actor: SessionActor, runId: string): Promise<UnderstandingRun> {
    const run = await this.repos.understandingRuns.getById(runId);
    if (!run) throw new AppError('NOT_FOUND', 'Understanding run not found.');
    const project = await this.repos.projects.getById(run.projectId);
    if (!project) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(
      actor,
      'understanding.run.manage',
      projectToPolicyResource(project),
      { asOf: this.clock() }
    );
    // Only project OWNER may cancel (§9: team member triggers/imports only)
    if (!decision.allowed || decision.level === 'OWN_LINK_ONLY') {
      throw new AppError('FORBIDDEN', 'Only the project owner may cancel an analysis run.');
    }
    if (run.status === 'COMPLETED' || run.status === 'FAILED' || run.status === 'CANCELLED') {
      return run;
    }
    const ac = this.abortControllers.get(runId);
    if (ac) ac.abort();
    const now = nowUtcIso(this.clock);
    const cancelled: UnderstandingRun = {
      ...run,
      status: 'CANCELLED',
      cancelledBy: actor.user.id,
      cancelledAt: now,
      finishedAt: now,
      errorReason: 'Cancelled by project owner.',
      updatedAt: now,
    };
    await this.repos.understandingRuns.update(cancelled);
    return cancelled;
  }

  async listProjectRuns(actor: SessionActor, projectId: string): Promise<UnderstandingRun[]> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(actor, 'understanding.overview.view', projectToPolicyResource(project), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');
    return this.repos.understandingRuns.listByProject(projectId);
  }

  async getRun(actor: SessionActor, runId: string): Promise<UnderstandingRun> {
    const run = await this.repos.understandingRuns.getById(runId);
    if (!run) throw new AppError('NOT_FOUND', 'Understanding run not found.');
    const project = await this.repos.projects.getById(run.projectId);
    if (!project) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(actor, 'understanding.overview.view', projectToPolicyResource(project), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Understanding run not found.');
    return run;
  }

  // Overview aggregates (no node names or summaries — safe for scoped monitors).
  async getProjectOverview(actor: SessionActor, projectId: string): Promise<UnderstandingOverviewResponse> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(actor, 'understanding.overview.view', projectToPolicyResource(project), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

    const policy = await this.getOrDefaultPolicy(project.instituteId);
    const runs = await this.repos.understandingRuns.listByProject(projectId);
    const latestCompleted = runs.find((r) => r.status === 'COMPLETED') ?? null;
    const artifact = latestCompleted
      ? await this.repos.graphArtifacts.getByRunId(latestCompleted.id)
      : null;
    const used = await this.getMonthlyBudgetUsed(projectId);

    // Strip node names from metrics when viewer is aggregate-only monitor
    const isAggregateOnly =
      decision.level === 'SCOPED_AGGREGATES' || decision.level === 'ALL_AGGREGATES';
    const metrics = artifact
      ? {
          ...artifact.metrics,
          cyclesSample: isAggregateOnly ? [] : artifact.metrics.cyclesSample,
          orphanSample: isAggregateOnly ? [] : artifact.metrics.orphanSample,
          layerViolations: isAggregateOnly ? [] : artifact.metrics.layerViolations,
          topCentralNodes: isAggregateOnly ? [] : artifact.metrics.topCentralNodes,
        }
      : null;

    const detailDecision = allow(
      actor,
      'understanding.detail.view',
      {
        ...projectToPolicyResource(project),
        resourceType: 'UNDERSTANDING_RUN',
        resourceId: latestCompleted?.id,
      },
      { asOf: this.clock() }
    );

    return {
      projectId: project.id,
      category: project.category,
      eligible: project.category === 'SOFTWARE',
      detailAllowed: detailDecision.allowed,
      latestRun: latestCompleted,
      runCount: runs.length,
      metrics,
      layers: artifact?.layers ?? [],
      clusters: artifact?.clusters.map((c) => (isAggregateOnly ? { ...c, topIdentifiers: [] } : c)) ?? [],
      tourCount: artifact?.tour.length ?? 0,
      ipHold: project.ipHold,
      hasOwnerConsent: await this.hasOwnerConsent(project.id),
      monthlyBudgetUsed: {
        ...used,
        maxEstimatedCostInr: policy.monthlyBudgetPerProject.maxEstimatedCostInr,
      },
      disclaimer: ADVISORY_DISCLAIMER,
    };
  }

  private async requireDetailArtifact(
    actor: SessionActor,
    projectId: string,
    runId?: string,
    capability: 'understanding.detail.view' | 'understanding.export' = 'understanding.detail.view'
  ): Promise<{ project: import('../types').Project; artifact: GraphArtifact; usedGrantId?: string }> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const targetRunId =
      runId ??
      (await this.repos.understandingRuns.listByProject(projectId)).find((r) => r.status === 'COMPLETED')?.id;
    if (!targetRunId) throw new AppError('NOT_FOUND', 'No completed understanding run found for this project.');

    const decision = allow(
      actor,
      capability,
      {
        ...projectToPolicyResource(project),
        resourceType: 'UNDERSTANDING_RUN',
        resourceId: targetRunId,
      },
      { asOf: this.clock() }
    );
    if (!decision.allowed) {
      throw new AppError('NOT_FOUND', 'Graph detail not accessible.');
    }

    const artifact = await this.repos.graphArtifacts.getByRunId(targetRunId);
    if (!artifact) throw new AppError('NOT_FOUND', 'Graph artifact not found.');

    // Audit every non-team read of node-level detail
    const isTeam = Boolean(actor.projectRoles[project.id]);
    if (!isTeam || capability === 'understanding.export') {
      await this.uow.run({
        actor,
        actionName: capability === 'understanding.export' ? 'understanding.export' : 'understanding.detail.read',
        execute: async () => ({
          result: true,
          audit: {
            action: capability === 'understanding.export' ? 'UNDERSTANDING_GRAPH_EXPORTED' : 'UNDERSTANDING_DETAIL_READ',
            recordType: 'UNDERSTANDING_RUN',
            recordId: targetRunId,
            before: null,
            after: { projectId, usedGrantId: decision.usedGrantId ?? null, nonTeamRead: !isTeam },
          },
        }),
      });
    }

    return { project, artifact, usedGrantId: decision.usedGrantId };
  }

  async getGraphView(
    actor: SessionActor,
    projectId: string,
    query: {
      runId?: string;
      level?: GraphAggregationLevel;
      focus?: string;
      depth?: number;
      layers?: string[];
      clusters?: string[];
      kinds?: GraphNodeKind[];
      edgeKinds?: GraphEdgeKind[];
      minWeight?: number;
      q?: string;
    }
  ): Promise<GraphViewResponse> {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, query.runId);
    return buildAggregatedGraphView(artifact, query);
  }

  async getNodeDetail(
    actor: SessionActor,
    projectId: string,
    nodeId: string,
    runId?: string
  ): Promise<{
    node: GraphNode;
    incoming: Array<{ id: string; name: string; kind: GraphEdgeKind }>;
    outgoing: Array<{ id: string; name: string; kind: GraphEdgeKind }>;
  }> {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, runId);
    const node = artifact.nodes.find((n) => n.id === nodeId);
    if (!node) throw new AppError('NOT_FOUND', 'Node not found.');
    const nodeMap = new Map(artifact.nodes.map((n) => [n.id, n]));
    const incoming = artifact.edges
      .filter((e) => e.to === nodeId)
      .map((e) => ({ id: e.from, name: nodeMap.get(e.from)?.name ?? e.from, kind: e.kind }));
    const outgoing = artifact.edges
      .filter((e) => e.from === nodeId)
      .map((e) => ({ id: e.to, name: nodeMap.get(e.to)?.name ?? e.to, kind: e.kind }));
    return { node, incoming, outgoing };
  }

  async getImpact(actor: SessionActor, projectId: string, nodeId: string, depth = 2, runId?: string) {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, runId);
    return computeImpactAnalysis(artifact, nodeId, depth);
  }

  async getShortestPath(actor: SessionActor, projectId: string, from: string, to: string, runId?: string) {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, runId);
    return findShortestDependencyPath(artifact, from, to);
  }

  async getTour(actor: SessionActor, projectId: string, runId?: string): Promise<TourStep[]> {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, runId);
    return artifact.tour;
  }

  async getDomain(actor: SessionActor, projectId: string, runId?: string): Promise<DomainGraph> {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, runId);
    return artifact.domain;
  }

  async searchNodes(actor: SessionActor, projectId: string, q: string, runId?: string): Promise<GraphNode[]> {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, runId);
    return searchGraphNodes(artifact, q);
  }

  async getDiff(actor: SessionActor, projectId: string, fromRunId: string, toRunId: string): Promise<GraphDiff> {
    const { artifact: fromArt } = await this.requireDetailArtifact(actor, projectId, fromRunId);
    const { artifact: toArt } = await this.requireDetailArtifact(actor, projectId, toRunId);
    const id = `${fromRunId}:${toRunId}`;
    const cached = await this.repos.graphDiffs.getById(id);
    if (cached) return cached;
    const policy = await this.getOrDefaultPolicy(fromArt.instituteId);
    const diff = computeGraphDiff(fromArt, toArt, policy.materialChangeNodeDeltaPct);
    await this.repos.graphDiffs.put(diff);
    return diff;
  }

  async getTrend(actor: SessionActor, projectId: string): Promise<UnderstandingTrendPoint[]> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const decision = allow(actor, 'understanding.overview.view', projectToPolicyResource(project), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');
    const runs = await this.repos.understandingRuns.listByProject(projectId);
    const map = new Map<string, GraphArtifact>();
    for (const r of runs) {
      const art = await this.repos.graphArtifacts.getByRunId(r.id);
      if (art) map.set(r.id, art);
    }
    return computeUnderstandingTrend(runs, map);
  }

  async exportRun(
    actor: SessionActor,
    projectId: string,
    format: GraphExportFormat,
    runId?: string,
    level?: GraphAggregationLevel
  ) {
    const { artifact } = await this.requireDetailArtifact(actor, projectId, runId, 'understanding.export');
    return exportGraphArtifact(artifact, format, { level });
  }

  // SUPER_ADMIN audited break-glass grant (notifies Convener, matching IPR drafts pattern).
  async createBreakGlassGrant(
    actor: SessionActor,
    params: { runId: string; reason: string; expiresInHours?: number }
  ): Promise<Grant> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'understanding.break_glass',
      execute: async () => {
        const isSuperAdmin = resolveActiveAssignments(actor.roleAssignments, this.clock()).some(
          (a) => a.role === 'SUPER_ADMIN'
        );
        if (!isSuperAdmin) {
          throw new AppError('FORBIDDEN', 'Break-glass grants require SUPER_ADMIN.');
        }
        if (!params.reason || params.reason.trim().length < 10) {
          throw new AppError('VALIDATION_FAILED', 'Break-glass reason must be at least 10 characters.');
        }
        const run = await this.repos.understandingRuns.getById(params.runId);
        if (!run) throw new AppError('NOT_FOUND', 'Understanding run not found.');
        const now = nowUtcIso(this.clock);
        const expiresAt = new Date(
          this.clock().getTime() + Math.max(1, Math.min(params.expiresInHours ?? 2, 24)) * 3600 * 1000
        ).toISOString();
        const grant: Grant = {
          id: generateUuid(),
          instituteId: run.instituteId,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.user.id,
          granteeId: actor.user.id,
          resourceType: 'UNDERSTANDING_RUN',
          resourceId: run.id,
          permission: 'understanding.read_detail',
          expiresAt,
          grantedBy: actor.user.id,
          reason: params.reason.trim(),
          isBreakGlass: true,
        };
        await this.repos.grants.insert(grant);

        // Notify Convener
        const conveners = resolveActiveAssignments(await this.repos.roleAssignments.list(), this.clock()).filter(
          (a) => a.instituteId === run.instituteId && a.role === 'CONVENER'
        );
        for (const c of conveners) {
          await this.notifications.notify({
            instituteId: run.instituteId,
            userId: c.userId,
            type: 'SECURITY_BREAK_GLASS',
            title: `Break-glass access on understanding run`,
            body: `SUPER_ADMIN ${actor.user.name} opened break-glass read on run ${run.id}. Reason: ${grant.reason}`,
            refType: 'UNDERSTANDING_RUN',
            refId: run.id,
          });
        }

        return {
          result: grant,
          audit: {
            action: 'UNDERSTANDING_BREAK_GLASS_GRANTED',
            recordType: 'GRANT',
            recordId: grant.id,
            before: null,
            after: { runId: run.id, reason: grant.reason, expiresAt },
          },
        };
      },
    });
    return result;
  }

  // Optional audited copy of architecture summary into a software IPR idea form (off by default).
  async copySummaryToIprIdea(
    actor: SessionActor,
    params: { projectId: string; iprRequestId: string; confirmedByOwner: boolean }
  ): Promise<{ copied: boolean; summaryText: string }> {
    if (!params.confirmedByOwner) {
      throw new AppError('VALIDATION_FAILED', 'Explicit owner confirmation is required to copy architecture summary into an IPR idea form.');
    }
    const { project, artifact } = await this.requireDetailArtifact(actor, params.projectId);
    if (!actor.projectRoles[project.id] || actor.projectRoles[project.id] !== 'OWNER') {
      throw new AppError('FORBIDDEN', 'Only the project owner can copy the architecture summary into an IPR form.');
    }
    const req = await this.repos.iprRequests.getById(params.iprRequestId);
    if (!req || req.projectId !== project.id) {
      throw new AppError('NOT_FOUND', 'Matching IPR request not found for this project.');
    }

    const layerSummary = artifact.layers.map((l) => `${l.name} (${l.nodeCount})`).join(', ');
    const summaryText = `Architecture summary (from run ${artifact.runId.slice(0, 8)}): ${artifact.metrics.nodeCount} nodes, ${artifact.metrics.edgeCount} edges across layers [${layerSummary}], ${artifact.metrics.clusterCount} clusters.`;

    await this.uow.run({
      actor,
      actionName: 'understanding.copy_to_ipr',
      execute: async () => {
        await this.repos.iprRequests.update({
          ...req,
          ideaForm: {
            ...req.ideaForm,
            howItWorks: req.ideaForm.howItWorks
              ? `${req.ideaForm.howItWorks}\n\n${summaryText}`
              : summaryText,
          },
          updatedAt: nowUtcIso(this.clock),
        });
        return {
          result: true,
          audit: {
            action: 'UNDERSTANDING_SUMMARY_COPIED_TO_IPR',
            recordType: 'IPR_REQUEST',
            recordId: req.id,
            before: null,
            after: { projectId: project.id, runId: artifact.runId },
          },
        };
      },
    });

    return { copied: true, summaryText };
  }

  // Scoped monitor dashboard aggregates (NO node names or summaries).
  async getUnderstandingDashboard(actor: SessionActor): Promise<UnderstandingDashboardResponse> {
    const allProjects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === actor.user.instituteId && !p.deletedAt && p.category === 'SOFTWARE'
    );
    const inScope = allProjects.filter(
      (p) =>
        allow(actor, 'understanding.overview.view', projectToPolicyResource(p), {
          asOf: this.clock(),
        }).allowed
    );

    const allRuns = await this.repos.understandingRuns.list();
    const latestByProject = new Map<string, UnderstandingRun>();
    for (const r of allRuns) {
      if (r.status !== 'COMPLETED') continue;
      const cur = latestByProject.get(r.projectId);
      if (!cur || r.startedAt > cur.startedAt) latestByProject.set(r.projectId, r);
    }

    let withGraph = 0;
    let projectsWithAdvisory = 0;
    const cycleSumByProg: Record<string, { sum: number; count: number }> = {};
    const layerDistribution: Record<string, number> = {};

    for (const p of inScope) {
      const latest = latestByProject.get(p.id);
      if (!latest) continue;
      withGraph += 1;
      const art = await this.repos.graphArtifacts.getByRunId(latest.id);
      if (!art) continue;
      if (art.metrics.cycleCount > 0 || art.metrics.layerViolationCount > 0) {
        projectsWithAdvisory += 1;
      }
      if (!cycleSumByProg[p.programmeId]) cycleSumByProg[p.programmeId] = { sum: 0, count: 0 };
      cycleSumByProg[p.programmeId].sum += art.metrics.cycleCount;
      cycleSumByProg[p.programmeId].count += 1;
      for (const [layer, cnt] of Object.entries(art.metrics.layersDistribution)) {
        layerDistribution[layer] = (layerDistribution[layer] ?? 0) + cnt;
      }
    }

    const avgCyclesByProgramme: Record<string, number> = {};
    for (const [prog, stats] of Object.entries(cycleSumByProg)) {
      avgCyclesByProgramme[prog] = Number((stats.sum / Math.max(1, stats.count)).toFixed(2));
    }

    return {
      scopeNote: 'Aggregates only; node names, paths, and summaries require project membership or an explicit grant.',
      totalSoftwareProjectsInScope: inScope.length,
      softwareProjectsWithGraph: withGraph,
      coveragePct: inScope.length > 0 ? Math.round((withGraph / inScope.length) * 100) : 0,
      avgCyclesByProgramme,
      layerDistribution,
      projectsWithAdvisoryFindings: projectsWithAdvisory,
      disclaimer: ADVISORY_DISCLAIMER,
    };
  }

  // Admin queue summary
  async getQueueStatus(actor: SessionActor) {
    const decision = allow(
      actor,
      'understanding.config.manage',
      { instituteId: actor.user.instituteId, resourceType: 'CONFIG' },
      { asOf: this.clock() }
    );
    if (!decision.allowed) throw new AppError('FORBIDDEN', 'Admin access required.');
    const runs = (await this.repos.understandingRuns.list()).filter(
      (r) => r.instituteId === actor.user.instituteId
    );
    const byStatus: Record<string, number> = {};
    for (const r of runs) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    return {
      activeCount: this.activeCount,
      totalRuns: runs.length,
      byStatus,
      recentRuns: runs.slice(0, 20),
    };
  }

  // Helper for mentor check-ins: attach latest structural diff summary for SOFTWARE projects.
  async getCheckInDiffSummary(projectId: string): Promise<UnderstandingCheckInDiffSummary | null> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.category !== 'SOFTWARE') return null;
    const completed = (await this.repos.understandingRuns.listByProject(projectId)).filter(
      (r) => r.status === 'COMPLETED'
    );
    if (completed.length === 0) return null;
    const latest = completed[0];
    const prev = completed[1] ?? null;
    if (!prev) {
      return {
        projectId,
        latestRunId: latest.id,
        previousRunId: null,
        summary: `Initial graph captured (${latest.nodeCount} nodes, ${latest.edgeCount} edges).`,
        addedNodes: latest.nodeCount,
        removedNodes: 0,
        cycleDelta: 0,
        layerViolationDelta: 0,
        at: latest.finishedAt ?? latest.startedAt,
      };
    }
    const diff = await this.repos.graphDiffs.getById(`${prev.id}:${latest.id}`);
    if (!diff) return null;
    return {
      projectId,
      latestRunId: latest.id,
      previousRunId: prev.id,
      summary: `+${diff.addedNodes.length} / -${diff.removedNodes.length} nodes, cycle delta ${diff.metricDeltas.cycleCount >= 0 ? '+' : ''}${diff.metricDeltas.cycleCount}, layer-violation delta ${diff.metricDeltas.layerViolationCount >= 0 ? '+' : ''}${diff.metricDeltas.layerViolationCount}.`,
      addedNodes: diff.addedNodes.length,
      removedNodes: diff.removedNodes.length,
      cycleDelta: diff.metricDeltas.cycleCount,
      layerViolationDelta: diff.metricDeltas.layerViolationCount,
      at: latest.finishedAt ?? latest.startedAt,
    };
  }

  // Helper for quarterly evidence packs (aggregate counts only).
  async getEvidenceAggregates(instituteId: string): Promise<{
    softwareProjectsAnalysed: number;
    totalCompletedRuns: number;
    projectsWithAdvisoryFindings: number;
  }> {
    const runs = (await this.repos.understandingRuns.list()).filter(
      (r) => r.instituteId === instituteId && r.status === 'COMPLETED'
    );
    const projectIds = new Set(runs.map((r) => r.projectId));
    const latestByProject = new Map<string, UnderstandingRun>();
    for (const r of runs) {
      const cur = latestByProject.get(r.projectId);
      if (!cur || r.startedAt > cur.startedAt) latestByProject.set(r.projectId, r);
    }
    let advisory = 0;
    for (const r of latestByProject.values()) {
      if (r.advisoryFindingCount > 0) advisory += 1;
    }
    return {
      softwareProjectsAnalysed: projectIds.size,
      totalCompletedRuns: runs.length,
      projectsWithAdvisoryFindings: advisory,
    };
  }
}
