// Tolerant, versioned importer for Understand-Anything knowledge-graph.json artifacts.
// Accepts unknown fields, normalises aliases (e.g. filePath -> path, links/relationships -> edges),
// enforces byte & node limits, rejects path traversal, runs secret redaction, and ensures plain text.

import { z } from 'zod';
import { AppError } from '../errors';
import {
  DomainGraph,
  GraphCluster,
  GraphEdge,
  GraphEdgeKind,
  GraphLayer,
  GraphNode,
  GraphNodeKind,
  TourStep,
} from '../types';
import { redactSecretsInText, toSafePlainText } from './secretScanner';

export const DEFAULT_MAX_ARTIFACT_BYTES = 25 * 1024 * 1024; // 25 MB
export const DEFAULT_MAX_NODES = 100_000;

export const ALLOWED_GRAPH_PATHS = [
  '.ua/knowledge-graph.json',
  '.understand-anything/knowledge-graph.json',
] as const;

// Loose passthrough zod schema: tolerates unknown fields and variant key aliases.
const RawRecordSchema = z.object({}).passthrough();

const RawGraphEnvelopeSchema = z
  .object({
    toolVersion: z.string().optional(),
    version: z.string().optional(),
    schemaVersion: z.string().optional(),
    schemaVariant: z.string().optional(),
    synthetic: z.boolean().optional(),
    nodes: z.array(RawRecordSchema).optional(),
    entities: z.array(RawRecordSchema).optional(),
    edges: z.array(RawRecordSchema).optional(),
    links: z.array(RawRecordSchema).optional(),
    relationships: z.array(RawRecordSchema).optional(),
    layers: z.array(RawRecordSchema).optional(),
    clusters: z.array(RawRecordSchema).optional(),
    communities: z.array(RawRecordSchema).optional(),
    tour: z.array(RawRecordSchema).optional(),
    guidedTour: z.array(RawRecordSchema).optional(),
    domain: RawRecordSchema.optional(),
    domainGraph: RawRecordSchema.optional(),
    metadata: RawRecordSchema.optional(),
  })
  .passthrough();

export interface ImportedGraphPayload {
  toolVersion: string;
  schemaVariant: string;
  synthetic: boolean;
  nodes: GraphNode[];
  edges: GraphEdge[];
  layers: GraphLayer[];
  clusters: GraphCluster[];
  tour: TourStep[];
  domain: DomainGraph;
  redactedSecretCount: number;
  redactedCategories: string[];
  warnings: string[];
}

export function validateSafeRepoPath(rawPath: string | undefined): string | undefined {
  if (rawPath === undefined || rawPath === null || rawPath === '') return undefined;
  const p = String(rawPath).trim();
  if (!p) return undefined;
  // Reject absolute paths, drive letters, backslashes with traversal, null bytes, and `..` segments
  if (p.includes('\0')) {
    throw new AppError('VALIDATION_FAILED', 'Invalid path containing null byte rejected.');
  }
  const normalizedSeparators = p.replace(/\\/g, '/');
  if (
    normalizedSeparators.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalizedSeparators) ||
    normalizedSeparators.startsWith('~')
  ) {
    throw new AppError('VALIDATION_FAILED', `Absolute path rejected for security: "${p.slice(0, 80)}"`);
  }
  const segments = normalizedSeparators.split('/');
  if (segments.some((seg) => seg === '..')) {
    throw new AppError('VALIDATION_FAILED', `Path traversal segment ("..") rejected: "${p.slice(0, 80)}"`);
  }
  return segments.filter((s) => s !== '.' && s !== '').join('/');
}

function normaliseNodeKind(raw: unknown): { kind: GraphNodeKind; sourceType?: string } {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const u = s.toUpperCase();
  if (!u) return { kind: 'OTHER' };
  const map: Record<string, GraphNodeKind> = {
    FILE: 'FILE',
    SOURCE: 'FILE',
    SOURCE_FILE: 'FILE',
    MODULE: 'MODULE',
    PACKAGE: 'MODULE',
    NAMESPACE: 'MODULE',
    CLASS: 'CLASS',
    STRUCT: 'CLASS',
    FUNCTION: 'FUNCTION',
    FUNC: 'FUNCTION',
    METHOD: 'FUNCTION',
    HANDLER: 'FUNCTION',
    INTERFACE: 'INTERFACE',
    TYPE: 'INTERFACE',
    TABLE: 'TABLE',
    MODEL: 'TABLE',
    ENTITY: 'TABLE',
    ENDPOINT: 'ENDPOINT',
    ROUTE: 'ENDPOINT',
    API: 'ENDPOINT',
    CONFIG: 'CONFIG',
    CONFIGURATION: 'CONFIG',
    TEST: 'TEST',
    SPEC: 'TEST',
    DOC: 'DOC',
    DOCUMENT: 'DOC',
    LAYER: 'LAYER',
    CLUSTER: 'CLUSTER',
    COMMUNITY: 'CLUSTER',
    FOLDER: 'FOLDER',
    DIRECTORY: 'FOLDER',
  };
  const mapped = map[u];
  if (mapped) return { kind: mapped, sourceType: s };
  return { kind: 'OTHER', sourceType: s };
}

function normaliseEdgeKind(raw: unknown): { kind: GraphEdgeKind; sourceType?: string } {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const u = s.toUpperCase();
  if (!u) return { kind: 'DEPENDS_ON' };
  const map: Record<string, GraphEdgeKind> = {
    IMPORTS: 'IMPORTS',
    IMPORT: 'IMPORTS',
    REQUIRES: 'IMPORTS',
    CALLS: 'CALLS',
    CALL: 'CALLS',
    INVOKES: 'CALLS',
    EXTENDS: 'EXTENDS',
    INHERITS: 'EXTENDS',
    IMPLEMENTS: 'IMPLEMENTS',
    QUERIES: 'QUERIES',
    READS: 'QUERIES',
    WRITES: 'QUERIES',
    EXPOSES: 'EXPOSES',
    SERVES: 'EXPOSES',
    TESTS: 'TESTS',
    COVERS: 'TESTS',
    CONTAINS: 'CONTAINS',
    DEFINES: 'CONTAINS',
    DEPENDS_ON: 'DEPENDS_ON',
    DEPENDSON: 'DEPENDS_ON',
    USES: 'DEPENDS_ON',
    RELATES_TO: 'DEPENDS_ON',
  };
  const mapped = map[u];
  if (mapped) return { kind: mapped, sourceType: s };
  return { kind: 'OTHER', sourceType: s };
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim().length > 0) return v;
  }
  return undefined;
}

function pickNumber(obj: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

function deriveFolder(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const idx = path.lastIndexOf('/');
  if (idx <= 0) return '.';
  return path.slice(0, idx);
}

function detectLanguageFromPath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const ext = path.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TypeScript',
    js: 'JavaScript',
    jsx: 'JavaScript',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    py: 'Python',
    java: 'Java',
    c: 'C',
    h: 'C',
    cpp: 'C++',
    hpp: 'C++',
    cc: 'C++',
    cs: 'C#',
    php: 'PHP',
    sql: 'SQL',
    html: 'HTML',
    htm: 'HTML',
    css: 'CSS',
    scss: 'CSS',
    json: 'JSON',
    md: 'Markdown',
  };
  return ext ? map[ext] : undefined;
}

export function importKnowledgeGraphJson(
  rawJsonOrObject: string | Record<string, unknown>,
  options?: { maxBytes?: number; maxNodes?: number }
): ImportedGraphPayload {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_ARTIFACT_BYTES;
  const maxNodes = options?.maxNodes ?? DEFAULT_MAX_NODES;

  let parsedUnknown: unknown;
  let byteLength = 0;

  if (typeof rawJsonOrObject === 'string') {
    byteLength = new TextEncoder().encode(rawJsonOrObject).byteLength;
    if (byteLength > maxBytes) {
      throw new AppError(
        'VALIDATION_FAILED',
        `Graph artifact exceeds max allowed size (${byteLength} bytes > ${maxBytes} bytes).`
      );
    }
    try {
      parsedUnknown = JSON.parse(rawJsonOrObject);
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Malformed JSON in knowledge-graph artifact.');
    }
  } else {
    const serialized = JSON.stringify(rawJsonOrObject);
    byteLength = new TextEncoder().encode(serialized).byteLength;
    if (byteLength > maxBytes) {
      throw new AppError(
        'VALIDATION_FAILED',
        `Graph artifact exceeds max allowed size (${byteLength} bytes > ${maxBytes} bytes).`
      );
    }
    parsedUnknown = rawJsonOrObject;
  }

  if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    throw new AppError('VALIDATION_FAILED', 'Knowledge-graph artifact must be a JSON object.');
  }

  const envelopeRes = RawGraphEnvelopeSchema.safeParse(parsedUnknown);
  if (!envelopeRes.success) {
    throw new AppError(
      'VALIDATION_FAILED',
      `Malformed knowledge-graph schema: ${envelopeRes.error.issues[0]?.message ?? 'invalid structure'}`
    );
  }
  const env = envelopeRes.data;
  const rawNodes = env.nodes ?? env.entities;
  if (!Array.isArray(rawNodes)) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Knowledge-graph artifact is missing a valid "nodes" (or "entities") array.'
    );
  }
  if (rawNodes.length === 0) {
    throw new AppError('VALIDATION_FAILED', 'Knowledge-graph artifact contains zero nodes.');
  }
  if (rawNodes.length > maxNodes) {
    throw new AppError(
      'VALIDATION_FAILED',
      `Knowledge-graph exceeds max node limit (${rawNodes.length} > ${maxNodes}).`
    );
  }

  const rawEdges = env.edges ?? env.links ?? env.relationships ?? [];
  const rawLayers = env.layers ?? [];
  const rawClusters = env.clusters ?? env.communities ?? [];
  const rawTour = env.tour ?? env.guidedTour ?? [];
  const rawDomain = (env.domain ?? env.domainGraph ?? {}) as Record<string, unknown>;
  const metadata = (env.metadata ?? {}) as Record<string, unknown>;

  let redactedSecretCount = 0;
  const redactedCats = new Set<string>();
  const warnings: string[] = [];

  const scrubText = (input: string | undefined, maxLen = 1200): string | undefined => {
    if (!input) return undefined;
    const scanned = redactSecretsInText(input);
    if (scanned.redactionCount > 0) {
      redactedSecretCount += scanned.redactionCount;
      scanned.categories.forEach((c) => redactedCats.add(c));
    }
    return toSafePlainText(scanned.sanitised, maxLen);
  };

  const schemaVariant = env.links
    ? 'links-alias'
    : env.relationships
      ? 'relationships-alias'
      : env.entities
        ? 'entities-alias'
        : env.schemaVariant ?? 'standard-v1';

  const toolVersion =
    env.toolVersion ??
    env.version ??
    env.schemaVersion ??
    (typeof metadata.toolVersion === 'string' ? metadata.toolVersion : undefined) ??
    'unverified-import';

  // Normalise nodes
  const nodesMap = new Map<string, GraphNode>();
  for (let i = 0; i < rawNodes.length; i++) {
    const rn = rawNodes[i] as Record<string, unknown>;
    const id = pickString(rn, ['id', 'key', 'uid', 'nodeId']);
    if (!id) {
      throw new AppError(
        'VALIDATION_FAILED',
        `Malformed node at index ${i}: missing required "id" string.`
      );
    }
    const rawPath = pickString(rn, ['path', 'filePath', 'file', 'filepath', 'location']);
    const safePath = validateSafeRepoPath(rawPath);
    const nameRaw = pickString(rn, ['name', 'label', 'title']) ?? safePath?.split('/').pop() ?? id;
    const name = scrubText(nameRaw, 200) ?? id;
    const { kind, sourceType } = normaliseNodeKind(rn.kind ?? rn.type ?? rn.nodeType);
    const summaryRaw = pickString(rn, ['summary', 'description', 'doc', 'docstring']);
    const summary = scrubText(summaryRaw, 1000);
    const folder = safePath ? deriveFolder(safePath) : validateSafeRepoPath(pickString(rn, ['folder', 'dir']));
    const language = pickString(rn, ['language', 'lang']) ?? detectLanguageFromPath(safePath);
    const layerId = pickString(rn, ['layerId', 'layer']);
    const clusterId = pickString(rn, ['clusterId', 'cluster', 'community']);
    const tags = Array.isArray(rn.tags)
      ? rn.tags.filter((t): t is string => typeof t === 'string').map((t) => scrubText(t, 60) ?? '').filter(Boolean)
      : undefined;

    if (nodesMap.has(id)) {
      warnings.push(`Duplicate node id "${id}" skipped.`);
      continue;
    }

    nodesMap.set(id, {
      id,
      kind,
      sourceType,
      name,
      path: safePath,
      folder,
      language,
      layerId,
      layerInferred: Boolean(!layerId),
      clusterId,
      summary,
      tags,
      complexity: pickNumber(rn, ['complexity', 'cyclomatic']),
      loc: pickNumber(rn, ['loc', 'lines', 'lineCount']),
      docPresent: typeof rn.docPresent === 'boolean' ? rn.docPresent : Boolean(summary && summary.length > 5),
    });
  }

  // Normalise edges (skip dangling edges with warning, never crash)
  const edges: GraphEdge[] = [];
  const edgeKeys = new Set<string>();
  for (let i = 0; i < rawEdges.length; i++) {
    const re = rawEdges[i] as Record<string, unknown>;
    const from = pickString(re, ['from', 'source', 'src', 'fromId']);
    const to = pickString(re, ['to', 'target', 'dst', 'toId']);
    if (!from || !to) {
      throw new AppError(
        'VALIDATION_FAILED',
        `Malformed edge at index ${i}: missing "from"/"source" or "to"/"target".`
      );
    }
    if (!nodesMap.has(from) || !nodesMap.has(to)) {
      warnings.push(`Dangling edge ${from} -> ${to} ignored.`);
      continue;
    }
    if (from === to) continue;
    const { kind, sourceType } = normaliseEdgeKind(re.kind ?? re.type ?? re.relation ?? re.edgeType);
    const weight = Math.max(1, pickNumber(re, ['weight', 'count']) ?? 1);
    const dedupKey = `${from}|${to}|${kind}`;
    if (edgeKeys.has(dedupKey)) continue;
    edgeKeys.add(dedupKey);
    edges.push({
      id: pickString(re, ['id']) ?? `e_${edges.length + 1}_${from}_${to}`,
      from,
      to,
      kind,
      sourceType,
      weight,
    });
  }

  // Normalise source layers (if provided)
  const layers: GraphLayer[] = rawLayers
    .map((rl, idx) => {
      const obj = rl as Record<string, unknown>;
      const name = scrubText(pickString(obj, ['name', 'label', 'id']) ?? `Layer ${idx + 1}`, 100) ?? `Layer ${idx + 1}`;
      const id = pickString(obj, ['id']) ?? name.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      return {
        id,
        name,
        inferred: false,
        nodeCount: 0,
        order: pickNumber(obj, ['order']) ?? idx,
        description: scrubText(pickString(obj, ['description', 'summary']), 400),
      };
    })
    .filter((l, idx, arr) => arr.findIndex((x) => x.id === l.id) === idx);

  // Normalise source clusters (if provided)
  const clusters: GraphCluster[] = rawClusters
    .map((rc, idx) => {
      const obj = rc as Record<string, unknown>;
      const id = pickString(obj, ['id']) ?? `cluster_${idx + 1}`;
      const name = scrubText(pickString(obj, ['name', 'label']) ?? id, 120) ?? id;
      return {
        id,
        name,
        method: 'SOURCE' as const,
        nodeCount: 0,
        cohesion: 0,
        coupling: 0,
        topIdentifiers: [],
      };
    })
    .filter((c, idx, arr) => arr.findIndex((x) => x.id === c.id) === idx);

  // Normalise tour steps (plain text only)
  const tour: TourStep[] = rawTour
    .map((rt, idx): TourStep | null => {
      const obj = rt as Record<string, unknown>;
      const nodeId = pickString(obj, ['nodeId', 'targetId', 'id']);
      if (!nodeId || !nodesMap.has(nodeId)) return null;
      return {
        order: pickNumber(obj, ['order', 'step']) ?? idx + 1,
        title: scrubText(pickString(obj, ['title', 'label']) ?? `Step ${idx + 1}`, 160) ?? `Step ${idx + 1}`,
        nodeId,
        explanation: scrubText(pickString(obj, ['explanation', 'description', 'summary', 'note']) ?? '', 600) ?? '',
        layerId: pickString(obj, ['layerId', 'layer']),
      };
    })
    .filter((t): t is TourStep => t !== null)
    .sort((a, b) => a.order - b.order);

  // Normalise domain graph
  const rawEntities = Array.isArray(rawDomain.entities) ? rawDomain.entities : [];
  const rawFlows = Array.isArray(rawDomain.flows) ? rawDomain.flows : [];
  const domain: DomainGraph = {
    entities: rawEntities
      .map((en, idx) => {
        const obj = en as Record<string, unknown>;
        const name = scrubText(pickString(obj, ['name', 'label']) ?? `Entity ${idx + 1}`, 120) ?? `Entity ${idx + 1}`;
        const nodeIds = Array.isArray(obj.nodeIds)
          ? obj.nodeIds.filter((x): x is string => typeof x === 'string' && nodesMap.has(x))
          : [];
        return {
          id: pickString(obj, ['id']) ?? `dom_e_${idx + 1}`,
          name,
          kind: scrubText(pickString(obj, ['kind', 'type']) ?? 'ENTITY', 60) ?? 'ENTITY',
          summary: scrubText(pickString(obj, ['summary', 'description']), 400),
          nodeIds,
        };
      }),
    flows: rawFlows
      .map((fl, idx) => {
        const obj = fl as Record<string, unknown>;
        const name = scrubText(pickString(obj, ['name', 'label']) ?? `Flow ${idx + 1}`, 120) ?? `Flow ${idx + 1}`;
        const steps = Array.isArray(obj.steps)
          ? obj.steps.filter((x): x is string => typeof x === 'string').map((s) => scrubText(s, 200) ?? '').filter(Boolean)
          : [];
        return {
          id: pickString(obj, ['id']) ?? `dom_f_${idx + 1}`,
          name,
          steps,
          summary: scrubText(pickString(obj, ['summary', 'description']), 400),
        };
      }),
  };

  return {
    toolVersion,
    schemaVariant,
    synthetic: Boolean(env.synthetic ?? metadata.synthetic ?? false),
    nodes: Array.from(nodesMap.values()),
    edges,
    layers,
    clusters,
    tour,
    domain,
    redactedSecretCount,
    redactedCategories: Array.from(redactedCats),
    warnings,
  };
}
