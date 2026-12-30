// GitProvider interface, MockGitProvider (default), and GitHubProvider (read-only ETag REST adapter).
// Also supports optional reading of ONLY `.ua/knowledge-graph.json` or
// `.understand-anything/knowledge-graph.json` for opt-in Project Understanding IMPORT mode.

import { GitLink } from '../types';
import { sanitiseCommitBatchEvent, SanitisedGitEvent } from './gitSanitiser';
import { SecretStore } from './secretStore';

export interface GitActivityResult {
  events: SanitisedGitEvent[];
  etag: string | null;
  notModified: boolean;
  isPublic?: boolean;
}

export interface GitGraphFileResult {
  path: string;
  blobSha: string;
  content: string;
  commitSha?: string | null;
}

export interface GitProvider {
  listRepoActivity(link: GitLink, sinceIso?: string | null): Promise<GitActivityResult>;
  getRepoVisibility(link: GitLink): Promise<'PUBLIC' | 'PRIVATE' | 'UNKNOWN'>;
  fetchUnderstandingGraphFile?(link: GitLink): Promise<GitGraphFileResult | null>;
}

interface MockRepoState {
  isPublic: boolean;
  events: SanitisedGitEvent[];
  etag: string;
  simulateError?: string | null;
  graphFile?: GitGraphFileResult | null;
}

export class MockGitProvider implements GitProvider {
  private readonly repos = new Map<string, MockRepoState>();

  private key(owner: string, repo: string): string {
    return `${owner}/${repo}`.toLowerCase();
  }

  seedRepo(
    owner: string,
    repo: string,
    data: {
      isPublic: boolean;
      events: Array<
        SanitisedGitEvent & {
          message?: string;
          diff?: string;
          files?: string[];
          branch?: string;
        }
      >;
      etag?: string;
      graphFile?: GitGraphFileResult | null;
    }
  ): void {
    // Allow storing raw fixture fields temporarily on mock so tests can verify sanitiser strips them.
    this.repos.set(this.key(owner, repo), {
      isPublic: data.isPublic,
      events: data.events.map((e) =>
        e.type === 'COMMITS_PUSHED'
          ? sanitiseCommitBatchEvent({
              id: e.externalEventId,
              authorLogin: e.externalActor,
              occurredAt: e.occurredAt,
              commitCount: Number(e.meta.commitCount ?? 1),
              message: e.message,
              diff: e.diff,
              files: e.files,
              branch: e.branch,
            })
          : {
              externalEventId: e.externalEventId,
              type: e.type,
              externalActor: e.externalActor,
              occurredAt: e.occurredAt,
              meta: { ...e.meta },
            }
      ),
      etag: data.etag ?? `"mock-etag-${owner}-${repo}"`,
      graphFile: data.graphFile ?? null,
    });
  }

  setVisibility(owner: string, repo: string, isPublic: boolean): void {
    const r = this.repos.get(this.key(owner, repo));
    if (r) r.isPublic = isPublic;
  }

  setError(owner: string, repo: string, errMessage: string | null): void {
    const r = this.repos.get(this.key(owner, repo));
    if (r) r.simulateError = errMessage;
  }

  setGraphFile(owner: string, repo: string, file: GitGraphFileResult | null): void {
    const r = this.repos.get(this.key(owner, repo));
    if (r) r.graphFile = file;
  }

  async listRepoActivity(link: GitLink, sinceIso?: string | null): Promise<GitActivityResult> {
    const state = this.repos.get(this.key(link.owner, link.repo));
    if (!state) {
      return { events: [], etag: null, notModified: false, isPublic: false };
    }
    if (state.simulateError) {
      throw new Error(state.simulateError);
    }
    if (link.lastEtag && link.lastEtag === state.etag) {
      return { events: [], etag: state.etag, notModified: true, isPublic: state.isPublic };
    }
    const sinceMs = sinceIso ? new Date(sinceIso).getTime() : null;
    const filtered = state.events.filter(
      (e) => sinceMs === null || new Date(e.occurredAt).getTime() >= sinceMs
    );
    return {
      events: filtered,
      etag: state.etag,
      notModified: false,
      isPublic: state.isPublic,
    };
  }

  async getRepoVisibility(link: GitLink): Promise<'PUBLIC' | 'PRIVATE' | 'UNKNOWN'> {
    const state = this.repos.get(this.key(link.owner, link.repo));
    if (!state) return 'UNKNOWN';
    return state.isPublic ? 'PUBLIC' : 'PRIVATE';
  }

  async fetchUnderstandingGraphFile(link: GitLink): Promise<GitGraphFileResult | null> {
    const state = this.repos.get(this.key(link.owner, link.repo));
    return state?.graphFile ?? null;
  }
}

// Read-only GitHub REST API provider using ETags and strict metadata allow-list sanitisation.
export class GitHubProvider implements GitProvider {
  constructor(private readonly secretStore: SecretStore) {}

  private async buildHeaders(link: GitLink, includeEtag: boolean): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'IIC-Portal-Metadata-Monitor',
    };
    if (includeEtag && link.lastEtag) {
      headers['If-None-Match'] = link.lastEtag;
    }
    let token: string | null = null;
    if (link.mode === 'ORG_APP' && link.installationRef) {
      token = await this.secretStore.getSecret(link.installationRef);
    }
    if (!token && typeof process !== 'undefined' && process.env?.GITHUB_PAT?.trim()) {
      token = process.env.GITHUB_PAT.trim();
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  async getRepoVisibility(link: GitLink): Promise<'PUBLIC' | 'PRIVATE' | 'UNKNOWN'> {
    const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.repo)}`, {
      headers: await this.buildHeaders(link, false),
    });
    if (res.status === 404) return 'UNKNOWN';
    if (!res.ok) return 'UNKNOWN';
    const data = (await res.json()) as { private?: boolean };
    return data.private ? 'PRIVATE' : 'PUBLIC';
  }

  async listRepoActivity(link: GitLink, sinceIso?: string | null): Promise<GitActivityResult> {
    const vis = await this.getRepoVisibility(link);
    const params = new URLSearchParams({ per_page: '100' });
    if (sinceIso) params.set('since', sinceIso);

    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.repo)}/commits?${params.toString()}`,
      { headers: await this.buildHeaders(link, true) }
    );
    if (res.status === 304) {
      return { events: [], etag: link.lastEtag, notModified: true, isPublic: vis === 'PUBLIC' };
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`REVOKED: GitHub returned HTTP ${res.status}`);
    }
    if (res.status === 404) {
      throw new Error(`NOT_FOUND: GitHub repository ${link.owner}/${link.repo} not found`);
    }
    if (!res.ok) {
      throw new Error(`ERROR: GitHub returned HTTP ${res.status}`);
    }

    const rawCommits = (await res.json()) as Array<{
      sha?: string;
      author?: { login?: string } | null;
      commit?: { author?: { date?: string } };
    }>;

    // Immediately discard commit message, diffs, files, branch names via sanitiser.
    const events = rawCommits.map((c) =>
      sanitiseCommitBatchEvent({
        id: `gh:${c.sha ?? Math.random()}`,
        authorLogin: c.author?.login ?? null,
        occurredAt: c.commit?.author?.date ?? new Date().toISOString(),
        commitCount: 1,
      })
    );

    return {
      events,
      etag: res.headers.get('etag'),
      notModified: false,
      isPublic: vis === 'PUBLIC',
    };
  }

  // Strictly reads ONLY the two allowed graph export paths; never browses general source code.
  async fetchUnderstandingGraphFile(link: GitLink): Promise<GitGraphFileResult | null> {
    const allowedPaths = ['.ua/knowledge-graph.json', '.understand-anything/knowledge-graph.json'];
    for (const path of allowedPaths) {
      const res = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.repo)}/contents/${path}`,
        { headers: await this.buildHeaders(link, false) }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as { sha?: string; content?: string; encoding?: string };
      if (data.content && data.encoding === 'base64') {
        const decoded = Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8');
        return { path, blobSha: data.sha ?? '', content: decoded };
      }
    }
    return null;
  }
}
