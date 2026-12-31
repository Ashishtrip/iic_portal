// Pure deterministic graph analytics, clustering, metrics, layout hints,
// aggregation, search, shortest path, impact analysis, diff, trend, and exporters.
// Signals only — NEVER computes student grades or rankings.

import Graph from 'graphology';
import louvain from 'graphology-communities-louvain';
import pagerank from 'graphology-metrics/centrality/pagerank.js';
import betweenness from 'graphology-metrics/centrality/betweenness.js';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import {
  DomainGraph,
  GraphAggregationLevel,
  GraphArtifact,
  GraphCluster,
  GraphDiff,
  GraphEdge,
  GraphEdgeKind,
  GraphLayer,
  GraphLayoutHint,
  GraphNode,
  GraphNodeKind,
  GraphViewResponse,
  LayerViolationFinding,
  RunMetrics,
  TourStep,
  UnderstandingRun,
  UnderstandingTrendPoint,
} from '../types';
import { ImportedGraphPayload } from './importer';

export const ADVISORY_DISCLAIMER =
  'Architecture metrics are advisory learning signals, not grades, scores, or assessments of student quality.';

const LAYER_ORDER: Record<string, number> = {
  UI: 0,
  API: 1,
  SERVICE: 2,
  DATA: 3,
  UTILITY: 4,
  OTHER: 5,
};

// Advisory disallowed layer dependency directions
const DISALLOWED_LAYER_PAIRS: ReadonlySet<string> = new Set([
  'DATA->UI',
  'DATA->API',
  'UTILITY->UI',
  'UTILITY->API',
  'UTILITY->SERVICE',
]);

export function inferLayerForNode(node: GraphNode): string {
  const path = (node.path ?? '').toLowerCase();
  const name = node.name.toLowerCase();
  if (node.kind === 'ENDPOINT' || /(routes|controllers|api|handlers|endpoints)/.test(path)) return 'API';
  if (node.kind === 'TABLE' || /(models|db|database|migrations|repositories|schema|sql)/.test(path)) return 'DATA';
  if (/(pages|components|views|screens|ui)/.test(path) || path.endsWith('.tsx') || path.endsWith('.jsx') || path.endsWith('.css') || path.endsWith('.html')) {
    return 'UI';
  }
  if (/(services|domain|core|usecases|engines)/.test(path) || name.endsWith('service')) return 'SERVICE';
  if (/(utils|helpers|lib|common|shared|config)/.test(path) || node.kind === 'CONFIG') return 'UTILITY';
  return 'OTHER';
}

// Tarjan's Strongly Connected Components (deterministic over sorted node ids)
export function detectStronglyConnectedComponents(
  nodeIds: string[],
  adj: Map<string, string[]>
): string[][] {
  const sorted = [...nodeIds].sort();
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    const neighbors = (adj.get(v) ?? []).slice().sort();
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) {
        cycles.push(comp.sort());
      }
    }
  };

  for (const id of sorted) {
    if (!indices.has(id)) {
      strongConnect(id);
    }
  }
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

// Compute longest dependency path depth on the condensed SCC DAG
function computeMaxDependencyDepth(
  nodeIds: string[],
  adj: Map<string, string[]>,
  cycles: string[][]
): number {
  if (nodeIds.length === 0) return 0;
  const compOf = new Map<string, string>();
  for (const id of nodeIds) compOf.set(id, id);
  for (const c of cycles) {
    const rep = c[0];
    for (const id of c) compOf.set(id, rep);
  }

  const dagNodes = Array.from(new Set(compOf.values())).sort();
  const dagAdj = new Map<string, Set<string>>();
  for (const n of dagNodes) dagAdj.set(n, new Set());
  for (const u of nodeIds) {
    const cu = compOf.get(u)!;
    for (const v of adj.get(u) ?? []) {
      const cv = compOf.get(v)!;
      if (cu !== cv) dagAdj.get(cu)!.add(cv);
    }
  }

  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const dfs = (u: string): number => {
    if (memo.has(u)) return memo.get(u)!;
    if (visiting.has(u)) return 0;
    visiting.add(u);
    let best = 0;
    for (const v of dagAdj.get(u) ?? []) {
      best = Math.max(best, 1 + dfs(v));
    }
    visiting.delete(u);
    memo.set(u, best);
    return best;
  };

  let maxDepth = 0;
  for (const n of dagNodes) maxDepth = Math.max(maxDepth, dfs(n));
  return maxDepth;
}

function computeDeterministicLayout(
  nodes: Array<{ id: string }>,
  edges: Array<{ from: string; to: string; weight?: number }>
): GraphLayoutHint[] {
  const sorted = [...nodes].sort((a, b) => a.id.localeCompare(b.id));
  if (sorted.length === 0) return [];
  if (sorted.length === 1) return [{ nodeId: sorted[0].id, x: 0, y: 0 }];

  const g = new Graph({ type: 'undirected', multi: false, allowSelfLoops: false });
  sorted.forEach((n, idx) => {
    const angle = (2 * Math.PI * idx) / sorted.length;
    const radius = 10 + Math.sqrt(sorted.length) * 5;
    g.addNode(n.id, {
      x: Number((Math.cos(angle) * radius).toFixed(4)),
      y: Number((Math.sin(angle) * radius).toFixed(4)),
    });
  });

  const sortedEdges = [...edges].sort((a, b) => `${a.from}:${a.to}`.localeCompare(`${b.from}:${b.to}`));
  for (const e of sortedEdges) {
    if (e.from !== e.to && g.hasNode(e.from) && g.hasNode(e.to) && !g.hasEdge(e.from, e.to)) {
      g.addEdge(e.from, e.to, { weight: e.weight ?? 1 });
    }
  }

  // Only run ForceAtlas2 if graph is reasonably sized; cap iterations for speed & determinism
  if (g.order <= 1200 && g.size > 0) {
    try {
      const iterations = g.order <= 200 ? 40 : 15;
      forceAtlas2.assign(g, {
        iterations,
        settings: {
          gravity: 1,
          scalingRatio: 4,
          barnesHutOptimize: g.order > 100,
        },
      });
    } catch {
      // Retain deterministic circular positions on fallback
    }
  }

  return sorted.map((n) => {
    const attrs = g.getNodeAttributes(n.id) as { x: number; y: number };
    return {
      nodeId: n.id,
      x: Number((Number.isFinite(attrs.x) ? attrs.x : 0).toFixed(2)),
      y: Number((Number.isFinite(attrs.y) ? attrs.y : 0).toFixed(2)),
    };
  });
}

function labelCluster(members: GraphNode[], fallbackIdx: number): string {
  const folderCounts = new Map<string, number>();
  const layerCounts = new Map<string, number>();
  for (const m of members) {
    if (m.folder && m.folder !== '.') {
      const seg = m.folder.split('/').pop() ?? m.folder;
      folderCounts.set(seg, (folderCounts.get(seg) ?? 0) + 1);
    }
    if (m.layerId) {
      layerCounts.set(m.layerId, (layerCounts.get(m.layerId) ?? 0) + 1);
    }
  }
  const topFolder = Array.from(folderCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const topLayer = Array.from(layerCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  if (topFolder && topLayer) return `${topFolder} (${topLayer})`;
  if (topFolder) return topFolder;
  if (topLayer) return `${topLayer} Group ${fallbackIdx + 1}`;
  return `Cluster ${fallbackIdx + 1}`;
}

export interface AnalysedGraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  layers: GraphLayer[];
  clusters: GraphCluster[];
  tour: TourStep[];
  domain: DomainGraph;
  metrics: RunMetrics;
  layouts: Partial<Record<GraphAggregationLevel, GraphLayoutHint[]>>;
}

export function analyseKnowledgeGraph(payload: ImportedGraphPayload): AnalysedGraphResult {
  // Deterministic ordering
  const nodes: GraphNode[] = [...payload.nodes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((n) => ({ ...n }));
  const edges: GraphEdge[] = [...payload.edges]
    .sort((a, b) => `${a.from}:${a.to}:${a.kind}`.localeCompare(`${b.from}:${b.to}:${b.kind}`))
    .map((e) => ({ ...e }));

  const nodeMap = new Map<string, GraphNode>();
  for (const n of nodes) nodeMap.set(n.id, n);

  // 1. Preserve or heuristically infer layers
  const layerMap = new Map<string, GraphLayer>();
  for (const l of payload.layers) {
    layerMap.set(l.id, { ...l, nodeCount: 0 });
  }
  for (const n of nodes) {
    if (!n.layerId) {
      const inferred = inferLayerForNode(n);
      n.layerId = inferred;
      n.layerInferred = true;
      if (!layerMap.has(inferred)) {
        layerMap.set(inferred, {
          id: inferred,
          name: inferred,
          inferred: true,
          nodeCount: 0,
          order: LAYER_ORDER[inferred] ?? 99,
        });
      }
    } else if (!layerMap.has(n.layerId)) {
      layerMap.set(n.layerId, {
        id: n.layerId,
        name: n.layerId,
        inferred: Boolean(n.layerInferred),
        nodeCount: 0,
        order: LAYER_ORDER[n.layerId.toUpperCase()] ?? 50,
      });
    }
    layerMap.get(n.layerId)!.nodeCount += 1;
  }

  // 2. Build directed & undirected graphology graphs
  const dirGraph = new Graph({ type: 'directed', multi: false, allowSelfLoops: false });
  const undirGraph = new Graph({ type: 'undirected', multi: false, allowSelfLoops: false });
  const adj = new Map<string, string[]>();
  const fanIn = new Map<string, number>();
  const fanOut = new Map<string, number>();

  for (const n of nodes) {
    dirGraph.addNode(n.id);
    undirGraph.addNode(n.id);
    adj.set(n.id, []);
    fanIn.set(n.id, 0);
    fanOut.set(n.id, 0);
  }
  for (const e of edges) {
    if (e.from === e.to) continue;
    adj.get(e.from)!.push(e.to);
    fanOut.set(e.from, (fanOut.get(e.from) ?? 0) + 1);
    fanIn.set(e.to, (fanIn.get(e.to) ?? 0) + 1);
    if (!dirGraph.hasEdge(e.from, e.to)) {
      dirGraph.addEdge(e.from, e.to, { weight: e.weight });
    }
    if (!undirGraph.hasEdge(e.from, e.to)) {
      undirGraph.addEdge(e.from, e.to, { weight: e.weight });
    }
  }

  // 3. Clustering: preserve SOURCE clusters if provided; else Louvain; fallback FOLDER if sparse
  const clustersMap = new Map<string, GraphCluster>();
  const hasSourceClusters = payload.clusters.length > 0 && nodes.some((n) => n.clusterId);
  if (hasSourceClusters) {
    for (const c of payload.clusters) {
      clustersMap.set(c.id, { ...c, method: 'SOURCE', nodeCount: 0, cohesion: 0, coupling: 0, topIdentifiers: [] });
    }
    for (const n of nodes) {
      const cid = n.clusterId ?? 'unclustered';
      n.clusterId = cid;
      if (!clustersMap.has(cid)) {
        clustersMap.set(cid, {
          id: cid,
          name: cid,
          method: 'SOURCE',
          nodeCount: 0,
          cohesion: 0,
          coupling: 0,
          topIdentifiers: [],
        });
      }
    }
  } else if (undirGraph.size >= 2) {
    // Deterministic Louvain community detection
    const communities = louvain(undirGraph, { randomWalk: false, resolution: 1.0 });
    const membersByCom = new Map<number, GraphNode[]>();
    for (const n of nodes) {
      const comId = communities[n.id] ?? 0;
      const cid = `louvain_${comId}`;
      n.clusterId = cid;
      if (!membersByCom.has(comId)) membersByCom.set(comId, []);
      membersByCom.get(comId)!.push(n);
    }
    Array.from(membersByCom.entries())
      .sort((a, b) => a[0] - b[0])
      .forEach(([comId, members], idx) => {
        const cid = `louvain_${comId}`;
        clustersMap.set(cid, {
          id: cid,
          name: labelCluster(members, idx),
          method: 'LOUVAIN',
          nodeCount: members.length,
          cohesion: 0,
          coupling: 0,
          topIdentifiers: [],
        });
      });
  } else {
    // Folder fallback for sparse graphs
    for (const n of nodes) {
      const folderName = n.folder && n.folder !== '.' ? n.folder : 'root';
      const cid = `folder_${folderName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
      n.clusterId = cid;
      if (!clustersMap.has(cid)) {
        clustersMap.set(cid, {
          id: cid,
          name: folderName,
          method: 'FOLDER',
          nodeCount: 0,
          cohesion: 0,
          coupling: 0,
          topIdentifiers: [],
        });
      }
    }
  }

  // 4. Cycles (Tarjan SCC), orphans, depth, PageRank, conditional betweenness
  const nodeIds = nodes.map((n) => n.id);
  const cycles = detectStronglyConnectedComponents(nodeIds, adj);
  const cycleNodeSet = new Set<string>();
  const cycleCompOf = new Map<string, number>();
  cycles.forEach((comp, idx) => {
    for (const id of comp) {
      cycleNodeSet.add(id);
      cycleCompOf.set(id, idx);
    }
  });

  const orphanIds = nodes
    .filter((n) => (fanIn.get(n.id) ?? 0) === 0 && (fanOut.get(n.id) ?? 0) === 0)
    .map((n) => n.id)
    .sort();
  const orphanSet = new Set(orphanIds);

  const maxDependencyDepth = computeMaxDependencyDepth(nodeIds, adj, cycles);

  const prScores: Record<string, number> =
    dirGraph.order > 0
      ? pagerank(dirGraph, {
          alpha: 0.85,
          maxIterations: 50,
          tolerance: 1e-6,
          getEdgeWeight: (_edge, attr) => (typeof attr?.weight === 'number' ? attr.weight : 1),
        })
      : {};

  // Only compute betweenness centrality under threshold (O(V*E))
  const betweenScores: Record<string, number> =
    dirGraph.order > 0 && dirGraph.order <= 250
      ? betweenness(dirGraph, { normalized: true })
      : {};

  // Attach metrics to nodes
  for (const n of nodes) {
    n.metrics = {
      fanIn: fanIn.get(n.id) ?? 0,
      fanOut: fanOut.get(n.id) ?? 0,
      pageRank: Number((prScores[n.id] ?? 0).toFixed(5)),
      betweenness: betweenScores[n.id] !== undefined ? Number(betweenScores[n.id].toFixed(5)) : undefined,
      inCycle: cycleNodeSet.has(n.id),
      isOrphan: orphanSet.has(n.id),
    };
  }

  // 5. Mark cycle edges & advisory layer violations
  const layerViolations: LayerViolationFinding[] = [];
  for (const e of edges) {
    const cu = cycleCompOf.get(e.from);
    const cv = cycleCompOf.get(e.to);
    e.isCycleEdge = cu !== undefined && cu === cv;
    const fromLayer = nodeMap.get(e.from)?.layerId ?? 'OTHER';
    const toLayer = nodeMap.get(e.to)?.layerId ?? 'OTHER';
    const pairKey = `${fromLayer.toUpperCase()}->${toLayer.toUpperCase()}`;
    if (DISALLOWED_LAYER_PAIRS.has(pairKey)) {
      e.isLayerViolation = true;
      layerViolations.push({
        edgeId: e.id,
        fromNodeId: e.from,
        fromName: nodeMap.get(e.from)?.name ?? e.from,
        fromLayer,
        toNodeId: e.to,
        toName: nodeMap.get(e.to)?.name ?? e.to,
        toLayer,
        reason: `Advisory: ${fromLayer} depends on ${toLayer} (${e.from} -> ${e.to}). Review layering if unintentional.`,
      });
    }
  }

  // 6. Compute cluster cohesion, coupling, dominant layer, and top identifiers
  const internalEdges = new Map<string, number>();
  const externalEdges = new Map<string, number>();
  for (const e of edges) {
    const cFrom = nodeMap.get(e.from)?.clusterId;
    const cTo = nodeMap.get(e.to)?.clusterId;
    if (!cFrom || !cTo) continue;
    if (cFrom === cTo) {
      internalEdges.set(cFrom, (internalEdges.get(cFrom) ?? 0) + 1);
    } else {
      externalEdges.set(cFrom, (externalEdges.get(cFrom) ?? 0) + 1);
      externalEdges.set(cTo, (externalEdges.get(cTo) ?? 0) + 1);
    }
  }
  const clusterMembers = new Map<string, GraphNode[]>();
  for (const n of nodes) {
    const cid = n.clusterId!;
    if (!clusterMembers.has(cid)) clusterMembers.set(cid, []);
    clusterMembers.get(cid)!.push(n);
  }
  const clusters: GraphCluster[] = Array.from(clustersMap.values())
    .map((c) => {
      const mems = clusterMembers.get(c.id) ?? [];
      const intl = internalEdges.get(c.id) ?? 0;
      const extl = externalEdges.get(c.id) ?? 0;
      const cohesion = intl + extl > 0 ? Number((intl / (intl + extl)).toFixed(3)) : 1;
      const layerCounts = new Map<string, number>();
      for (const m of mems) {
        if (m.layerId) layerCounts.set(m.layerId, (layerCounts.get(m.layerId) ?? 0) + 1);
      }
      const dominantLayer = Array.from(layerCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
      const topIdentifiers = [...mems]
        .sort((a, b) => (b.metrics?.pageRank ?? 0) - (a.metrics?.pageRank ?? 0) || a.name.localeCompare(b.name))
        .slice(0, 5)
        .map((m) => m.name);
      return {
        ...c,
        nodeCount: mems.length,
        dominantLayer,
        cohesion,
        coupling: extl,
        topIdentifiers,
      };
    })
    .filter((c) => c.nodeCount > 0)
    .sort((a, b) => b.nodeCount - a.nodeCount || a.id.localeCompare(b.id));

  const layers: GraphLayer[] = Array.from(layerMap.values())
    .filter((l) => l.nodeCount > 0)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

  // 7. Build summary metrics
  const languages: Record<string, number> = {};
  const layersDistribution: Record<string, number> = {};
  let docCount = 0;
  let fileCount = 0;
  let symbolCount = 0;
  for (const n of nodes) {
    if (n.language) languages[n.language] = (languages[n.language] ?? 0) + 1;
    if (n.layerId) layersDistribution[n.layerId] = (layersDistribution[n.layerId] ?? 0) + 1;
    if (n.docPresent || (n.summary && n.summary.length > 5)) docCount += 1;
    if (n.kind === 'FILE' || n.kind === 'MODULE' || n.kind === 'CONFIG' || n.kind === 'TEST') fileCount += 1;
    else symbolCount += 1;
  }

  const topCentralNodes = [...nodes]
    .sort((a, b) => (b.metrics?.pageRank ?? 0) - (a.metrics?.pageRank ?? 0) || a.id.localeCompare(b.id))
    .slice(0, 10)
    .map((n) => ({
      id: n.id,
      name: n.name,
      path: n.path,
      pageRank: n.metrics?.pageRank ?? 0,
      fanIn: n.metrics?.fanIn ?? 0,
      fanOut: n.metrics?.fanOut ?? 0,
    }));

  const totalFanIn = nodes.reduce((s, n) => s + (n.metrics?.fanIn ?? 0), 0);
  const totalFanOut = nodes.reduce((s, n) => s + (n.metrics?.fanOut ?? 0), 0);

  const metrics: RunMetrics = {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    fileCount,
    symbolCount,
    layerCount: layers.length,
    clusterCount: clusters.length,
    cycleCount: cycles.length,
    cyclesSample: cycles.slice(0, 10),
    orphanCount: orphanIds.length,
    orphanSample: orphanIds.slice(0, 15),
    maxDependencyDepth,
    avgFanIn: nodes.length > 0 ? Number((totalFanIn / nodes.length).toFixed(2)) : 0,
    avgFanOut: nodes.length > 0 ? Number((totalFanOut / nodes.length).toFixed(2)) : 0,
    documentationRatio: nodes.length > 0 ? Number((docCount / nodes.length).toFixed(3)) : 0,
    layerViolationCount: layerViolations.length,
    layerViolations: layerViolations.slice(0, 50),
    languages,
    layersDistribution,
    topCentralNodes,
    advisoryDisclaimer: ADVISORY_DISCLAIMER,
  };

  // 8. Generate fallback guided tour if source has none
  const tour: TourStep[] =
    payload.tour.length > 0
      ? payload.tour
      : topCentralNodes.slice(0, 5).map((tn, idx) => {
          const full = nodeMap.get(tn.id)!;
          return {
            order: idx + 1,
            title: `${full.name} (${full.layerId ?? full.kind})`,
            nodeId: full.id,
            layerId: full.layerId,
            explanation:
              full.summary ||
              `Central ${full.kind.toLowerCase()} with ${tn.fanIn} incoming and ${tn.fanOut} outgoing connections.`,
          };
        });

  // 9. Deterministic layout hints for top-level aggregations + FILE level (capped)
  const layouts: Partial<Record<GraphAggregationLevel, GraphLayoutHint[]>> = {
    LAYER: computeDeterministicLayout(layers, []),
    CLUSTER: computeDeterministicLayout(clusters, []),
    FILE: computeDeterministicLayout(nodes.slice(0, 800), edges),
  };

  return {
    nodes,
    edges,
    layers,
    clusters,
    tour,
    domain: payload.domain,
    metrics,
    layouts,
  };
}

// ============================================================================
// Aggregation, Filtering, Neighborhood Slicing & Truncation
// ============================================================================

export function buildAggregatedGraphView(
  artifact: GraphArtifact,
  options?: {
    level?: GraphAggregationLevel;
    focus?: string;
    depth?: number;
    layers?: string[];
    clusters?: string[];
    kinds?: GraphNodeKind[];
    edgeKinds?: GraphEdgeKind[];
    minWeight?: number;
    q?: string;
    maxNodes?: number;
    maxEdges?: number;
  }
): GraphViewResponse {
  const level = options?.level ?? 'FILE';
  const maxNodes = options?.maxNodes ?? 1500;
  const maxEdges = options?.maxEdges ?? 6000;

  let baseNodes = artifact.nodes;
  let baseEdges = artifact.edges;

  // Apply attribute filters on underlying nodes
  if (options?.layers?.length) {
    const set = new Set(options.layers.map((l) => l.toUpperCase()));
    baseNodes = baseNodes.filter((n) => set.has((n.layerId ?? 'OTHER').toUpperCase()));
  }
  if (options?.clusters?.length) {
    const set = new Set(options.clusters);
    baseNodes = baseNodes.filter((n) => n.clusterId && set.has(n.clusterId));
  }
  if (options?.kinds?.length) {
    const set = new Set(options.kinds);
    baseNodes = baseNodes.filter((n) => set.has(n.kind));
  }
  if (options?.q?.trim()) {
    const q = options.q.trim().toLowerCase();
    baseNodes = baseNodes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        (n.path ?? '').toLowerCase().includes(q) ||
        (n.summary ?? '').toLowerCase().includes(q) ||
        (n.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  }

  // Optional focus neighborhood slicing (BFS up to depth N)
  let focusApplied: GraphViewResponse['focusApplied'] = null;
  if (options?.focus) {
    const depth = Math.max(0, Math.min(options.depth ?? 1, 5));
    const allowedIds = new Set<string>(baseNodes.map((n) => n.id));
    if (allowedIds.has(options.focus)) {
      const undir = new Map<string, Set<string>>();
      for (const id of allowedIds) undir.set(id, new Set());
      for (const e of baseEdges) {
        if (allowedIds.has(e.from) && allowedIds.has(e.to)) {
          undir.get(e.from)!.add(e.to);
          undir.get(e.to)!.add(e.from);
        }
      }
      const visited = new Set<string>([options.focus]);
      let frontier = [options.focus];
      for (let d = 0; d < depth; d++) {
        const next: string[] = [];
        for (const u of frontier) {
          for (const v of undir.get(u) ?? []) {
            if (!visited.has(v)) {
              visited.add(v);
              next.push(v);
            }
          }
        }
        frontier = next;
      }
      baseNodes = baseNodes.filter((n) => visited.has(n.id));
      focusApplied = { nodeId: options.focus, depth };
    }
  }

  const baseIdSet = new Set(baseNodes.map((n) => n.id));
  baseEdges = baseEdges.filter((e) => baseIdSet.has(e.from) && baseIdSet.has(e.to));
  if (options?.edgeKinds?.length) {
    const set = new Set(options.edgeKinds);
    baseEdges = baseEdges.filter((e) => set.has(e.kind));
  }

  let viewNodes: GraphNode[];
  let viewEdges: GraphEdge[];

  if (level === 'FILE' || level === 'SYMBOL') {
    const filtered = level === 'FILE'
      ? baseNodes.filter((n) => n.kind !== 'FUNCTION' && n.kind !== 'INTERFACE' ? true : baseNodes.length <= 50)
      : baseNodes;
    const fSet = new Set(filtered.map((n) => n.id));
    const layoutMap = new Map((artifact.layouts.FILE ?? []).map((h) => [h.nodeId, h]));
    viewNodes = filtered.map((n) => {
      const hint = layoutMap.get(n.id);
      return hint ? { ...n, x: hint.x, y: hint.y } : n;
    });
    viewEdges = baseEdges.filter((e) => fSet.has(e.from) && fSet.has(e.to));
  } else {
    // Aggregate to LAYER | CLUSTER | FOLDER
    const groupKeyOf = (n: GraphNode): { id: string; name: string; kind: GraphNodeKind } => {
      if (level === 'LAYER') {
        const id = n.layerId ?? 'OTHER';
        return { id, name: id, kind: 'LAYER' };
      }
      if (level === 'CLUSTER') {
        const id = n.clusterId ?? 'unclustered';
        const c = artifact.clusters.find((x) => x.id === id);
        return { id, name: c?.name ?? id, kind: 'CLUSTER' };
      }
      const id = n.folder && n.folder !== '.' ? n.folder : 'root';
      return { id, name: id, kind: 'FOLDER' };
    };

    const groups = new Map<string, { id: string; name: string; kind: GraphNodeKind; count: number; summary: string }>();
    const nodeToGroup = new Map<string, string>();
    for (const n of baseNodes) {
      const gk = groupKeyOf(n);
      nodeToGroup.set(n.id, gk.id);
      if (!groups.has(gk.id)) {
        groups.set(gk.id, { ...gk, count: 0, summary: '' });
      }
      groups.get(gk.id)!.count += 1;
    }

    const edgeAgg = new Map<string, { from: string; to: string; weight: number }>();
    for (const e of baseEdges) {
      const gf = nodeToGroup.get(e.from);
      const gt = nodeToGroup.get(e.to);
      if (!gf || !gt || gf === gt) continue;
      const key = `${gf}|${gt}`;
      if (!edgeAgg.has(key)) edgeAgg.set(key, { from: gf, to: gt, weight: 0 });
      edgeAgg.get(key)!.weight += e.weight;
    }

    const layoutHints = artifact.layouts[level] ?? [];
    const hintMap = new Map(layoutHints.map((h) => [h.nodeId, h]));

    viewNodes = Array.from(groups.values())
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
      .map((g) => ({
        id: g.id,
        kind: g.kind,
        name: g.name,
        summary: `${g.count} node(s)`,
        metrics: { fanIn: 0, fanOut: 0, pageRank: 0 },
        x: hintMap.get(g.id)?.x,
        y: hintMap.get(g.id)?.y,
      }));

    viewEdges = Array.from(edgeAgg.values())
      .sort((a, b) => b.weight - a.weight || `${a.from}:${a.to}`.localeCompare(`${b.from}:${b.to}`))
      .map((ea, idx) => ({
        id: `agg_e_${idx + 1}`,
        from: ea.from,
        to: ea.to,
        kind: 'DEPENDS_ON',
        weight: ea.weight,
      }));
  }

  if (options?.minWeight && options.minWeight > 1) {
    viewEdges = viewEdges.filter((e) => e.weight >= options.minWeight!);
  }

  const totalNodes = viewNodes.length;
  const totalEdges = viewEdges.length;
  const truncated = totalNodes > maxNodes || totalEdges > maxEdges;

  let finalNodes = viewNodes;
  if (totalNodes > maxNodes) {
    // Keep highest-PageRank / highest-weight nodes deterministically
    finalNodes = [...viewNodes]
      .sort((a, b) => (b.metrics?.pageRank ?? 0) - (a.metrics?.pageRank ?? 0) || a.id.localeCompare(b.id))
      .slice(0, maxNodes);
  }
  const keptSet = new Set(finalNodes.map((n) => n.id));
  let finalEdges = viewEdges.filter((e) => keptSet.has(e.from) && keptSet.has(e.to));
  if (finalEdges.length > maxEdges) {
    finalEdges = [...finalEdges]
      .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))
      .slice(0, maxEdges);
  }

  return {
    runId: artifact.runId,
    level,
    nodes: finalNodes,
    edges: finalEdges,
    totals: { nodes: totalNodes, edges: totalEdges },
    truncated,
    truncationLimit: { nodes: maxNodes, edges: maxEdges },
    layers: artifact.layers,
    clusters: artifact.clusters,
    focusApplied,
  };
}

// ============================================================================
// Search, Shortest Path & Upstream/Downstream Impact Analysis
// ============================================================================

export function searchGraphNodes(artifact: GraphArtifact, query: string, limit = 30): GraphNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return artifact.nodes.slice(0, limit);
  const scored: Array<{ node: GraphNode; score: number }> = [];
  for (const n of artifact.nodes) {
    let score = 0;
    const nameL = n.name.toLowerCase();
    const pathL = (n.path ?? '').toLowerCase();
    const sumL = (n.summary ?? '').toLowerCase();
    if (nameL === q) score += 100;
    else if (nameL.startsWith(q)) score += 60;
    else if (nameL.includes(q)) score += 35;
    if (pathL.includes(q)) score += 20;
    if (sumL.includes(q)) score += 10;
    if ((n.tags ?? []).some((t) => t.toLowerCase().includes(q))) score += 15;
    if (score > 0) {
      score += (n.metrics?.pageRank ?? 0) * 5;
      scored.push({ node: n, score });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id))
    .slice(0, limit)
    .map((s) => s.node);
}

export function findShortestDependencyPath(
  artifact: GraphArtifact,
  fromNodeId: string,
  toNodeId: string
): { found: boolean; nodeIds: string[]; edges: GraphEdge[] } {
  if (fromNodeId === toNodeId) {
    return { found: true, nodeIds: [fromNodeId], edges: [] };
  }
  const adj = new Map<string, GraphEdge[]>();
  for (const e of artifact.edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from)!.push(e);
  }

  const visited = new Set<string>([fromNodeId]);
  const parentEdge = new Map<string, GraphEdge>();
  const queue = [fromNodeId];
  while (queue.length > 0) {
    const u = queue.shift()!;
    const outEdges = (adj.get(u) ?? []).slice().sort((a, b) => a.to.localeCompare(b.to));
    for (const e of outEdges) {
      if (visited.has(e.to)) continue;
      visited.add(e.to);
      parentEdge.set(e.to, e);
      if (e.to === toNodeId) {
        const pathNodes = [toNodeId];
        const pathEdges: GraphEdge[] = [];
        let cur = toNodeId;
        while (cur !== fromNodeId) {
          const pe = parentEdge.get(cur)!;
          pathEdges.unshift(pe);
          cur = pe.from;
          pathNodes.unshift(cur);
        }
        return { found: true, nodeIds: pathNodes, edges: pathEdges };
      }
      queue.push(e.to);
    }
  }
  return { found: false, nodeIds: [], edges: [] };
}

export function computeImpactAnalysis(
  artifact: GraphArtifact,
  nodeId: string,
  depth = 2
): {
  nodeId: string;
  depth: number;
  upstream: Array<{ id: string; name: string; distance: number }>;
  downstream: Array<{ id: string; name: string; distance: number }>;
} {
  const maxDepth = Math.max(1, Math.min(depth, 5));
  const nodeMap = new Map(artifact.nodes.map((n) => [n.id, n]));
  const outAdj = new Map<string, string[]>();
  const inAdj = new Map<string, string[]>();
  for (const e of artifact.edges) {
    if (!outAdj.has(e.from)) outAdj.set(e.from, []);
    outAdj.get(e.from)!.push(e.to);
    if (!inAdj.has(e.to)) inAdj.set(e.to, []);
    inAdj.get(e.to)!.push(e.from);
  }

  const bfs = (adjMap: Map<string, string[]>) => {
    const visited = new Map<string, number>([[nodeId, 0]]);
    const queue: Array<[string, number]> = [[nodeId, 0]];
    while (queue.length > 0) {
      const [u, d] = queue.shift()!;
      if (d >= maxDepth) continue;
      for (const v of (adjMap.get(u) ?? []).slice().sort()) {
        if (!visited.has(v)) {
          visited.set(v, d + 1);
          queue.push([v, d + 1]);
        }
      }
    }
    return Array.from(visited.entries())
      .filter(([id]) => id !== nodeId)
      .map(([id, distance]) => ({ id, name: nodeMap.get(id)?.name ?? id, distance }))
      .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  };

  return {
    nodeId,
    depth: maxDepth,
    upstream: bfs(inAdj), // dependents affected if this node changes
    downstream: bfs(outAdj), // dependencies this node relies on
  };
}

// ============================================================================
// Diff & Trend
// ============================================================================

export function computeGraphDiff(
  fromArtifact: GraphArtifact,
  toArtifact: GraphArtifact,
  materialChangeNodeDeltaPct = 5
): GraphDiff {
  const fromNodes = new Map(fromArtifact.nodes.map((n) => [n.id, n]));
  const toNodes = new Map(toArtifact.nodes.map((n) => [n.id, n]));

  const addedNodes: GraphDiff['addedNodes'] = [];
  const removedNodes: GraphDiff['removedNodes'] = [];
  const changedNodes: GraphDiff['changedNodes'] = [];
  const layerMoves: GraphDiff['layerMoves'] = [];
  const clusterChanges: GraphDiff['clusterChanges'] = [];

  for (const [id, tn] of toNodes.entries()) {
    const fn = fromNodes.get(id);
    if (!fn) {
      addedNodes.push({ id, name: tn.name, kind: tn.kind, path: tn.path });
      continue;
    }
    const fields: string[] = [];
    if (fn.name !== tn.name) fields.push('name');
    if (fn.summary !== tn.summary) fields.push('summary');
    if (fn.kind !== tn.kind) fields.push('kind');
    if (fn.path !== tn.path) fields.push('path');
    if (fn.layerId !== tn.layerId) {
      fields.push('layerId');
      layerMoves.push({
        nodeId: id,
        name: tn.name,
        fromLayer: fn.layerId ?? 'OTHER',
        toLayer: tn.layerId ?? 'OTHER',
      });
    }
    if (fn.clusterId !== tn.clusterId) {
      fields.push('clusterId');
      clusterChanges.push({
        nodeId: id,
        name: tn.name,
        fromCluster: fn.clusterId ?? 'none',
        toCluster: tn.clusterId ?? 'none',
      });
    }
    if (fields.length > 0) changedNodes.push({ id, name: tn.name, fields });
  }

  for (const [id, fn] of fromNodes.entries()) {
    if (!toNodes.has(id)) {
      removedNodes.push({ id, name: fn.name, kind: fn.kind, path: fn.path });
    }
  }

  const fromEdgeKeys = new Map(fromArtifact.edges.map((e) => [`${e.from}|${e.to}|${e.kind}`, e]));
  const toEdgeKeys = new Map(toArtifact.edges.map((e) => [`${e.from}|${e.to}|${e.kind}`, e]));

  const addedEdges: GraphEdge[] = [];
  const removedEdges: GraphEdge[] = [];
  for (const [k, te] of toEdgeKeys.entries()) {
    if (!fromEdgeKeys.has(k)) addedEdges.push(te);
  }
  for (const [k, fe] of fromEdgeKeys.entries()) {
    if (!toEdgeKeys.has(k)) removedEdges.push(fe);
  }

  const baseSize = Math.max(1, fromNodes.size);
  const pctChange = ((addedNodes.length + removedNodes.length) / baseSize) * 100;
  const materialChange =
    pctChange >= materialChangeNodeDeltaPct ||
    addedEdges.length + removedEdges.length >= Math.max(3, Math.ceil(baseSize * 0.1));

  return {
    id: `${fromArtifact.runId}:${toArtifact.runId}`,
    projectId: toArtifact.projectId,
    fromRunId: fromArtifact.runId,
    toRunId: toArtifact.runId,
    computedAt: new Date().toISOString(),
    addedNodes: addedNodes.sort((a, b) => a.id.localeCompare(b.id)),
    removedNodes: removedNodes.sort((a, b) => a.id.localeCompare(b.id)),
    changedNodes: changedNodes.sort((a, b) => a.id.localeCompare(b.id)),
    addedEdgesCount: addedEdges.length,
    removedEdgesCount: removedEdges.length,
    addedEdgesSample: addedEdges.slice(0, 50).map((e) => ({ from: e.from, to: e.to, kind: e.kind })),
    removedEdgesSample: removedEdges.slice(0, 50).map((e) => ({ from: e.from, to: e.to, kind: e.kind })),
    layerMoves,
    clusterChanges,
    metricDeltas: {
      nodeCount: toArtifact.metrics.nodeCount - fromArtifact.metrics.nodeCount,
      edgeCount: toArtifact.metrics.edgeCount - fromArtifact.metrics.edgeCount,
      cycleCount: toArtifact.metrics.cycleCount - fromArtifact.metrics.cycleCount,
      orphanCount: toArtifact.metrics.orphanCount - fromArtifact.metrics.orphanCount,
      layerViolationCount: toArtifact.metrics.layerViolationCount - fromArtifact.metrics.layerViolationCount,
      documentationRatio: Number(
        (toArtifact.metrics.documentationRatio - fromArtifact.metrics.documentationRatio).toFixed(3)
      ),
    },
    materialChange,
  };
}

export function computeUnderstandingTrend(runs: UnderstandingRun[], artifactsByRun: Map<string, GraphArtifact>): UnderstandingTrendPoint[] {
  return runs
    .filter((r) => r.status === 'COMPLETED')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((r) => {
      const art = artifactsByRun.get(r.id);
      return {
        runId: r.id,
        at: r.finishedAt ?? r.startedAt,
        commitSha: r.commitSha,
        mode: r.mode,
        nodeCount: art?.metrics.nodeCount ?? r.nodeCount,
        edgeCount: art?.metrics.edgeCount ?? r.edgeCount,
        cycleCount: art?.metrics.cycleCount ?? 0,
        orphanCount: art?.metrics.orphanCount ?? 0,
        layerViolationCount: art?.metrics.layerViolationCount ?? 0,
        documentationRatio: art?.metrics.documentationRatio ?? 0,
        languages: art?.metrics.languages ?? {},
      };
    });
}

// ============================================================================
// Exporters (JSON, CSV nodes/edges, GraphML, Mermaid for aggregated levels)
// ============================================================================

export type GraphExportFormat = 'json' | 'csv-nodes' | 'csv-edges' | 'graphml' | 'mermaid';

function escapeCsv(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportGraphArtifact(
  artifact: GraphArtifact,
  format: GraphExportFormat,
  options?: { level?: GraphAggregationLevel; maxMermaidNodes?: number }
): { contentType: string; extension: string; body: string } {
  switch (format) {
    case 'json':
      return {
        contentType: 'application/json',
        extension: 'json',
        body: JSON.stringify(artifact, null, 2),
      };

    case 'csv-nodes': {
      const header = ['id', 'kind', 'name', 'path', 'layerId', 'clusterId', 'language', 'fanIn', 'fanOut', 'pageRank', 'inCycle', 'isOrphan'];
      const rows = artifact.nodes.map((n) => [
        n.id,
        n.kind,
        n.name,
        n.path ?? '',
        n.layerId ?? '',
        n.clusterId ?? '',
        n.language ?? '',
        n.metrics?.fanIn ?? 0,
        n.metrics?.fanOut ?? 0,
        n.metrics?.pageRank ?? 0,
        Boolean(n.metrics?.inCycle),
        Boolean(n.metrics?.isOrphan),
      ]);
      return {
        contentType: 'text/csv',
        extension: 'csv',
        body: [header, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\n'),
      };
    }

    case 'csv-edges': {
      const header = ['id', 'from', 'to', 'kind', 'weight', 'isCycleEdge', 'isLayerViolation'];
      const rows = artifact.edges.map((e) => [
        e.id,
        e.from,
        e.to,
        e.kind,
        e.weight,
        Boolean(e.isCycleEdge),
        Boolean(e.isLayerViolation),
      ]);
      return {
        contentType: 'text/csv',
        extension: 'csv',
        body: [header, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\n'),
      };
    }

    case 'graphml': {
      const nodeXml = artifact.nodes
        .map(
          (n) =>
            `    <node id="${escapeXml(n.id)}"><data key="name">${escapeXml(n.name)}</data><data key="kind">${escapeXml(n.kind)}</data><data key="layer">${escapeXml(n.layerId ?? '')}</data></node>`
        )
        .join('\n');
      const edgeXml = artifact.edges
        .map(
          (e) =>
            `    <edge id="${escapeXml(e.id)}" source="${escapeXml(e.from)}" target="${escapeXml(e.to)}"><data key="kind">${escapeXml(e.kind)}</data><data key="weight">${e.weight}</data></edge>`
        )
        .join('\n');
      const body = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">',
        '  <key id="name" for="node" attr.name="name" attr.type="string"/>',
        '  <key id="kind" for="node" attr.name="kind" attr.type="string"/>',
        '  <key id="layer" for="node" attr.name="layer" attr.type="string"/>',
        '  <key id="weight" for="edge" attr.name="weight" attr.type="double"/>',
        `  <graph id="${escapeXml(artifact.runId)}" edgedefault="directed">`,
        nodeXml,
        edgeXml,
        '  </graph>',
        '</graphml>',
      ].join('\n');
      return { contentType: 'application/graphml+xml', extension: 'graphml', body };
    }

    case 'mermaid': {
      const level = options?.level && options.level !== 'FILE' && options.level !== 'SYMBOL' ? options.level : 'CLUSTER';
      const maxNodes = options?.maxMermaidNodes ?? 60;
      const view = buildAggregatedGraphView(artifact, { level, maxNodes, maxEdges: 120 });
      const safeId = (s: string) => `N_${s.replace(/[^a-zA-Z0-9_]/g, '_')}`;
      const lines = ['flowchart LR'];
      for (const n of view.nodes) {
        const cleanLabel = n.name.replace(/["[\]<>]/g, '').slice(0, 48);
        lines.push(`  ${safeId(n.id)}["${cleanLabel}"]`);
      }
      for (const e of view.edges) {
        lines.push(`  ${safeId(e.from)} -->|${e.weight}| ${safeId(e.to)}`);
      }
      return { contentType: 'text/plain', extension: 'mmd', body: lines.join('\n') };
    }
  }
}
