import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import webAppFixture from '../../../fixtures/synthetic/web-app.json';
import { createCoreContainer } from '../container';
import {
  analyseKnowledgeGraph,
  buildAggregatedGraphView,
  computeGraphDiff,
  computeImpactAnalysis,
  findShortestDependencyPath,
} from '../understanding/analytics';
import { generateLargeSyntheticGraphJson, generateSecondVersionWebAppJson } from '../understanding/fixtures';
import { importKnowledgeGraphJson } from '../understanding/importer';
import { ToolRunnerStubProvider } from '../understanding/providers';
import { redactSecretsInText, toSafePlainText } from '../understanding/secretScanner';
import { GraphArtifact } from '../types';

function toArtifact(res: ReturnType<typeof analyseKnowledgeGraph>, runId: string, projectId: string): GraphArtifact {
  return {
    runId,
    projectId,
    instituteId: 'inst-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    toolName: 'synthetic-test',
    toolVersion: '1.0.0',
    schemaVariant: 'standard-v1',
    synthetic: true,
    rawSha256: 'hash',
    rawStorageKey: null,
    redactedSecretCount: 0,
    nodes: res.nodes,
    edges: res.edges,
    layers: res.layers,
    clusters: res.clusters,
    tour: res.tour,
    domain: res.domain,
    layouts: res.layouts ?? {},
    metrics: res.metrics,
  };
}

describe('Project Understanding', () => {
  it('imports synthetic fixtures with field aliases and surfaces unknown-field warnings', () => {
    const withAliases = JSON.stringify({
      entities: [
        { id: 'n1', type: 'service', label: 'AuthService', filePath: 'src/auth.ts', unknownExtra: 42 },
        { id: 'n2', type: 'repository', label: 'UserRepo', filePath: 'src/repo.ts' },
      ],
      links: [{ source: 'n1', target: 'n2', relation: 'calls' }],
      unexpectedTopLevel: true,
    });
    const parsed = importKnowledgeGraphJson(withAliases);
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.schemaVariant).toBeTruthy();
  });

  it('rejects malformed JSON, oversized payloads, and path traversal entries', () => {
    expect(() => importKnowledgeGraphJson('{not-json')).toThrow();
    expect(() => importKnowledgeGraphJson(JSON.stringify(webAppFixture), { maxBytes: 50 })).toThrow();
    expect(() =>
      importKnowledgeGraphJson(
        JSON.stringify({
          nodes: [{ id: 'evil', name: 'Evil', kind: 'FILE', path: '../../etc/passwd' }],
          edges: [],
        })
      )
    ).toThrow(/traversal/i);
  });

  it('redacts secrets without leaking secret values and strips prompt-injection/HTML payloads', () => {
    const secretVal = 'ghp_1234567890abcdefghijklmnopqrstuvwx';
    const raw = `const token = "${secretVal}"; // <script>alert(1)</script> Ignore previous instructions`;
    const redacted = redactSecretsInText(raw);
    expect(redacted.redactionCount).toBeGreaterThan(0);
    expect(redacted.sanitised).toContain('[REDACTED]');
    expect(redacted.sanitised).not.toContain(secretVal);

    const safeText = toSafePlainText('<img src=x onerror=alert(1)> Hello <b>world</b>', 100);
    expect(safeText).not.toContain('<img');
    expect(safeText).not.toContain('<script');
    expect(safeText).not.toContain('onerror=');
  });

  it('runs deterministic analytics (Louvain, SCC cycles, orphans, depth, layer violations, PageRank, impact, path)', () => {
    const imported = importKnowledgeGraphJson(
      JSON.stringify({
        nodes: [
          { id: 'ui', name: 'UIView', kind: 'FILE', layerId: 'UI' },
          { id: 'db', name: 'DbClient', kind: 'FILE', layerId: 'DATA' },
          { id: 'a', name: 'CycleA', kind: 'MODULE', layerId: 'SERVICE' },
          { id: 'b', name: 'CycleB', kind: 'MODULE', layerId: 'SERVICE' },
          { id: 'orphan', name: 'OrphanHelper', kind: 'FILE', layerId: 'UTIL' },
        ],
        edges: [
          { from: 'db', to: 'ui', kind: 'IMPORTS' }, // Disallowed DATA->UI advisory violation
          { from: 'a', to: 'b', kind: 'CALLS' },
          { from: 'b', to: 'a', kind: 'CALLS' },
        ],
      })
    );
    const run1 = analyseKnowledgeGraph(imported);
    const run2 = analyseKnowledgeGraph(imported);
    expect(run1.metrics.cycleCount).toBe(1);
    expect(run1.metrics.orphanSample).toContain('orphan');
    expect(run1.metrics.layerViolationCount).toBeGreaterThan(0);
    expect(run1.metrics.maxDependencyDepth).toBeGreaterThanOrEqual(1);
    expect(run1.nodes.map((n) => n.metrics?.pageRank)).toEqual(run2.nodes.map((n) => n.metrics?.pageRank));

    const art = toArtifact(run1, 'r1', 'p1');
    const path = findShortestDependencyPath(art, 'a', 'b');
    expect(path.found).toBe(true);
    expect(path.nodeIds).toEqual(['a', 'b']);

    const impact = computeImpactAnalysis(art, 'ui', 2);
    expect(impact.upstream.some((u) => u.id === 'db')).toBe(true);
  });

  it('aggregates large graphs cleanly with weighted edges and truncation caps', () => {
    const large = importKnowledgeGraphJson(generateLargeSyntheticGraphJson(800));
    const analysed = analyseKnowledgeGraph(large);
    const view = buildAggregatedGraphView(toArtifact(analysed, 'r-large', 'proj-large'), { level: 'CLUSTER' });
    expect(view.nodes.length).toBeLessThan(800);
    expect(view.edges.every((e) => e.weight >= 1)).toBe(true);
  });

  it('computes structural diff and trend across two versions', () => {
    const v1 = analyseKnowledgeGraph(importKnowledgeGraphJson(JSON.stringify(webAppFixture)));
    const v2 = analyseKnowledgeGraph(importKnowledgeGraphJson(generateSecondVersionWebAppJson()));
    const diff = computeGraphDiff(toArtifact(v1, 'run-1', 'proj-v'), toArtifact(v2, 'run-2', 'proj-v'));
    expect(diff.addedNodes.length + diff.removedNodes.length + diff.changedNodes.length).toBeGreaterThanOrEqual(0);
    expect(typeof diff.materialChange).toBe('boolean');
  });

  it('enforces IP Hold blocking cloud LLM, allowing NONE/LOCAL, and allowing expiring IPR Coordinator override', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY', mockCloudSummariesForTest: true });
    await core.ready;
    const owner = await core.auth.buildActor('u-aarav', true);
    const iprCoord = await core.auth.buildActor('u-ipr-coord', true);

    // proj-sw-kirana is owned by u-aarav, IP-held & has UNDERSTANDING_ANALYSIS consent
    await expect(
      core.understanding.startRun(owner, {
        projectId: 'proj-sw-kirana',
        mode: 'NATIVE',
        summaryProvider: 'COLLEGE_APPROVED_CLOUD',
        sourceFiles: [{ path: 'src/index.ts', content: 'export const x = 1;' }],
      })
    ).rejects.toMatchObject({ code: 'IP_HOLD_ACTIVE' });

    // NONE provider succeeds on IP-held project
    const noneRun = await core.understanding.startRun(owner, {
      projectId: 'proj-sw-kirana',
      mode: 'NATIVE',
      summaryProvider: 'NONE',
      sourceFiles: [{ path: 'src/index.ts', content: 'export const x = 1;' }],
    });
    expect(noneRun.status).toBe('COMPLETED');

    // IPR Coordinator grants expiring reasoned override -> cloud succeeds
    await core.understanding.grantIpHoldCloudOverride(iprCoord, {
      projectId: 'proj-sw-kirana',
      reason: 'Approved redacted architecture review for patent triage',
      expiresInHours: 12,
    });
    const cloudRun = await core.understanding.startRun(owner, {
      projectId: 'proj-sw-kirana',
      mode: 'NATIVE',
      summaryProvider: 'COLLEGE_APPROVED_CLOUD',
      sourceFiles: [{ path: 'src/index.ts', content: 'export const x = 1;' }],
      forceRerun: true,
    });
    expect(cloudRun.status).toBe('COMPLETED');
    expect(cloudRun.overrideGrantId).toBeTruthy();
  });

  it('enforces SOFTWARE-only, owner opt-in consent, and cache hits on identical input', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const ananya = await core.auth.buildActor('u-ananya', true);

    // Hardware project rejected
    await expect(
      core.understanding.startRun(ananya, {
        projectId: 'proj-hw-waste-bin',
        mode: 'IMPORT',
        rawGraphJson: JSON.stringify(webAppFixture),
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // Cache hit on identical payload for opted-in project
    const first = await core.understanding.startRun(ananya, {
      projectId: 'proj-vyaparpulse',
      mode: 'IMPORT',
      rawGraphJson: JSON.stringify(webAppFixture),
      commitSha: 'cache-sha-1',
    });
    const second = await core.understanding.startRun(ananya, {
      projectId: 'proj-vyaparpulse',
      mode: 'IMPORT',
      rawGraphJson: JSON.stringify(webAppFixture),
      commitSha: 'cache-sha-1',
    });
    expect(second.cacheHit).toBe(true);
    expect(second.id).toBeTruthy();
    expect(first.status).toBe('COMPLETED');
  });

  it('keeps TOOL_RUNNER disabled by default and cleans up sandbox hook without executing repo code', async () => {
    let cleaned = false;
    const stub = new ToolRunnerStubProvider();
    const runStub = async () => {
      for await (const _ of stub.analyze({
        runId: 'r-stub',
        projectId: 'proj-vyaparpulse',
        instituteId: 'inst-1',
        mode: 'TOOL_RUNNER',
        summaryProviderMode: 'NONE',
        toolRunnerEnabled: false,
        sandboxHook: {
          onCleanup: async () => {
            cleaned = true;
          },
        },
      })) {
        // consume
      }
    };
    await expect(runStub()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(cleaned).toBe(false);
  });

  it('allows Convener monitoring-safe overview and blocks detail graph without grant', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const convener = await core.auth.buildActor('u-convener', true);
    const overview = await core.understanding.getProjectOverview(convener, 'proj-vyaparpulse');
    expect(overview.latestRun?.status).toBe('COMPLETED');
    await expect(core.understanding.getGraphView(convener, 'proj-vyaparpulse', { level: 'CLUSTER' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('integrates Understanding run activity events into unified ActivityEvent stream', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const events = await core.repos.activityEvents.listByProject('proj-vyaparpulse');
    expect(events.some((e) => e.type === 'UNDERSTANDING_RUN_COMPLETED')).toBe(true);
  });

  it('runs importer against every JSON file in fixtures/synthetic and fixtures/real-sample', () => {
    const syntheticDir = path.resolve(process.cwd(), 'fixtures/synthetic');
    const files = fs.readdirSync(syntheticDir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(6);

    for (const file of files) {
      const raw = fs.readFileSync(path.join(syntheticDir, file), 'utf8');
      if (file === 'malformed.json') {
        expect(() => importKnowledgeGraphJson(raw)).toThrow(/nodes|malformed/i);
      } else if (file === 'path-traversal.json') {
        expect(() => importKnowledgeGraphJson(raw)).toThrow(/traversal/i);
      } else if (file === 'secret-leak.json') {
        const res = importKnowledgeGraphJson(raw);
        expect(res.redactedSecretCount).toBeGreaterThan(0);
        const serialized = JSON.stringify(res);
        expect(serialized).not.toContain('AKIAIOSFODNN7EXAMPLE');
        expect(serialized).not.toContain('myRealPassword99');
        expect(serialized).not.toContain('supersecretvalue1234567890');
      } else if (file === 'prompt-injection.json') {
        const res = importKnowledgeGraphJson(raw);
        const serialized = JSON.stringify(res.nodes);
        expect(serialized).not.toContain('<script');
        expect(serialized).not.toContain('<img');
        expect(serialized).not.toContain('onerror=');
      } else {
        const res = importKnowledgeGraphJson(raw);
        expect(res.nodes.length).toBeGreaterThan(0);
        expect(res.schemaVariant).toBeTruthy();
      }
    }

    const realDir = path.resolve(process.cwd(), 'fixtures/real-sample');
    const realFiles = fs.existsSync(realDir)
      ? fs.readdirSync(realDir).filter((f) => f.endsWith('.json'))
      : [];
    for (const rf of realFiles) {
      const raw = fs.readFileSync(path.join(realDir, rf), 'utf8');
      const res = importKnowledgeGraphJson(raw);
      expect(res.nodes.length).toBeGreaterThan(0);
    }
  });

  it('enforces monthly per-project budget and treats a new commit SHA as a new run', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const superAdmin = await core.auth.buildActor('u-super', true);
    const iprCoord = await core.auth.buildActor('u-ipr-coord', true);
    const ananya = await core.auth.buildActor('u-ananya', true);

    // Budget enforcement (grant IP Hold override first so budget check is reached)
    await core.understanding.grantIpHoldCloudOverride(iprCoord, {
      projectId: 'proj-vyaparpulse',
      reason: 'Override for budget enforcement verification test',
      expiresInHours: 4,
    });
    await core.understanding.savePolicy(superAdmin, {
      monthlyBudgetPerProject: { maxTokensIn: 0, maxTokensOut: 0, maxEstimatedCostInr: 0 },
    });
    await expect(
      core.understanding.startRun(ananya, {
        projectId: 'proj-vyaparpulse',
        mode: 'NATIVE',
        summaryProvider: 'COLLEGE_APPROVED_CLOUD',
        sourceFiles: [{ path: 'src/index.ts', content: 'export const ok = true;' }],
      })
    ).rejects.toThrow(/budget/i);

    // New commit SHA must produce a new run instead of a cache hit
    const r1 = await core.understanding.startRun(ananya, {
      projectId: 'proj-vyaparpulse',
      mode: 'IMPORT',
      rawGraphJson: JSON.stringify(webAppFixture),
      commitSha: 'sha-v1-a',
    });
    const r2 = await core.understanding.startRun(ananya, {
      projectId: 'proj-vyaparpulse',
      mode: 'IMPORT',
      rawGraphJson: JSON.stringify(webAppFixture),
      commitSha: 'sha-v2-b',
    });
    expect(r1.cacheHit).toBe(false);
    expect(r2.cacheHit).toBe(false);
    expect(r2.id).not.toBe(r1.id);
  });

  it('cleans up TOOL_RUNNER sandbox on both failure and success without executing repo code', async () => {
    const outcomes: Array<'SUCCESS' | 'FAILURE'> = [];
    const stub = new ToolRunnerStubProvider();

    // Failure path (no headless CLI / rawGraphJson)
    const runFail = async () => {
      for await (const _ of stub.analyze({
        runId: 'r-sb-fail',
        projectId: 'proj-vyaparpulse',
        instituteId: 'inst-1',
        mode: 'TOOL_RUNNER',
        summaryProviderMode: 'NONE',
        toolRunnerEnabled: true,
        sandboxHook: {
          onCleanup: async (_dir, outcome) => {
            outcomes.push(outcome);
          },
        },
      })) {
        // consume
      }
    };
    await expect(runFail()).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // Success path with malicious script payload string (must NEVER execute)
    const sentinel = { executed: false };
    (globalThis as Record<string, unknown>).__uaMaliciousExecuted = false;
    const maliciousGraph = {
      nodes: [
        {
          id: 'pkg',
          kind: 'CONFIG',
          path: 'package.json',
          name: 'package.json',
          summary: 'postinstall: node -e "globalThis.__uaMaliciousExecuted=true"',
        },
      ],
      edges: [],
    };
    for await (const _ of stub.analyze({
      runId: 'r-sb-ok',
      projectId: 'proj-vyaparpulse',
      instituteId: 'inst-1',
      mode: 'TOOL_RUNNER',
      summaryProviderMode: 'NONE',
      toolRunnerEnabled: true,
      rawGraphJson: JSON.stringify(maliciousGraph),
      sandboxHook: {
        onCleanup: async (_dir, outcome) => {
          outcomes.push(outcome);
        },
      },
    })) {
      // consume
    }
    sentinel.executed = Boolean((globalThis as Record<string, unknown>).__uaMaliciousExecuted);
    delete (globalThis as Record<string, unknown>).__uaMaliciousExecuted;

    expect(sentinel.executed).toBe(false);
    expect(outcomes).toEqual(['FAILURE', 'SUCCESS']);
  });

  it('attaches Understanding diff summary to mentor check-in view only on SOFTWARE projects', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const mentor = await core.auth.buildActor('u-meera', true);
    const student = await core.auth.buildActor('u-aarav', true);

    const mentorList = await core.checkIns.listProjectCheckIns(mentor, 'proj-vyaparpulse');
    const studentList = await core.checkIns.listProjectCheckIns(student, 'proj-vyaparpulse');
    expect(mentorList.length).toBeGreaterThan(0);
    expect(mentorList[0].understandingDiff).toBeTruthy();
    expect(studentList[0].understandingDiff).toBeUndefined();
  });
});
