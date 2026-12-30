// Strict allow-list sanitiser enforcing the METADATA-ONLY rule (§2, §4, §14).
// Strips commit messages, diffs, patches, file names, file contents, and branch names
// immediately upon ingestion so they NEVER reach storage or logs.

import { GithubActivityEventType } from '../types';

export interface SanitisedGitEvent {
  externalEventId: string;
  type: GithubActivityEventType;
  externalActor: string | null;
  occurredAt: string;
  meta: Record<string, number | string | boolean | null>;
}

export function sanitiseCommitBatchEvent(raw: {
  id?: string;
  authorLogin?: string | null;
  occurredAt?: string;
  commitCount?: number;
  // Explicitly ignored fields even if callers/providers pass them:
  message?: unknown;
  diff?: unknown;
  patch?: unknown;
  files?: unknown;
  fileNames?: unknown;
  branch?: unknown;
}): SanitisedGitEvent {
  const occurredAt =
    typeof raw.occurredAt === 'string' && raw.occurredAt
      ? raw.occurredAt
      : new Date().toISOString();
  const actor =
    typeof raw.authorLogin === 'string' && raw.authorLogin.trim()
      ? raw.authorLogin.trim().slice(0, 60)
      : null;
  const count = Math.max(1, Math.floor(Number(raw.commitCount ?? 1) || 1));
  return {
    externalEventId: String(raw.id ?? `commit:${actor ?? 'anon'}:${occurredAt}:${count}`).slice(0, 120),
    type: 'COMMITS_PUSHED',
    externalActor: actor,
    occurredAt,
    meta: { commitCount: count },
  };
}

export function sanitiseWebhookPayload(
  eventHeader: string,
  deliveryId: string,
  payload: Record<string, unknown>
): SanitisedGitEvent[] {
  const ev = eventHeader.trim().toLowerCase();
  const sender = (payload.sender && typeof payload.sender === 'object'
    ? payload.sender
    : null) as Record<string, unknown> | null;
  const senderLogin = typeof sender?.login === 'string' ? sender.login.slice(0, 60) : null;
  const nowIso = new Date().toISOString();

  if (ev === 'push') {
    const commits = Array.isArray(payload.commits) ? payload.commits : [];
    const byActor = new Map<string, number>();
    for (const c of commits) {
      const obj = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
      const authorObj = (obj.author && typeof obj.author === 'object'
        ? obj.author
        : null) as Record<string, unknown> | null;
      const login =
        typeof authorObj?.username === 'string' && authorObj.username
          ? authorObj.username.slice(0, 60)
          : senderLogin ?? 'unknown';
      byActor.set(login, (byActor.get(login) ?? 0) + 1);
    }
    if (byActor.size === 0) {
      return [sanitiseCommitBatchEvent({ id: `wh:${deliveryId}:0`, authorLogin: senderLogin, occurredAt: nowIso, commitCount: 1 })];
    }
    return Array.from(byActor.entries()).map(([login, count], idx) =>
      sanitiseCommitBatchEvent({
        id: `wh:${deliveryId}:${idx}`,
        authorLogin: login,
        occurredAt: nowIso,
        commitCount: count,
      })
    );
  }

  if (ev === 'pull_request') {
    const action = String(payload.action ?? '').toLowerCase();
    const pr = (payload.pull_request && typeof payload.pull_request === 'object'
      ? payload.pull_request
      : {}) as Record<string, unknown>;
    const merged = Boolean(pr.merged);
    if (action === 'opened') {
      return [
        {
          externalEventId: `wh:${deliveryId}:pr_open`,
          type: 'PR_OPENED',
          externalActor: senderLogin,
          occurredAt: String(pr.created_at ?? nowIso),
          meta: { prCount: 1 },
        },
      ];
    }
    if (action === 'closed' && merged) {
      return [
        {
          externalEventId: `wh:${deliveryId}:pr_merged`,
          type: 'PR_MERGED',
          externalActor: senderLogin,
          occurredAt: String(pr.merged_at ?? nowIso),
          meta: { prCount: 1 },
        },
      ];
    }
    return [];
  }

  if (ev === 'release' && String(payload.action ?? '').toLowerCase() === 'published') {
    const rel = (payload.release && typeof payload.release === 'object'
      ? payload.release
      : {}) as Record<string, unknown>;
    return [
      {
        externalEventId: `wh:${deliveryId}:rel`,
        type: 'RELEASE_PUBLISHED',
        externalActor: senderLogin,
        occurredAt: String(rel.published_at ?? nowIso),
        meta: { releaseCount: 1 },
      },
    ];
  }

  if (ev === 'issues') {
    const action = String(payload.action ?? '').toLowerCase();
    if (action === 'opened' || action === 'closed') {
      return [
        {
          externalEventId: `wh:${deliveryId}:issue_${action}`,
          type: action === 'opened' ? 'ISSUE_OPENED' : 'ISSUE_CLOSED',
          externalActor: senderLogin,
          occurredAt: nowIso,
          meta: { issueCount: 1 },
        },
      ];
    }
  }

  return [];
}

export function buildSafeSyncLogEntry(entry: {
  linkId: string;
  projectId: string;
  status: string;
  eventCount: number;
  notModified: boolean;
  isPublic?: boolean;
}): Record<string, string | number | boolean> {
  return {
    at: new Date().toISOString(),
    linkId: entry.linkId,
    projectId: entry.projectId,
    status: entry.status,
    eventCount: entry.eventCount,
    notModified: entry.notModified,
    ...(entry.isPublic !== undefined ? { isPublic: entry.isPublic } : {}),
  };
}
