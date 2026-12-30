// Typed browser client for /api/v1.
// Attaches live Firebase Auth ID tokens on each request (never stores tokens in localStorage/sessionStorage).
import { auth } from '../firebase';

let inMemoryToken: string | null = null;

export function setApiSessionToken(token: string | null): void {
  inMemoryToken = token;
}

export function getApiSessionToken(): string | null {
  return inMemoryToken;
}

export async function getFreshAuthToken(): Promise<string | null> {
  if (auth.currentUser) {
    try {
      const fresh = await auth.currentUser.getIdToken();
      inMemoryToken = fresh;
      return fresh;
    } catch {
      return inMemoryToken;
    }
  }
  return inMemoryToken;
}

function makeIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly payload: ApiErrorShape
  ) {
    super(payload.message);
    this.name = 'ApiClientError';
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  opts?: { idempotencyKey?: string; rawText?: boolean }
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
  };
  const token = await getFreshAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Idempotency-Key'] = opts?.idempotencyKey ?? makeIdempotencyKey(method.toLowerCase());
  }

  const res = await fetch(`/api/v1${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    let payload: ApiErrorShape = { code: 'HTTP_ERROR', message: `Request failed (${res.status})` };
    try {
      payload = (await res.json()) as ApiErrorShape;
    } catch {
      // keep fallback shape
    }
    throw new ApiClientError(res.status, payload);
  }

  if (opts?.rawText) {
    return (await res.text()) as unknown as T;
  }
  return (await res.json()) as T;
}

export const apiClient = {
  get: <T>(path: string) => request<T>('GET', path),
  getText: (path: string) => request<string>('GET', path, undefined, { rawText: true }),
  post: <T>(path: string, body?: unknown, idempotencyKey?: string) =>
    request<T>('POST', path, body, { idempotencyKey }),
  put: <T>(path: string, body?: unknown, idempotencyKey?: string) =>
    request<T>('PUT', path, body, { idempotencyKey }),
  patch: <T>(path: string, body?: unknown, idempotencyKey?: string) =>
    request<T>('PATCH', path, body, { idempotencyKey }),
  delete: <T>(path: string) => request<T>('DELETE', path),

  // Auth & Reference helpers
  getReference: <T = unknown>() => request<T>('GET', '/reference'),
  login: <T = { token: string; expiresAt: string; requiresConsent: boolean; actor: unknown }>(body?: {
    idToken?: string;
  }) => request<T>('POST', '/auth/login', body ?? {}),
  logout: <T = { ok: boolean }>() => request<T>('POST', '/auth/logout'),
  getMe: <T = { actor: unknown; notifications: unknown[] }>() => request<T>('GET', '/auth/me'),

  // Core Projects, Approvals, Audit, Showcase helpers
  listProjects: <T = { items: unknown[]; nextCursor?: string | null }>(params?: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params ?? {}).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<T>('GET', `/projects${suffix}`);
  },
  getProject: <T = unknown>(projectId: string) => request<T>('GET', `/projects/${encodeURIComponent(projectId)}`),
  createProject: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/projects', body),
  updateProject: <T = unknown>(projectId: string, body: Record<string, unknown>) =>
    request<T>('PATCH', `/projects/${encodeURIComponent(projectId)}`, body),
  changeProjectVisibility: <T = unknown>(projectId: string, targetVisibility: string) =>
    request<T>('POST', `/projects/${encodeURIComponent(projectId)}/visibility-requests`, { targetVisibility }),
  addProjectMember: <T = unknown>(
    projectId: string,
    body: { email: string; projectRole?: string; isExternal?: boolean }
  ) => request<T>('POST', `/projects/${encodeURIComponent(projectId)}/members`, body),
  removeProjectMember: <T = unknown>(projectId: string, userId: string) =>
    request<T>('DELETE', `/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`),
  addMilestone: <T = unknown>(
    projectId: string,
    body: { title: string; dueDate?: string; ownerId?: string }
  ) => request<T>('POST', `/projects/${encodeURIComponent(projectId)}/milestones`, body),
  reviewMilestone: <T = unknown>(milestoneId: string) =>
    request<T>('POST', `/milestones/${encodeURIComponent(milestoneId)}/review`, {}),
  addComment: <T = unknown>(body: {
    projectId: string;
    refType?: string;
    refId?: string;
    body: string;
    mentions?: string[];
  }) => request<T>('POST', '/comments', body),
  uploadFileVersion: <T = unknown>(body: {
    projectId: string;
    fileId?: string;
    fileName: string;
    mime: string;
    contentBase64: string;
    ownerType?: string;
    ownerId?: string;
  }) => request<T>('POST', '/files/upload', body),
  getFileDownloadUrl: <T = { url: string; expiresAt?: string }>(versionId: string) =>
    request<T>('GET', `/files/versions/${encodeURIComponent(versionId)}/download`),
  listIprRequests: <T = { items: unknown[] }>() => request<T>('GET', '/ipr-requests'),
  getIprRequest: <T = unknown>(iprId: string) => request<T>('GET', `/ipr-requests/${encodeURIComponent(iprId)}`),
  createIprRequest: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/ipr-requests', body),
  saveIprIdea: <T = unknown>(iprId: string, ideaForm: Record<string, unknown>) =>
    request<T>('PUT', `/ipr-requests/${encodeURIComponent(iprId)}/idea`, { ideaForm }),
  savePriorArt: <T = unknown>(iprId: string, priorArt: Record<string, unknown>) =>
    request<T>('PUT', `/ipr-requests/${encodeURIComponent(iprId)}/prior-art`, { priorArt }),
  getIprDraft: <T = unknown>(iprId: string, draftNo: 1 | 2) =>
    request<T>('GET', `/ipr-requests/${encodeURIComponent(iprId)}/drafts/${draftNo}`),
  saveIprDraft: <T = unknown>(
    iprId: string,
    draftId: string,
    body: { contentJson: Record<string, unknown>; figures?: unknown[]; expectedOptimisticVersion: number }
  ) =>
    request<T>(
      'PUT',
      `/ipr-requests/${encodeURIComponent(iprId)}/drafts/${encodeURIComponent(draftId)}`,
      body
    ),
  validateIprDraft: <T = unknown>(iprId: string, draftId: string) =>
    request<T>('POST', `/ipr-requests/${encodeURIComponent(iprId)}/drafts/${encodeURIComponent(draftId)}/validate`, {}),
  compareIprDrafts: <T = { diffs: unknown[] }>(iprId: string, a?: string, b?: string) => {
    const qs = new URLSearchParams();
    if (a) qs.set('a', a);
    if (b) qs.set('b', b);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<T>('GET', `/ipr-requests/${encodeURIComponent(iprId)}/drafts/compare${suffix}`);
  },
  transitionIpr: <T = unknown>(iprId: string, transition: string, payload?: Record<string, unknown>) =>
    request<T>('POST', `/ipr-requests/${encodeURIComponent(iprId)}/transitions`, {
      transition,
      payload: payload ?? {},
    }),
  confirmInventor: <T = unknown>(iprId: string, inventorId: string) =>
    request<T>(
      'POST',
      `/ipr-requests/${encodeURIComponent(iprId)}/inventors/${encodeURIComponent(inventorId)}/confirm`,
      {}
    ),
  getIprDeadlines: <T = { deadlines: unknown[]; fees: unknown[] }>(iprId: string) =>
    request<T>('GET', `/ipr-requests/${encodeURIComponent(iprId)}/deadlines`),
  listApprovals: <T = { items: unknown[] }>() => request<T>('GET', '/approvals'),
  decideApproval: <T = unknown>(approvalId: string, body: { decision: 'APPROVED' | 'REJECTED'; comment?: string }) =>
    request<T>('POST', `/approvals/${encodeURIComponent(approvalId)}/decision`, body),
  searchAudit: <T = { items: unknown[] }>(params?: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params ?? {}).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<T>('GET', `/audit${suffix}`);
  },
  verifyAudit: <T = unknown>() => request<T>('GET', '/audit/verify'),
  listShowcase: <T = { items: unknown[] }>() => request<T>('GET', '/showcase'),

  // Scope-change helpers (Programme / Vertical / Category / Routing / Experts)
  listProgrammes: <T = { items: unknown[] }>() => request<T>('GET', '/programmes'),
  saveProgramme: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/programmes', body),
  listVerticals: <T = { items: unknown[] }>() => request<T>('GET', '/verticals'),
  saveVertical: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/verticals', body),
  listMetadataSchemas: <T = { items: unknown[] }>(targetType?: string, targetCode?: string) => {
    const qs = new URLSearchParams();
    if (targetType) qs.set('targetType', targetType);
    if (targetCode) qs.set('targetCode', targetCode);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<T>('GET', `/metadata-schemas${suffix}`);
  },
  saveMetadataSchema: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/metadata-schemas', body),
  listRoutingRules: <T = { items: unknown[] }>() => request<T>('GET', '/routing-rules'),
  saveRoutingRule: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/routing-rules', body),
  evaluateRouting: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/routing/evaluate', body),
  listExperts: <T = { items: unknown[] }>() => request<T>('GET', '/experts'),
  getReviewerLoadByCategory: <T = { items: unknown[] }>() => request<T>('GET', '/experts/load-by-category'),
  getMatrixDashboard: <T = unknown>() => request<T>('GET', '/dashboards/projects'),

  // Repo Monitoring helpers
  getProjectActivity: <T = { items: unknown[]; nextCursor: string | null }>(projectId: string, cursor?: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/activity${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
  getProjectGitLink: <T = { link: unknown }>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/git`),
  linkProjectGit: <T = unknown>(projectId: string, body: { repoUrl: string; mode?: 'ORG_APP' | 'PUBLIC_ONLY' }) =>
    request<T>('POST', `/projects/${encodeURIComponent(projectId)}/git`, body),
  unlinkProjectGit: <T = unknown>(projectId: string) =>
    request<T>('DELETE', `/projects/${encodeURIComponent(projectId)}/git`),
  syncProjectGit: <T = unknown>(projectId: string, bypassRateLimit = false) =>
    request<T>('POST', `/projects/${encodeURIComponent(projectId)}/git/sync`, { bypassRateLimit }),
  getProjectGitAggregates: <T = { items: unknown[]; period: string }>(projectId: string, period = 'week') =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/git/aggregates?period=${encodeURIComponent(period)}`),
  listGitIdentities: <T = { items: unknown[] }>() => request<T>('GET', '/git/identities'),
  claimGitIdentity: <T = unknown>(body: { githubLogin: string; method?: string; autoVerifyOAuth?: boolean }) =>
    request<T>('POST', '/git/identities', body),
  verifyGitIdentity: <T = unknown>(identityId: string, projectId?: string) =>
    request<T>('POST', `/git/identities/${encodeURIComponent(identityId)}/verify`, { projectId }),
  withdrawGitConsent: <T = unknown>(userId?: string) =>
    request<T>('POST', '/git/identities/withdraw-consent', userId ? { userId } : {}),
  getProjectContributions: <T = unknown>(projectId: string, period = 'month') =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/contributions?period=${encodeURIComponent(period)}`),
  listProjectCheckIns: <T = { items: unknown[] }>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/check-ins`),
  createCheckIn: <T = unknown>(projectId: string, dueOn?: string) =>
    request<T>('POST', `/projects/${encodeURIComponent(projectId)}/check-ins`, { dueOn }),
  completeCheckIn: <T = unknown>(checkInId: string, body: Record<string, unknown>) =>
    request<T>('POST', `/check-ins/${encodeURIComponent(checkInId)}/complete`, body),
  acknowledgeCheckIn: <T = unknown>(checkInId: string, reply?: string) =>
    request<T>('POST', `/check-ins/${encodeURIComponent(checkInId)}/acknowledge`, { reply }),
  amendCheckIn: <T = unknown>(checkInId: string, body: Record<string, unknown>) =>
    request<T>('POST', `/check-ins/${encodeURIComponent(checkInId)}/amend`, body),
  getMentorWorkload: <T = unknown>(mentorId: string) =>
    request<T>('GET', `/mentors/${encodeURIComponent(mentorId)}/workload`),
  getProjectHealth: <T = { snapshot: unknown }>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/health`),
  getProjectHealthHistory: <T = { items: unknown[] }>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/health/history`),
  getNeedsAttention: <T = unknown>(filters?: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(filters ?? {}).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<T>('GET', `/needs-attention${suffix}`);
  },
  getHealthDashboard: <T = unknown>() => request<T>('GET', '/dashboards/health'),
  getCheckInDashboard: <T = unknown>() => request<T>('GET', '/dashboards/check-ins'),
  getGitActivityDashboard: <T = unknown>() => request<T>('GET', '/dashboards/git-activity'),
  listActivityProfiles: <T = { items: unknown[] }>() => request<T>('GET', '/config/activity-profiles'),
  saveActivityProfile: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/config/activity-profiles', body),
  listHealthRules: <T = { items: unknown[] }>() => request<T>('GET', '/config/health-rules'),
  saveHealthRule: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/config/health-rules', body),
  listCheckInSchedules: <T = { items: unknown[] }>() => request<T>('GET', '/config/checkin-schedules'),
  saveCheckInSchedule: <T = unknown>(body: Record<string, unknown>) => request<T>('POST', '/config/checkin-schedules', body),
  getGitConfig: <T = unknown>() => request<T>('GET', '/config/git'),
  saveGitConfig: <T = unknown>(body: Record<string, unknown>) => request<T>('PUT', '/config/git', body),

  // Project Understanding helpers
  startUnderstandingRun: <T = unknown>(projectId: string, body: Record<string, unknown>) =>
    request<T>('POST', `/projects/${encodeURIComponent(projectId)}/understanding/runs`, body),
  listUnderstandingRuns: <T = { items: unknown[] }>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/runs`),
  getUnderstandingRun: <T = unknown>(runId: string) =>
    request<T>('GET', `/understanding/runs/${encodeURIComponent(runId)}`),
  cancelUnderstandingRun: <T = unknown>(runId: string) =>
    request<T>('POST', `/understanding/runs/${encodeURIComponent(runId)}/cancel`),
  createUnderstandingBreakGlass: <T = unknown>(runId: string, body: { reason: string; expiresInHours?: number }) =>
    request<T>('POST', `/understanding/runs/${encodeURIComponent(runId)}/break-glass`, body),
  getUnderstandingOverview: <T = unknown>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/overview`),
  getUnderstandingGraph: <T = unknown>(projectId: string, params?: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params ?? {}).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/graph${suffix}`);
  },
  getUnderstandingNode: <T = unknown>(projectId: string, nodeId: string, runId?: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/nodes/${encodeURIComponent(nodeId)}${runId ? `?runId=${encodeURIComponent(runId)}` : ''}`),
  getUnderstandingImpact: <T = unknown>(projectId: string, nodeId: string, depth = 2) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/impact?nodeId=${encodeURIComponent(nodeId)}&depth=${depth}`),
  getUnderstandingPath: <T = unknown>(projectId: string, from: string, to: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/path?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  getUnderstandingTour: <T = { items: unknown[] }>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/tour`),
  getUnderstandingDomain: <T = unknown>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/domain`),
  searchUnderstanding: <T = { items: unknown[] }>(projectId: string, q: string, runId?: string) =>
    request<T>(
      'GET',
      `/projects/${encodeURIComponent(projectId)}/understanding/search?q=${encodeURIComponent(q)}${runId ? `&runId=${encodeURIComponent(runId)}` : ''}`
    ),
  getUnderstandingDiff: <T = unknown>(projectId: string, fromRunId: string, toRunId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/diff?from=${encodeURIComponent(fromRunId)}&to=${encodeURIComponent(toRunId)}`),
  getUnderstandingTrend: <T = { items: unknown[] }>(projectId: string) =>
    request<T>('GET', `/projects/${encodeURIComponent(projectId)}/understanding/trend`),
  exportUnderstanding: (
    projectId: string,
    format: 'json' | 'csv-nodes' | 'csv-edges' | 'graphml' | 'mermaid',
    level?: string,
    runId?: string
  ) =>
    request<string>(
      'GET',
      `/projects/${encodeURIComponent(projectId)}/understanding/export?format=${encodeURIComponent(format)}${level ? `&level=${encodeURIComponent(level)}` : ''}${runId ? `&runId=${encodeURIComponent(runId)}` : ''}`,
      undefined,
      { rawText: true }
    ),
  grantUnderstandingOverride: <T = unknown>(projectId: string, body: { reason: string; expiresInHours?: number }) =>
    request<T>('POST', `/projects/${encodeURIComponent(projectId)}/understanding/policy-override`, body),
  copyUnderstandingToIpr: <T = unknown>(projectId: string, body: { iprRequestId: string; confirmedByOwner: boolean }) =>
    request<T>('POST', `/projects/${encodeURIComponent(projectId)}/understanding/copy-to-ipr`, body),
  getUnderstandingPolicy: <T = unknown>() => request<T>('GET', '/config/understanding'),
  saveUnderstandingPolicy: <T = unknown>(body: Record<string, unknown>) => request<T>('PUT', '/config/understanding', body),
  getUnderstandingQueue: <T = unknown>() => request<T>('GET', '/admin/understanding/queue'),
  getUnderstandingDashboard: <T = unknown>() => request<T>('GET', '/dashboards/understanding'),
};


