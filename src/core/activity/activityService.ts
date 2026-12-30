// Unified insert-only ActivityEvent stream service (§3).
// Every portal mutation and sanitised GitHub event passes through record().

import { generateUuid } from '../crypto';
import { AppError } from '../errors';
import { DomainEventBus } from '../events';
import { allow, PolicyResource } from '../policy/policy';
import { RepositoryBundle } from '../repositories/interfaces';
import { nowUtcIso } from '../time';
import {
  ActivityEvent,
  ActivityEventSource,
  ActivityEventType,
  PaginatedResult,
  Project,
  SessionActor,
} from '../types';

export function projectToPolicyResource(project: Project, iprLinked?: boolean): PolicyResource {
  return {
    instituteId: project.instituteId,
    programmeId: project.programmeId,
    coProgrammeIds: project.coProgrammeIds,
    verticals: [project.primaryVertical, ...project.secondaryVerticals],
    category: project.category,
    departmentId: project.departmentId,
    themeId: project.themeId,
    projectId: project.id,
    resourceType: 'PROJECT',
    resourceId: project.id,
    archived: project.archived,
    ipHold: project.ipHold,
    iprLinked: iprLinked ?? (project.ipHold || project.secondaryVerticals.includes('IPR') || project.primaryVertical === 'IPR'),
    shareCheckInSummaryWithHeads: Boolean(project.shareCheckInSummaryWithHeads),
  };
}

// Keep ONLY small primitive non-sensitive metadata keys; never messages, diffs, file names, or secrets.
const FORBIDDEN_META_KEY_REGEX = /(message|diff|patch|content|body|branch|filename|file_name|secret|token|password|key|draft)/i;

export function sanitiseEventMeta(
  meta: Record<string, unknown> | undefined
): Record<string, string | number | boolean | null> {
  if (!meta) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (FORBIDDEN_META_KEY_REGEX.test(k)) continue;
    if (v === null || typeof v === 'boolean' || typeof v === 'number') {
      out[k] = Number.isNaN(v as number) ? null : v;
    } else if (typeof v === 'string') {
      out[k] = v.slice(0, 120);
    }
  }
  return out;
}

export class ActivityService {
  constructor(
    private readonly repos: RepositoryBundle,
    private readonly events: DomainEventBus,
    private readonly clock: () => Date = () => new Date()
  ) {}

  async record(params: {
    instituteId: string;
    projectId: string;
    source: ActivityEventSource;
    type: ActivityEventType;
    actorUserId?: string | null;
    externalActor?: string | null;
    occurredAt?: string;
    meta?: Record<string, unknown>;
    externalEventId?: string | null;
  }): Promise<ActivityEvent> {
    if (params.externalEventId) {
      const existing = await this.repos.activityEvents.findByExternalEventId(
        params.projectId,
        params.externalEventId
      );
      if (existing) return existing;
    }

    const now = nowUtcIso(this.clock);
    const occurredAt = params.occurredAt ?? now;
    const ev: ActivityEvent = {
      id: generateUuid(),
      instituteId: params.instituteId,
      createdAt: now,
      updatedAt: now,
      createdBy: params.actorUserId ?? 'system',
      projectId: params.projectId,
      source: params.source,
      type: params.type,
      actorUserId: params.actorUserId ?? null,
      externalActor: params.externalActor ?? null,
      occurredAt,
      meta: sanitiseEventMeta(params.meta),
      externalEventId: params.externalEventId ?? null,
    };

    const inserted = await this.repos.activityEvents.insert(ev);

    // Best-effort update of project lastActivityAt / lastMeaningfulActivityAt
    const project = await this.repos.projects.getById(params.projectId);
    if (project) {
      const profiles = (await this.repos.activityProfiles.list()).filter(
        (p) => p.instituteId === project.instituteId && p.active && p.category === project.category
      );
      const meaningfulTypes = new Set<ActivityEventType>(
        profiles[0]?.meaningfulEventTypes ?? []
      );
      const isMeaningful = meaningfulTypes.size === 0 || meaningfulTypes.has(ev.type);
      const nextLast =
        !project.lastActivityAt || occurredAt > project.lastActivityAt
          ? occurredAt
          : project.lastActivityAt;
      const nextMeaningful =
        isMeaningful && (!project.lastMeaningfulActivityAt || occurredAt > project.lastMeaningfulActivityAt)
          ? occurredAt
          : project.lastMeaningfulActivityAt ?? null;
      if (nextLast !== project.lastActivityAt || nextMeaningful !== project.lastMeaningfulActivityAt) {
        await this.repos.projects.update({
          ...project,
          lastActivityAt: nextLast,
          lastMeaningfulActivityAt: nextMeaningful,
          updatedAt: now,
        });
      }
    }

    await this.events.publish({
      type: 'activity.recorded',
      at: now,
      instituteId: params.instituteId,
      actorId: params.actorUserId ?? 'system',
      payload: { eventId: inserted.id, projectId: params.projectId, source: params.source, type: params.type },
    });

    return inserted;
  }

  // Scoped activity feed (§3, §11):
  // - OWN (team/mentor): full event detail (still metadata-only for Git)
  // - Aggregates (head/vertical lead/IPR coord/office bearers): event type counts and timestamps only
  async listProjectActivity(
    actor: SessionActor,
    projectId: string,
    options?: { cursor?: string; limit?: number; type?: ActivityEventType }
  ): Promise<{
    accessMode: 'DETAIL' | 'AGGREGATES';
    countsByType: Record<string, number>;
    page: PaginatedResult<Partial<ActivityEvent>>;
  }> {
    const project = await this.repos.projects.getById(projectId);
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', 'Project not found.');
    const iprLinked = (await this.repos.iprRequests.listByProject(project.id)).length > 0;
    const decision = allow(actor, 'activity.view', projectToPolicyResource(project, iprLinked), {
      asOf: this.clock(),
    });
    if (!decision.allowed) throw new AppError('NOT_FOUND', 'Project not found.');

    const all = (await this.repos.activityEvents.listByProject(projectId)).filter(
      (e) => !options?.type || e.type === options.type
    );
    const countsByType: Record<string, number> = {};
    for (const e of all) {
      countsByType[e.type] = (countsByType[e.type] ?? 0) + 1;
    }

    const isDetail = decision.level === 'OWN';
    const limit = Math.max(1, Math.min(options?.limit ?? 25, 100));
    const offset = options?.cursor ? Math.max(0, parseInt(options.cursor, 10) || 0) : 0;
    const slice = all.slice(offset, offset + limit);
    const nextCursor = offset + limit < all.length ? String(offset + limit) : null;

    const items: Array<Partial<ActivityEvent>> = isDetail
      ? slice
      : slice.map((e) => ({
          id: e.id,
          projectId: e.projectId,
          source: e.source,
          type: e.type,
          occurredAt: e.occurredAt,
          // Redact actor identifiers & meta details for aggregate-only monitors
          meta:
            e.source === 'GITHUB'
              ? { count: Number(e.meta.commitCount ?? e.meta.prCount ?? e.meta.releaseCount ?? 1) }
              : ({} as Record<string, string | number | boolean | null>),
        }));

    return {
      accessMode: isDetail ? 'DETAIL' : 'AGGREGATES',
      countsByType,
      page: { items, nextCursor, totalInScope: all.length },
    };
  }

  // One-off idempotent backfill from existing files, milestones, comments, and IPR requests (§3, §13).
  async backfillFromExistingRecords(instituteId: string): Promise<{ inserted: number; skipped: number }> {
    const projects = (await this.repos.projects.list()).filter(
      (p) => p.instituteId === instituteId && !p.deletedAt
    );
    let inserted = 0;
    let skipped = 0;

    for (const p of projects) {
      const fvs = await this.repos.fileVersions.listByProject(p.id);
      for (const fv of fvs) {
        const extId = `backfill:fv:${fv.id}`;
        if (await this.repos.activityEvents.findByExternalEventId(p.id, extId)) {
          skipped += 1;
          continue;
        }
        await this.record({
          instituteId,
          projectId: p.id,
          source: 'PORTAL',
          type: fv.restoredFromVersionId ? 'FILE_RESTORED' : 'FILE_VERSION_ADDED',
          actorUserId: fv.uploaderId,
          occurredAt: fv.uploadedAt,
          meta: { fileId: fv.fileId, versionNo: fv.versionNo },
          externalEventId: extId,
        });
        inserted += 1;
      }

      const milestones = (await this.repos.milestones.list()).filter((m) => m.projectId === p.id);
      for (const m of milestones) {
        const extId = `backfill:ms:${m.id}:${m.status}`;
        if (await this.repos.activityEvents.findByExternalEventId(p.id, extId)) {
          skipped += 1;
          continue;
        }
        await this.record({
          instituteId,
          projectId: p.id,
          source: 'PORTAL',
          type: m.status === 'COMPLETED' ? 'MILESTONE_COMPLETED' : 'MILESTONE_CREATED',
          actorUserId: m.ownerId,
          occurredAt: m.updatedAt,
          meta: { milestoneId: m.id },
          externalEventId: extId,
        });
        inserted += 1;
      }

      const comments = (await this.repos.comments.list()).filter((c) => c.projectId === p.id);
      for (const c of comments) {
        const extId = `backfill:cmt:${c.id}`;
        if (await this.repos.activityEvents.findByExternalEventId(p.id, extId)) {
          skipped += 1;
          continue;
        }
        await this.record({
          instituteId,
          projectId: p.id,
          source: 'PORTAL',
          type: 'COMMENT_ADDED',
          actorUserId: c.authorId,
          occurredAt: c.createdAt,
          meta: { refType: c.refType },
          externalEventId: extId,
        });
        inserted += 1;
      }

      const iprs = await this.repos.iprRequests.listByProject(p.id);
      for (const r of iprs) {
        const extId = `backfill:ipr:${r.id}:${r.stage}`;
        if (await this.repos.activityEvents.findByExternalEventId(p.id, extId)) {
          skipped += 1;
          continue;
        }
        await this.record({
          instituteId,
          projectId: p.id,
          source: 'PORTAL',
          type: 'IPR_STAGE_PROGRESS',
          actorUserId: r.createdBy,
          occurredAt: r.updatedAt,
          meta: { stage: r.stage, type: r.type },
          externalEventId: extId,
        });
        inserted += 1;
      }
    }

    return { inserted, skipped };
  }
}
