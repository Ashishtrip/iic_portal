// GitHub Monitoring Service (§4, §14): link/unlink, rate-limited sync, identity mapping,
// consent withdrawal, HMAC SHA-256 webhook receiver, visibility alerts, period aggregates,
// and optional opt-in Project Understanding graph file sync hook (reads ONLY .ua/knowledge-graph.json).

import { ActivityService, projectToPolicyResource } from '../activity/activityService';
import { generateUuid } from '../crypto';
import { AppError } from '../errors';
import { DomainEventBus } from '../events';
import { NotificationService } from '../foundation/notificationService';
import { allow, resolveActiveAssignments } from '../policy/policy';
import { RepositoryBundle } from '../repositories/interfaces';
import { nowUtcIso, toIstCalendarDate } from '../time';
import { UnitOfWork } from '../tx/unitOfWork';
import {
  GitConfig,
  GitIdentity,
  GitIdentityVerifyMethod,
  GitLink,
  GitPeriodAggregate,
  SessionActor,
} from '../types';
import { GitGraphFileResult, GitProvider } from './gitProviders';
import { buildSafeSyncLogEntry, sanitiseWebhookPayload } from './gitSanitiser';
import { SecretStore } from './secretStore';

export function parseGitHubRepoUrl(url: string): { owner: string; repo: string } {
  const cleaned = url.trim().replace(/\.git$/i, '');
  const match = cleaned.match(/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)/i);
  if (!match) {
    throw new AppError('VALIDATION_FAILED', 'Repository URL must be a valid GitHub owner/repo URL.');
  }
  return { owner: match[1], repo: match[2] };
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function computeHmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getPeriodKey(isoDate: string, period: 'week' | 'month' | 'quarter'): { key: string; start: string; end: string } {
  const d = new Date(isoDate);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (period === 'month') {
    const start = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    const end = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
    return { key: `${y}-${String(m + 1).padStart(2, '0')}`, start, end };
  }
  if (period === 'quarter') {
    const q = Math.floor(m / 3) + 1;
    const start = new Date(Date.UTC(y, (q - 1) * 3, 1)).toISOString().slice(0, 10);
    const end = new Date(Date.UTC(y, q * 3, 0)).toISOString().slice(0, 10);
    return { key: `${y}-Q${q}`, start, end };
  }
  const tmp = new Date(Date.UTC(y, m, d.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const mon = new Date(Date.UTC(y, m, d.getUTCDate() - (dayNum - 1)));
  const sun = new Date(mon.getTime() + 6 * 86400000);
  return {
    key: `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`,
    start: mon.toISOString().slice(0, 10),
    end: sun.toISOString().slice(0, 10),
  };
}

export type UnderstandingSyncHook = (
  projectId: string,
  graphFile: GitGraphFileResult
) => Promise<void>;

export class GitMonitoringService {
  public readonly syncLogs: Array<Record<string, string | number | boolean>> = [];
  private understandingHook: UnderstandingSyncHook | null = null;
  private readonly lastGraphBlobByProject = new Map<string, string>();

  constructor(
    private readonly repos: RepositoryBundle,
    private readonly provider: GitProvider,
    private readonly secretStore: SecretStore,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
    private readonly events: DomainEventBus,
    private readonly clock: () => Date = () => new Date()
  ) {}

  setUnderstandingSyncHook(hook: UnderstandingSyncHook): void {
    this.understandingHook = hook;
  }

  async getOrDefaultConfig(instituteId: string): Promise<GitConfig> {
    const existing = (await this.repos.gitConfigs.list()).find((c) => c.instituteId === instituteId);
    if (existing) return existing;
    const now = nowUtcIso(this.clock);
    return {
      id: `gitcfg-${instituteId}`,
      instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      mode: 'ORG_APP',
      orgLogin: 'institute-iic-org',
      allowPersonalRepos: false,
      webhookEnabled: true,
      syncRateLimitMinutes: 5,
      alertAfterConsecutiveErrors: 3,
      secretRef: 'GITHUB_APP_READ_TOKEN',
      webhookSecretRef: 'GITHUB_WEBHOOK_SECRET',
      notes: 'Read-only metadata monitoring. Commits, diffs, file names, and contents are discarded immediately.',
      unverifiedWarning:
        'GitHub commit and contributor endpoints require Contents:read permission for PRIVATE repos even when only metadata is stored. Verify current GitHub permission model and rate limits before production launch (unverified).',
    };
  }

  async linkRepo(
    actor: SessionActor,
    params: {
      projectId: string;
      repoUrl: string;
      mode?: GitConfig['mode'];
      installationRef?: string;
      idempotencyKey?: string;
    }
  ): Promise<GitLink> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'git.link',
      idempotencyKey: params.idempotencyKey,
      execute: async () => {
        const project = await this.repos.projects.getById(params.projectId);
        if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
        const decision = allow(actor, 'git.link.manage', projectToPolicyResource(project), {
          asOf: this.clock(),
        });
        if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

        const cfg = await this.getOrDefaultConfig(project.instituteId);
        const { owner, repo } = parseGitHubRepoUrl(params.repoUrl);
        const mode = params.mode ?? cfg.mode;
        const now = nowUtcIso(this.clock);

        const existingLinks = (await this.repos.gitLinks.list()).filter(
          (l) => l.projectId === project.id && l.active
        );
        for (const old of existingLinks) {
          await this.repos.gitLinks.update({
            ...old,
            active: false,
            unlinkedAt: now,
            unlinkedBy: actor.user.id,
            updatedAt: now,
          });
        }

        const link: GitLink = {
          id: generateUuid(),
          instituteId: project.instituteId,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.user.id,
          projectId: project.id,
          repoUrl: params.repoUrl.trim(),
          owner,
          repo,
          mode,
          linkedBy: actor.user.id,
          linkedAt: now,
          installationRef: params.installationRef ?? (mode === 'ORG_APP' ? cfg.secretRef : null),
          lastSyncAt: null,
          lastEtag: null,
          syncStatus: 'OK',
          consecutiveErrors: 0,
          lastErrorSummary: null,
          isPublic: false,
          lastVisibilityCheckAt: null,
          active: true,
        };

        await this.repos.gitLinks.insert(link);
        await this.repos.projects.update({
          ...project,
          gitUrl: link.repoUrl,
          updatedAt: now,
        });

        const synced = await this.syncLink(link.id, { bypassRateLimit: true });
        return {
          result: synced,
          audit: {
            action: 'GIT_REPO_LINKED',
            recordType: 'GIT_LINK',
            recordId: link.id,
            before: null,
            after: { projectId: project.id, owner: link.owner, repo: link.repo, mode: link.mode },
          },
        };
      },
    });
    return result;
  }

  async unlinkRepo(
    actor: SessionActor,
    projectId: string,
    idempotencyKey?: string
  ): Promise<{ unlinked: boolean }> {
    const { result } = await this.uow.run({
      actor,
      actionName: 'git.unlink',
      idempotencyKey,
      execute: async () => {
        const project = await this.repos.projects.getById(projectId);
        if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
        const decision = allow(actor, 'git.link.manage', projectToPolicyResource(project), {
          asOf: this.clock(),
        });
        if (!decision.allowed || decision.level === 'OWN_LINK_ONLY') {
          throw new AppError('FORBIDDEN', 'Only the project owner can unlink a repository.');
        }
        const links = (await this.repos.gitLinks.list()).filter(
          (l) => l.projectId === projectId && l.active
        );
        const now = nowUtcIso(this.clock);
        for (const l of links) {
          await this.repos.gitLinks.update({
            ...l,
            active: false,
            unlinkedAt: now,
            unlinkedBy: actor.user.id,
            updatedAt: now,
          });
        }
        return {
          result: { unlinked: links.length > 0 },
          audit: {
            action: 'GIT_REPO_UNLINKED',
            recordType: 'GIT_LINK',
            recordId: links[0]?.id ?? projectId,
            before: { active: links.length > 0 },
            after: { active: false, unlinkedCount: links.length },
          },
        };
      },
    });
    return result;
  }

  async getProjectGitLink(actor: SessionActor, projectId: string): Promise<{
    link: GitLink | null;
    unmappedContributors: string[];
  }> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const resource = projectToPolicyResource(project);
    const iprLinked = (await this.repos.iprRequests.listByProject(project.id)).length > 0;
    const canView =
      allow(actor, 'git.link.manage', resource, { asOf: this.clock() }).allowed ||
      allow(actor, 'activity.view', { ...resource, iprLinked }, { asOf: this.clock() }).allowed;
    if (!canView) throw new AppError('NOT_FOUND', 'Project not found.');

    const link =
      (await this.repos.gitLinks.list()).find((l) => l.projectId === projectId && l.active) ?? null;

    const evs = (await this.repos.activityEvents.listByProject(projectId)).filter(
      (e) => e.source === 'GITHUB' && !e.actorUserId && e.externalActor
    );
    const unmapped = Array.from(new Set(evs.map((e) => e.externalActor!)));
    return { link, unmappedContributors: unmapped };
  }

  async syncLink(
    linkId: string,
    options?: { bypassRateLimit?: boolean; sinceIso?: string | null }
  ): Promise<GitLink> {
    const link = await this.repos.gitLinks.getById(linkId);
    if (!link || !link.active) throw new AppError('NOT_FOUND', 'Active GitLink not found.');
    const cfg = await this.getOrDefaultConfig(link.instituteId);
    const now = nowUtcIso(this.clock);

    if (!options?.bypassRateLimit && link.lastSyncAt) {
      const elapsedMin = (this.clock().getTime() - new Date(link.lastSyncAt).getTime()) / 60000;
      if (elapsedMin < cfg.syncRateLimitMinutes) {
        throw new AppError(
          'RATE_LIMITED',
          `Manual sync rate limit: wait ${Math.ceil(cfg.syncRateLimitMinutes - elapsedMin)} minute(s).`
        );
      }
    }

    try {
      const result = await this.provider.listRepoActivity(link, options?.sinceIso ?? null);
      const vis =
        result.isPublic !== undefined
          ? result.isPublic
            ? 'PUBLIC'
            : 'PRIVATE'
          : await this.provider.getRepoVisibility(link);
      const nowIsPublic = vis === 'PUBLIC';

      const project = await this.repos.projects.getById(link.projectId);
      const hadPriorCheck = link.lastVisibilityCheckAt !== null;
      const flippedToPublic = hadPriorCheck && !link.isPublic && nowIsPublic;

      const updatedLink: GitLink = {
        ...link,
        lastSyncAt: now,
        lastEtag: result.etag ?? link.lastEtag,
        syncStatus: 'OK',
        consecutiveErrors: 0,
        lastErrorSummary: null,
        isPublic: nowIsPublic,
        lastVisibilityCheckAt: now,
        updatedAt: now,
      };
      await this.repos.gitLinks.update(updatedLink);

      if (project) {
        await this.applyVisibilityChecks(project, vis, flippedToPublic);
      }

      const allIdentities = await this.repos.gitIdentities.list();
      const loginToUserId = new Map<string, string>();
      const withdrawnLogins = new Set<string>();
      for (const id of allIdentities) {
        if (id.instituteId !== link.instituteId) continue;
        if (id.consentWithdrawnAt) {
          withdrawnLogins.add(id.githubLogin.toLowerCase());
        } else if (id.active && id.verifiedAt) {
          loginToUserId.set(id.githubLogin.toLowerCase(), id.userId);
        }
      }

      let ingested = 0;
      const unmappedSeen = new Set<string>();
      for (const ev of result.events) {
        const lowerLogin = ev.externalActor?.toLowerCase() ?? null;
        if (lowerLogin && withdrawnLogins.has(lowerLogin)) continue;
        const mappedUserId = lowerLogin ? loginToUserId.get(lowerLogin) ?? null : null;
        if (!mappedUserId && ev.externalActor) unmappedSeen.add(ev.externalActor);

        const already = await this.repos.activityEvents.findByExternalEventId(
          link.projectId,
          ev.externalEventId
        );
        if (already) continue;

        await this.activity.record({
          instituteId: link.instituteId,
          projectId: link.projectId,
          source: 'GITHUB',
          type: ev.type,
          actorUserId: mappedUserId,
          externalActor: mappedUserId ? null : ev.externalActor,
          occurredAt: ev.occurredAt,
          meta: ev.meta,
          externalEventId: ev.externalEventId,
        });
        ingested += 1;
      }

      if (unmappedSeen.size > 0 && project) {
        const owners = (await this.repos.projectMembers.list()).filter(
          (m) => m.projectId === project.id && m.projectRole === 'OWNER' && m.active
        );
        for (const o of owners) {
          await this.notifications.notify({
            instituteId: link.instituteId,
            userId: o.userId,
            type: 'UNMAPPED_CONTRIBUTOR',
            title: `Unmapped GitHub contributor(s) on ${project.code}`,
            body: `Unmapped login(s): ${Array.from(unmappedSeen).join(', ')}. Ask teammates to link & verify their GitHub identity.`,
            refType: 'PROJECT',
            refId: project.id,
          });
        }
      }

      // Optional opt-in Project Understanding graph file sync (reads ONLY .ua/knowledge-graph.json)
      if (
        this.understandingHook &&
        this.provider.fetchUnderstandingGraphFile &&
        project?.category === 'SOFTWARE'
      ) {
        const graphFile = await this.provider.fetchUnderstandingGraphFile(updatedLink);
        if (graphFile && graphFile.blobSha !== this.lastGraphBlobByProject.get(project.id)) {
          this.lastGraphBlobByProject.set(project.id, graphFile.blobSha);
          await this.understandingHook(project.id, graphFile).catch(() => {
            // Do not fail metadata Git sync if opt-in graph import is declined/errored
          });
        }
      }

      this.syncLogs.push(
        buildSafeSyncLogEntry({
          linkId: updatedLink.id,
          projectId: updatedLink.projectId,
          status: updatedLink.syncStatus,
          eventCount: ingested,
          notModified: result.notModified,
          isPublic: nowIsPublic,
        })
      );

      return updatedLink;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown sync error';
      const nextStatus = msg.startsWith('REVOKED')
        ? 'REVOKED'
        : msg.startsWith('NOT_FOUND')
          ? 'NOT_FOUND'
          : 'ERROR';
      const nextErrors = link.consecutiveErrors + 1;
      const failedLink: GitLink = {
        ...link,
        syncStatus: nextStatus,
        consecutiveErrors: nextErrors,
        lastErrorSummary: msg.slice(0, 120),
        updatedAt: now,
      };
      await this.repos.gitLinks.update(failedLink);
      this.syncLogs.push(
        buildSafeSyncLogEntry({
          linkId: failedLink.id,
          projectId: failedLink.projectId,
          status: failedLink.syncStatus,
          eventCount: 0,
          notModified: false,
        })
      );
      if (nextErrors >= cfg.alertAfterConsecutiveErrors) {
        const owners = (await this.repos.projectMembers.list()).filter(
          (m) => m.projectId === link.projectId && m.projectRole === 'OWNER' && m.active
        );
        for (const o of owners) {
          await this.notifications.notify({
            instituteId: link.instituteId,
            userId: o.userId,
            type: 'GITHUB_SYNC_FAILING',
            title: `GitHub sync failing (${nextErrors} consecutive errors)`,
            body: `Status: ${nextStatus}. Please verify repository link and permissions.`,
            refType: 'GIT_LINK',
            refId: link.id,
          });
        }
      }
      return failedLink;
    }
  }

  private async applyVisibilityChecks(
    project: import('../types').Project,
    vis: 'PUBLIC' | 'PRIVATE' | 'UNKNOWN',
    flippedToPublic: boolean
  ): Promise<void> {
    const now = nowUtcIso(this.clock);
    const shouldAlertIpHold = project.ipHold && vis === 'PUBLIC';
    await this.repos.projects.update({
      ...project,
      gitVisibility: vis,
      ipHoldPublicRepoAlert: shouldAlertIpHold,
      updatedAt: now,
    });

    if (shouldAlertIpHold) {
      const assignments = resolveActiveAssignments(await this.repos.roleAssignments.list(), this.clock());
      const coords = assignments.filter(
        (a) => a.instituteId === project.instituteId && a.role === 'IPR_COORDINATOR'
      );
      for (const c of coords) {
        await this.notifications.notify({
          instituteId: project.instituteId,
          userId: c.userId,
          type: 'IP_HOLD_PUBLIC_REPO',
          title: `IP_HOLD_PUBLIC_REPO alert: ${project.code}`,
          body: `Project ${project.code} is on IP Hold but its linked GitHub repository is PUBLIC. Showcase is blocked.`,
          refType: 'PROJECT',
          refId: project.id,
        });
      }
      const owners = (await this.repos.projectMembers.list()).filter(
        (m) => m.projectId === project.id && m.projectRole === 'OWNER' && m.active
      );
      for (const o of owners) {
        await this.notifications.notify({
          instituteId: project.instituteId,
          userId: o.userId,
          type: 'GIT_PUBLIC_WARNING',
          title: `Action needed: Public repo on IP-held project ${project.code}`,
          body: 'Make your repository private to protect novelty. Public showcase is blocked until resolved.',
          refType: 'PROJECT',
          refId: project.id,
        });
      }
    }

    if (flippedToPublic) {
      await this.activity.record({
        instituteId: project.instituteId,
        projectId: project.id,
        source: 'PORTAL',
        type: 'GIT_VISIBILITY_CHANGED',
        actorUserId: null,
        meta: { previousIsPublic: false, isPublic: true },
      });
      const recipients = (await this.repos.projectMembers.list()).filter(
        (m) => m.projectId === project.id && m.active && (m.projectRole === 'OWNER' || m.projectRole === 'MENTOR')
      );
      for (const r of recipients) {
        await this.notifications.notify({
          instituteId: project.instituteId,
          userId: r.userId,
          type: 'GIT_VISIBILITY_FLIP',
          title: `Repository flipped to PUBLIC: ${project.code}`,
          body: `Linked GitHub repository changed visibility from PRIVATE to PUBLIC.`,
          refType: 'PROJECT',
          refId: project.id,
        });
      }
      await this.events.publish({
        type: 'git.visibility_flipped',
        at: now,
        instituteId: project.instituteId,
        actorId: 'system',
        payload: { projectId: project.id, isPublic: true },
      });
    }
  }

  async claimGitIdentity(
    actor: SessionActor,
    params: { githubLogin: string; method: GitIdentityVerifyMethod; autoVerifyOAuth?: boolean }
  ): Promise<GitIdentity> {
    const login = params.githubLogin.trim().replace(/^@/, '');
    if (!/^[a-zA-Z0-9-]{1,39}$/.test(login)) {
      throw new AppError('VALIDATION_FAILED', 'Invalid GitHub login format.');
    }
    const now = nowUtcIso(this.clock);
    const existing = (await this.repos.gitIdentities.list()).find(
      (i) =>
        i.instituteId === actor.user.instituteId &&
        i.userId === actor.user.id &&
        i.githubLogin.toLowerCase() === login.toLowerCase()
    );
    const isVerified = params.method === 'GITHUB_OAUTH' && Boolean(params.autoVerifyOAuth);
    if (existing) {
      return this.repos.gitIdentities.update({
        ...existing,
        method: params.method,
        verifiedAt: isVerified ? now : existing.verifiedAt,
        consentWithdrawnAt: null,
        active: true,
        updatedAt: now,
      });
    }
    return this.repos.gitIdentities.insert({
      id: generateUuid(),
      instituteId: actor.user.instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.user.id,
      userId: actor.user.id,
      githubLogin: login,
      verifiedAt: isVerified ? now : null,
      method: params.method,
      approvedBy: isVerified ? actor.user.id : null,
      consentWithdrawnAt: null,
      active: true,
    });
  }

  async verifyGitIdentity(
    actor: SessionActor,
    identityId: string,
    projectIdForOwnerApproval?: string
  ): Promise<GitIdentity> {
    const identity = await this.repos.gitIdentities.getById(identityId);
    if (!identity || identity.instituteId !== actor.user.instituteId) {
      throw new AppError('NOT_FOUND', 'Git identity claim not found.');
    }
    const isOwnerApprover =
      projectIdForOwnerApproval && actor.projectRoles[projectIdForOwnerApproval] === 'OWNER';
    const isSelfOAuth = identity.userId === actor.user.id && identity.method === 'GITHUB_OAUTH';
    if (!isOwnerApprover && !isSelfOAuth) {
      throw new AppError(
        'FORBIDDEN',
        'Identity verification requires GitHub OAuth or project owner approval.'
      );
    }
    const now = nowUtcIso(this.clock);
    return this.repos.gitIdentities.update({
      ...identity,
      verifiedAt: now,
      approvedBy: actor.user.id,
      active: true,
      updatedAt: now,
    });
  }

  async withdrawGitConsent(actor: SessionActor, userId: string): Promise<{ stoppedIdentities: number }> {
    if (actor.user.id !== userId) {
      const canAdmin = allow(
        actor,
        'admin.manage_users_scopes',
        { instituteId: actor.user.instituteId, resourceType: 'ADMIN' },
        { asOf: this.clock() }
      ).allowed;
      if (!canAdmin) throw new AppError('FORBIDDEN', 'Cannot withdraw consent for another user.');
    }
    const now = nowUtcIso(this.clock);
    const identities = (await this.repos.gitIdentities.list()).filter(
      (i) => i.userId === userId && i.active
    );
    for (const id of identities) {
      await this.repos.gitIdentities.update({
        ...id,
        consentWithdrawnAt: now,
        active: false,
        updatedAt: now,
      });
    }
    const summaries = (await this.repos.contributionSummaries.list()).filter(
      (s) => s.memberUserId === userId && !s.anonymised
    );
    for (const s of summaries) {
      await this.repos.contributionSummaries.update({
        ...s,
        memberUserId: null,
        externalActor: 'withdrawn',
        anonymised: true,
        updatedAt: now,
      });
    }
    // Persist withdrawal in ConsentRecord so future dynamic contribution summaries anonymise all events for this user.
    const existingConsents = (await this.repos.consents.list()).filter(
      (c) => c.userId === userId && c.purpose === 'GIT_METADATA_MONITORING'
    );
    if (existingConsents.length > 0) {
      for (const c of existingConsents) {
        if (!c.withdrawnAt) {
          await this.repos.consents.update({ ...c, withdrawnAt: now, updatedAt: now });
        }
      }
    } else {
      await this.repos.consents.insert({
        id: generateUuid(),
        instituteId: actor.user.instituteId,
        createdAt: now,
        updatedAt: now,
        createdBy: actor.user.id,
        userId,
        purpose: 'GIT_METADATA_MONITORING',
        guardianRef: null,
        givenAt: now,
        withdrawnAt: now,
        policyVersion: 'v1',
      });
    }
    return { stoppedIdentities: identities.length };
  }

  async handleWebhook(params: {
    rawBody: string;
    signatureHeader: string;
    eventHeader: string;
    deliveryId: string;
    instituteId: string;
  }): Promise<{ accepted: boolean; duplicate: boolean; ingestedCount: number }> {
    if (!params.deliveryId || !params.signatureHeader) {
      throw new AppError('VALIDATION_FAILED', 'Missing webhook delivery ID or signature header.');
    }
    const cfg = await this.getOrDefaultConfig(params.instituteId);
    const storedSecret = await this.secretStore.getSecret(cfg.webhookSecretRef);
    const envSecret =
      typeof process !== 'undefined'
        ? process.env?.[cfg.webhookSecretRef]?.trim() || process.env?.GITHUB_WEBHOOK_SECRET?.trim()
        : undefined;
    const secret = storedSecret || envSecret || null;
    if (!secret) throw new AppError('FORBIDDEN', 'Webhook secret is not configured.');
    const expectedHeader = `sha256=${await computeHmacSha256Hex(secret, params.rawBody)}`;
    if (!timingSafeEqualStr(params.signatureHeader.trim(), expectedHeader)) {
      throw new AppError('UNAUTHORIZED', 'Invalid webhook HMAC SHA-256 signature.');
    }
    if (await this.repos.webhookDeliveries.has(params.deliveryId)) {
      return { accepted: true, duplicate: true, ingestedCount: 0 };
    }
    const payload = JSON.parse(params.rawBody) as Record<string, unknown>;
    const repoObj = (payload.repository && typeof payload.repository === 'object'
      ? payload.repository
      : null) as Record<string, unknown> | null;
    const ownerObj = (repoObj?.owner && typeof repoObj.owner === 'object'
      ? repoObj.owner
      : null) as Record<string, unknown> | null;
    const rawFullName =
      typeof repoObj?.full_name === 'string' && repoObj.full_name
        ? repoObj.full_name
        : typeof ownerObj?.login === 'string' && typeof repoObj?.name === 'string'
          ? `${ownerObj.login}/${repoObj.name}`
          : '';
    const fullName = rawFullName.toLowerCase();
    const link = (await this.repos.gitLinks.list()).find(
      (l) =>
        l.instituteId === params.instituteId &&
        l.active &&
        `${l.owner}/${l.repo}`.toLowerCase() === fullName
    );
    await this.repos.webhookDeliveries.mark(params.deliveryId, nowUtcIso(this.clock));
    if (!link) return { accepted: true, duplicate: false, ingestedCount: 0 };

    const sanitisedEvents = sanitiseWebhookPayload(params.eventHeader, params.deliveryId, payload);
    const allIds = await this.repos.gitIdentities.list();
    const loginMap = new Map<string, string>();
    const withdrawnLogins = new Set<string>();
    for (const id of allIds) {
      if (id.instituteId !== link.instituteId) continue;
      if (id.consentWithdrawnAt) withdrawnLogins.add(id.githubLogin.toLowerCase());
      else if (id.active && id.verifiedAt) loginMap.set(id.githubLogin.toLowerCase(), id.userId);
    }

    let ingestedCount = 0;
    for (const ev of sanitisedEvents) {
      const lower = ev.externalActor?.toLowerCase();
      if (lower && withdrawnLogins.has(lower)) continue;
      const mappedUserId = lower ? loginMap.get(lower) ?? null : null;
      await this.activity.record({
        instituteId: link.instituteId,
        projectId: link.projectId,
        source: 'GITHUB',
        type: ev.type,
        actorUserId: mappedUserId,
        externalActor: mappedUserId ? null : ev.externalActor,
        occurredAt: ev.occurredAt,
        meta: ev.meta,
        externalEventId: ev.externalEventId,
      });
      ingestedCount += 1;
    }

    this.syncLogs.push(
      buildSafeSyncLogEntry({
        linkId: link.id,
        projectId: link.projectId,
        status: 'WEBHOOK_OK',
        eventCount: ingestedCount,
        notModified: false,
      })
    );
    return { accepted: true, duplicate: false, ingestedCount };
  }

  async computePeriodAggregates(
    projectId: string,
    period: 'week' | 'month' | 'quarter'
  ): Promise<GitPeriodAggregate[]> {
    const events = (await this.repos.activityEvents.listByProject(projectId)).filter(
      (e) => e.source === 'GITHUB'
    );
    const buckets = new Map<
      string,
      {
        start: string;
        end: string;
        commitCount: number;
        activeDays: Set<string>;
        contributors: Set<string>;
        prsOpened: number;
        prsMerged: number;
        releases: number;
        issuesOpened: number;
        issuesClosed: number;
        lastActivityDate: string | null;
      }
    >();
    for (const ev of events) {
      const { key, start, end } = getPeriodKey(ev.occurredAt, period);
      if (!buckets.has(key)) {
        buckets.set(key, {
          start,
          end,
          commitCount: 0,
          activeDays: new Set(),
          contributors: new Set(),
          prsOpened: 0,
          prsMerged: 0,
          releases: 0,
          issuesOpened: 0,
          issuesClosed: 0,
          lastActivityDate: null,
        });
      }
      const b = buckets.get(key)!;
      b.activeDays.add(toIstCalendarDate(ev.occurredAt));
      const actorKey = ev.actorUserId ?? ev.externalActor;
      if (actorKey) b.contributors.add(actorKey);
      if (!b.lastActivityDate || ev.occurredAt > b.lastActivityDate) b.lastActivityDate = ev.occurredAt;
      if (ev.type === 'COMMITS_PUSHED') b.commitCount += Number(ev.meta.commitCount ?? 1);
      if (ev.type === 'PR_OPENED') b.prsOpened += Number(ev.meta.prCount ?? 1);
      if (ev.type === 'PR_MERGED') b.prsMerged += Number(ev.meta.prCount ?? 1);
      if (ev.type === 'RELEASE_PUBLISHED') b.releases += Number(ev.meta.releaseCount ?? 1);
      if (ev.type === 'ISSUE_OPENED') b.issuesOpened += Number(ev.meta.issueCount ?? 1);
      if (ev.type === 'ISSUE_CLOSED') b.issuesClosed += Number(ev.meta.issueCount ?? 1);
    }
    return Array.from(buckets.entries())
      .map(([periodKey, b]) => ({
        projectId,
        period,
        periodKey,
        startDate: b.start,
        endDate: b.end,
        commitCount: b.commitCount,
        activeDays: b.activeDays.size,
        contributorsCount: b.contributors.size,
        prsOpened: b.prsOpened,
        prsMerged: b.prsMerged,
        releases: b.releases,
        issuesOpened: b.issuesOpened,
        issuesClosed: b.issuesClosed,
        lastActivityDate: b.lastActivityDate,
      }))
      .sort((a, b) => a.periodKey.localeCompare(b.periodKey));
  }

  async syncAllActiveLinks(instituteId: string): Promise<{ synced: number; errors: number }> {
    const links = (await this.repos.gitLinks.list()).filter(
      (l) => l.instituteId === instituteId && l.active
    );
    let synced = 0;
    let errors = 0;
    for (const l of links) {
      const updated = await this.syncLink(l.id, { bypassRateLimit: true });
      if (updated.syncStatus === 'OK') synced += 1;
      else errors += 1;
    }
    return { synced, errors };
  }
}
