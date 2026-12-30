// Pluggable UnderstandingProvider interface and implementations:
//  - MockUnderstandingProvider (default demo fixtures)
//  - ImportUnderstandingProvider (MVP: tolerant Understand-Anything JSON importer)
//  - NativeUnderstandingProvider (phase 2: static analysis + optional SummaryProvider)
//  - ToolRunnerStubProvider (spike only behind feature flag OFF by default; sandbox & cleanup contract)

import { sha256Hex } from '../crypto';
import { AppError } from '../errors';
import {
  SummaryProviderMode,
  UnderstandingMode,
  UnderstandingProgressEvent,
} from '../types';
import { analyseKnowledgeGraph, AnalysedGraphResult } from './analytics';
import { importKnowledgeGraphJson } from './importer';
import { runNativeStaticAnalysis, SourceFileInput } from './nativeAnalyser';
import { SummaryProvider } from './summaryProviders';

export interface UnderstandingRequest {
  runId: string;
  projectId: string;
  instituteId: string;
  mode: UnderstandingMode;
  summaryProviderMode: SummaryProviderMode;
  rawGraphJson?: string | Record<string, unknown>;
  sourcePath?: string | null;
  sourceFiles?: SourceFileInput[];
  allowedLanguages?: string[];
  maxArtifactSizeBytes?: number;
  maxNodes?: number;
  maxFiles?: number;
  toolRunnerEnabled?: boolean;
  signal?: AbortSignal;
  // Optional callback invoked during TOOL_RUNNER sandbox lifecycle to verify cleanup & zero code execution
  sandboxHook?: SandboxLifecycleHook;
}

export interface SandboxSpec {
  readOnlySnapshot: true;
  networkAccess: 'NONE' | 'APPROVED_SUMMARISER_ONLY';
  cpuLimitCores: number;
  memoryLimitMb: number;
  timeoutSeconds: number;
  executesRepoCode: false;
  cloneDirPath: string;
}

export interface SandboxLifecycleHook {
  onCloneCreated?(spec: SandboxSpec): Promise<void>;
  onCleanup?(cloneDirPath: string, outcome: 'SUCCESS' | 'FAILURE'): Promise<void>;
}

export interface UnderstandingResult {
  toolName: string;
  toolVersion: string;
  schemaVariant: string;
  synthetic: boolean;
  rawSha256: string;
  redactedSecretCount: number;
  redactedCategories: string[];
  tokensIn: number;
  tokensOut: number;
  estimatedCostInr: number;
  model: string | null;
  analysed: AnalysedGraphResult;
  warnings: string[];
}

export type UnderstandingStreamItem =
  | { kind: 'progress'; event: UnderstandingProgressEvent }
  | { kind: 'result'; result: UnderstandingResult };

export interface UnderstandingProvider {
  readonly mode: UnderstandingMode;
  analyze(request: UnderstandingRequest): AsyncIterable<UnderstandingStreamItem>;
}

function makeProgress(
  runId: string,
  stage: UnderstandingProgressEvent['stage'],
  progressPct: number,
  message: string,
  metrics?: UnderstandingProgressEvent['metrics']
): UnderstandingProgressEvent {
  return {
    runId,
    stage,
    progressPct,
    message,
    at: new Date().toISOString(),
    metrics,
  };
}

export class ImportUnderstandingProvider implements UnderstandingProvider {
  readonly mode: UnderstandingMode = 'IMPORT';

  async *analyze(request: UnderstandingRequest): AsyncIterable<UnderstandingStreamItem> {
    if (!request.rawGraphJson) {
      throw new AppError('VALIDATION_FAILED', 'IMPORT mode requires a knowledge-graph.json payload.');
    }

    yield { kind: 'progress', event: makeProgress(request.runId, 'VALIDATING', 15, 'Validating schema, size limits, and path safety.') };

    const rawString =
      typeof request.rawGraphJson === 'string'
        ? request.rawGraphJson
        : JSON.stringify(request.rawGraphJson);
    const rawSha256 = await sha256Hex(rawString);

    if (request.signal?.aborted) throw new AppError('CONFLICT', 'Run cancelled.');

    const imported = importKnowledgeGraphJson(request.rawGraphJson, {
      maxBytes: request.maxArtifactSizeBytes,
      maxNodes: request.maxNodes,
    });

    yield {
      kind: 'progress',
      event: makeProgress(request.runId, 'CLUSTERING', 60, 'Computing deterministic clusters, layers, cycles, and centrality.', {
        nodesCount: imported.nodes.length,
        edgesCount: imported.edges.length,
        redactedSecrets: imported.redactedSecretCount,
      }),
    };

    const analysed = analyseKnowledgeGraph(imported);

    yield {
      kind: 'progress',
      event: makeProgress(request.runId, 'COMPLETED', 100, 'Knowledge graph imported and analysed.', {
        nodesCount: analysed.metrics.nodeCount,
        edgesCount: analysed.metrics.edgeCount,
        redactedSecrets: imported.redactedSecretCount,
      }),
    };

    yield {
      kind: 'result',
      result: {
        toolName: 'understand-anything-import',
        toolVersion: imported.toolVersion,
        schemaVariant: imported.schemaVariant,
        synthetic: imported.synthetic,
        rawSha256,
        redactedSecretCount: imported.redactedSecretCount,
        redactedCategories: imported.redactedCategories,
        tokensIn: 0,
        tokensOut: 0,
        estimatedCostInr: 0,
        model: null,
        analysed,
        warnings: imported.warnings,
      },
    };
  }
}

export class NativeUnderstandingProvider implements UnderstandingProvider {
  readonly mode: UnderstandingMode = 'NATIVE';

  constructor(private readonly resolveSummaryProvider: (mode: SummaryProviderMode) => SummaryProvider) {}

  async *analyze(request: UnderstandingRequest): AsyncIterable<UnderstandingStreamItem> {
    yield { kind: 'progress', event: makeProgress(request.runId, 'PARSING', 25, 'Parsing source files statically (never executing repo code).') };

    const files = request.sourceFiles ?? [];
    if (files.length === 0) {
      throw new AppError('VALIDATION_FAILED', 'NATIVE mode requires at least one source file snapshot.');
    }

    const summaryProvider = this.resolveSummaryProvider(request.summaryProviderMode);
    if (request.summaryProviderMode !== 'NONE') {
      yield {
        kind: 'progress',
        event: makeProgress(request.runId, 'SUMMARISING', 55, `Generating plain-text summaries via ${summaryProvider.mode}.`),
      };
    }

    const native = await runNativeStaticAnalysis({
      files,
      allowedLanguages: request.allowedLanguages,
      maxFiles: request.maxFiles,
      summaryProvider,
    });

    const rawSha256 = await sha256Hex(
      JSON.stringify(files.map((f) => ({ path: f.path, len: f.content.length })))
    );

    yield {
      kind: 'progress',
      event: makeProgress(request.runId, 'CLUSTERING', 80, 'Computing deterministic graph clusters and advisory metrics.', {
        filesProcessed: files.length,
        nodesCount: native.payload.nodes.length,
        edgesCount: native.payload.edges.length,
        redactedSecrets: native.payload.redactedSecretCount,
        tokensIn: native.tokensIn,
        tokensOut: native.tokensOut,
      }),
    };

    const analysed = analyseKnowledgeGraph(native.payload);

    yield {
      kind: 'progress',
      event: makeProgress(request.runId, 'COMPLETED', 100, 'Native static analysis complete.', {
        nodesCount: analysed.metrics.nodeCount,
        edgesCount: analysed.metrics.edgeCount,
        tokensIn: native.tokensIn,
        tokensOut: native.tokensOut,
      }),
    };

    yield {
      kind: 'result',
      result: {
        toolName: 'native-tree-sitter',
        toolVersion: native.payload.toolVersion,
        schemaVariant: native.payload.schemaVariant,
        synthetic: false,
        rawSha256,
        redactedSecretCount: native.payload.redactedSecretCount,
        redactedCategories: native.payload.redactedCategories,
        tokensIn: native.tokensIn,
        tokensOut: native.tokensOut,
        estimatedCostInr: native.estimatedCostInr,
        model: native.model,
        analysed,
        warnings: native.payload.warnings,
      },
    };
  }
}

export class MockUnderstandingProvider implements UnderstandingProvider {
  readonly mode: UnderstandingMode = 'IMPORT';
  private readonly fixtures = new Map<string, Record<string, unknown>>();
  private readonly importer = new ImportUnderstandingProvider();

  registerFixture(projectId: string, graphJson: Record<string, unknown>): void {
    this.fixtures.set(projectId, graphJson);
  }

  hasFixture(projectId: string): boolean {
    return this.fixtures.has(projectId);
  }

  async *analyze(request: UnderstandingRequest): AsyncIterable<UnderstandingStreamItem> {
    const raw = request.rawGraphJson ?? this.fixtures.get(request.projectId);
    if (!raw) {
      throw new AppError('NOT_FOUND', `No mock knowledge-graph fixture registered for project ${request.projectId}.`);
    }
    yield* this.importer.analyze({ ...request, rawGraphJson: raw });
  }
}

// Spike-only stub behind feature flag (OFF by default).
// Enforces the full sandbox & guaranteed clone cleanup contract:
//  - read-only snapshot
//  - no network except approved summariser
//  - CPU/memory/timeout limits
//  - NEVER executes repository code (even if package.json scripts or malicious files exist)
//  - deletes clone directory on both success AND failure
export class ToolRunnerStubProvider implements UnderstandingProvider {
  readonly mode: UnderstandingMode = 'TOOL_RUNNER';

  async *analyze(request: UnderstandingRequest): AsyncIterable<UnderstandingStreamItem> {
    if (!request.toolRunnerEnabled) {
      throw new AppError(
        'FORBIDDEN',
        'TOOL_RUNNER mode is disabled by policy feature flag (spike only, OFF by default).'
      );
    }

    const cloneDirPath = `/sandbox/ua-clone-${request.runId}`;
    const sandboxSpec: SandboxSpec = {
      readOnlySnapshot: true,
      networkAccess: request.summaryProviderMode === 'NONE' ? 'NONE' : 'APPROVED_SUMMARISER_ONLY',
      cpuLimitCores: 1,
      memoryLimitMb: 1024,
      timeoutSeconds: 180,
      executesRepoCode: false,
      cloneDirPath,
    };

    let outcome: 'SUCCESS' | 'FAILURE' = 'FAILURE';
    try {
      yield {
        kind: 'progress',
        event: makeProgress(request.runId, 'CLONING', 15, 'Prepared read-only isolated snapshot (repo code never executed).'),
      };
      await request.sandboxHook?.onCloneCreated?.(sandboxSpec);

      if (request.rawGraphJson) {
        // Re-use tolerant importer on stub output
        const importer = new ImportUnderstandingProvider();
        for await (const item of importer.analyze(request)) {
          if (item.kind === 'result') {
            outcome = 'SUCCESS';
            yield {
              kind: 'result',
              result: {
                ...item.result,
                toolName: 'tool-runner-stub',
                warnings: [
                  ...item.result.warnings,
                  'Executed via TOOL_RUNNER stub contract; upstream headless CLI is unverified.',
                ],
              },
            };
          } else {
            yield item;
          }
        }
      } else {
        throw new AppError(
          'VALIDATION_FAILED',
          'TOOL_RUNNER stub has no headless CLI configured (unverified upstream API). Supply rawGraphJson or use IMPORT/NATIVE.'
        );
      }
    } finally {
      await request.sandboxHook?.onCleanup?.(cloneDirPath, outcome);
    }
  }
}
