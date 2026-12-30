import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  Download,
  GitCompare,
  Layers,
  Network,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Square,
  Upload,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import { apiClient, getApiSessionToken } from '../services/apiClient';
import { useApp } from '../context/AppContext';
import { CytoscapeGraph } from '../components/understanding/CytoscapeGraph';

type UnderstandingTab = 'explorer' | 'overview' | 'tour' | 'diff' | 'runs' | 'admin';
type GraphLevel = 'LAYER' | 'CLUSTER' | 'FOLDER' | 'FILE' | 'SYMBOL';

interface GraphNode {
  id: string;
  kind: string;
  name: string;
  path?: string;
  language?: string;
  layerId?: string;
  clusterId?: string;
  summary?: string;
  loc?: number;
  metrics?: {
    fanIn: number;
    fanOut: number;
    pageRank: number;
    inCycle?: boolean;
    isOrphan?: boolean;
  };
  x?: number;
  y?: number;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: string;
  weight: number;
  isCycleEdge?: boolean;
  isLayerViolation?: boolean;
}

interface GraphLayer {
  id: string;
  name: string;
  nodeCount: number;
  order: number;
  inferred?: boolean;
}

interface GraphViewResponse {
  runId: string;
  level: GraphLevel;
  nodes: GraphNode[];
  edges: GraphEdge[];
  totals: { nodes: number; edges: number };
  truncated: boolean;
  layers: GraphLayer[];
  clusters: Array<{ id: string; name: string; nodeCount: number; cohesion: number; coupling: number }>;
  focusApplied: { nodeId: string; depth: number } | null;
}

interface UnderstandingRun {
  id: string;
  projectId: string;
  mode: string;
  summaryProvider: string;
  status: string;
  commitSha: string | null;
  branch: string | null;
  nodeCount: number;
  edgeCount: number;
  layerCount: number;
  clusterCount: number;
  redactedSecretCount: number;
  advisoryFindingCount: number;
  synthetic: boolean;
  startedAt: string;
  finishedAt: string | null;
  errorReason: string | null;
}

interface OverviewPayload {
  projectId?: string;
  category?: string;
  eligible?: boolean;
  detailAllowed?: boolean;
  available?: boolean;
  latestRun?: UnderstandingRun | null;
  runCount?: number;
  ipHold?: boolean;
  hasOwnerConsent?: boolean;
  disclaimer?: string;
  metrics?: {
    nodeCount: number;
    edgeCount: number;
    fileCount: number;
    symbolCount: number;
    layerCount: number;
    clusterCount: number;
    cycleCount: number;
    orphanCount: number;
    maxDependencyDepth: number;
    avgFanIn: number;
    avgFanOut: number;
    documentationRatio: number;
    layerViolationCount: number;
    layerViolations: Array<{
      edgeId: string;
      fromName: string;
      fromLayer: string;
      toName: string;
      toLayer: string;
      reason: string;
    }>;
    languages: Record<string, number>;
    topCentralNodes: Array<{
      id: string;
      name: string;
      path?: string;
      pageRank: number;
      fanIn: number;
      fanOut: number;
    }>;
    advisoryDisclaimer?: string;
  } | null;
  layers?: GraphLayer[];
  clusters?: Array<{ id: string; name: string; nodeCount: number; cohesion: number; coupling: number }>;
}

interface ImpactPayload {
  nodeId: string;
  depth: number;
  upstream: Array<{ id: string; name: string; distance: number }>;
  downstream: Array<{ id: string; name: string; distance: number }>;
}

interface PathPayload {
  found: boolean;
  nodeIds: string[];
  edges: Array<{ from?: string; to?: string; kind?: string }>;
}

interface TourStep {
  order: number;
  title: string;
  nodeId: string;
  explanation: string;
  layerId?: string;
}

interface DomainPayload {
  entities: Array<{ id: string; name: string; kind: string; summary?: string; nodeIds: string[] }>;
  flows: Array<{ id: string; name: string; steps: string[]; summary?: string }>;
}

interface TrendPoint {
  runId: string;
  startedAt?: string;
  createdAt?: string;
  nodeCount: number;
  edgeCount: number;
  cycleCount?: number;
  layerViolationCount?: number;
  documentationRatio?: number;
}

interface GraphDiffPayload {
  fromRunId: string;
  toRunId: string;
  addedNodes: Array<{ id: string; name: string; kind: string }>;
  removedNodes: Array<{ id: string; name: string; kind: string }>;
  changedNodes: Array<{ id: string; name: string; fields: string[] }>;
  addedEdgesCount: number;
  removedEdgesCount: number;
  layerMoves: Array<{ nodeId: string; name: string; fromLayer: string; toLayer: string }>;
  metricDeltas: {
    nodeCount: number;
    edgeCount: number;
    cycleCount: number;
    orphanCount: number;
    layerViolationCount: number;
    documentationRatio: number;
  };
  materialChange: boolean;
}

const NODE_COLORS = [
  '#5B3DF5', // electric violet
  '#2FCB9A', // mint
  '#FF6B4A', // spark coral
  '#FFB020', // amber
  '#12113A', // ink
  '#725CFF', // soft violet
];

function colorForGroup(groupKey: string | undefined, allKeys: string[]): string {
  if (!groupKey) return NODE_COLORS[0];
  const idx = allKeys.indexOf(groupKey);
  return NODE_COLORS[(idx >= 0 ? idx : 0) % NODE_COLORS.length];
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function triggerDownload(content: string, filename: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const SAMPLE_IMPORT_JSON = JSON.stringify(
  {
    toolName: 'understand-anything',
    toolVersion: '1.0.0',
    nodes: [
      { id: 'ui:app', kind: 'FILE', name: 'App.tsx', path: 'src/App.tsx', layer: 'UI', summary: 'Root SPA shell and route switch.' },
      { id: 'ui:dashboard', kind: 'FILE', name: 'Dashboard.tsx', path: 'src/Dashboard.tsx', layer: 'UI', summary: 'Renders KPI cards and filters.' },
      { id: 'api:routes', kind: 'FILE', name: 'routes.ts', path: 'src/api/routes.ts', layer: 'API', summary: 'REST handlers for project endpoints.' },
      { id: 'svc:analytics', kind: 'FILE', name: 'analytics.ts', path: 'src/services/analytics.ts', layer: 'Service', summary: 'Computes summary metrics.' },
      { id: 'db:repo', kind: 'FILE', name: 'repo.ts', path: 'src/db/repo.ts', layer: 'Data', summary: 'Persistent repository adapter.' },
    ],
    edges: [
      { from: 'ui:app', to: 'ui:dashboard', kind: 'IMPORTS', weight: 1 },
      { from: 'ui:dashboard', to: 'api:routes', kind: 'CALLS', weight: 2 },
      { from: 'api:routes', to: 'svc:analytics', kind: 'CALLS', weight: 2 },
      { from: 'svc:analytics', to: 'db:repo', kind: 'QUERIES', weight: 3 },
    ],
  },
  null,
  2
);

export const UnderstandingPage: React.FC = () => {
  const { apiReady, apiActor, apiProjects, apiError, refreshApiSession, pushToast, navigate, darkMode } = useApp();

  const isAdmin = useMemo(() => {
    const assignments = apiActor?.roleAssignments ?? [];
    return assignments.some((a) => a.role === 'SUPER_ADMIN' || a.role === 'CONVENER');
  }, [apiActor]);

  const softwareProjects = useMemo(
    () => apiProjects.filter((p) => p.category === 'SOFTWARE'),
    [apiProjects]
  );

  const [tab, setTab] = useState<UnderstandingTab>('overview');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('proj-vyaparpulse');
  const [detailAllowed, setDetailAllowed] = useState<boolean | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Graph explorer state
  const [level, setLevel] = useState<GraphLevel>('CLUSTER');
  const [layerFilter, setLayerFilter] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState('');
  const [graphView, setGraphView] = useState<GraphViewResponse | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeDetail, setNodeDetail] = useState<Record<string, unknown> | null>(null);
  const [impactResult, setImpactResult] = useState<ImpactPayload | null>(null);
  const [pathTargetId, setPathTargetId] = useState<string>('');
  const [pathResult, setPathResult] = useState<PathPayload | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  // Other tabs state
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [tour, setTour] = useState<TourStep[]>([]);
  const [domain, setDomain] = useState<DomainPayload | null>(null);
  const [runs, setRuns] = useState<UnderstandingRun[]>([]);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [diffFrom, setDiffFrom] = useState('');
  const [diffTo, setDiffTo] = useState('');
  const [diffResult, setDiffResult] = useState<GraphDiffPayload | null>(null);
  const [adminDash, setAdminDash] = useState<Record<string, unknown> | null>(null);
  const [adminQueue, setAdminQueue] = useState<Record<string, unknown> | null>(null);
  const [policy, setPolicy] = useState<Record<string, unknown> | null>(null);

  // Import / Run state
  const [runMode, setRunMode] = useState<'IMPORT' | 'NATIVE'>('IMPORT');
  const [rawJson, setRawJson] = useState('');
  const [commitSha, setCommitSha] = useState('');
  const [branch, setBranch] = useState('main');
  const [progressLog, setProgressLog] = useState<Array<{ stage: string; message: string; progressPct: number; at: string }>>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Ensure a valid SOFTWARE project is selected when apiProjects load
  useEffect(() => {
    if (softwareProjects.length > 0 && !softwareProjects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(softwareProjects[0].id);
    }
  }, [softwareProjects, selectedProjectId]);

  const currentProject = apiProjects.find((p) => p.id === selectedProjectId);
  const isNonSoftware = Boolean(currentProject && currentProject.category !== 'SOFTWARE');

  const loadOverview = useCallback(async () => {
    if (!apiReady || !selectedProjectId || isNonSoftware) return null;
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const ov = await apiClient.getUnderstandingOverview<OverviewPayload>(selectedProjectId);
      setOverview(ov);
      const allowed = ov?.detailAllowed !== false;
      setDetailAllowed(allowed);
      if (!allowed) {
        setGraphView(null);
        setTour([]);
        setDomain(null);
        setSelectedNodeId(null);
        setTab((prev) => (prev === 'explorer' || prev === 'tour' ? 'overview' : prev));
      }
      return ov;
    } catch (err) {
      setOverview(null);
      setDetailAllowed(false);
      setGraphView(null);
      setTour([]);
      setDomain(null);
      setRuns([]);
      setTrend([]);
      setSelectedNodeId(null);
      setOverviewError(
        err instanceof Error
          ? err.message
          : 'You do not currently have access to understanding data for this project.'
      );
      setTab((prev) => (prev === 'explorer' || prev === 'tour' ? 'overview' : prev));
      return null;
    } finally {
      setOverviewLoading(false);
    }
  }, [apiReady, selectedProjectId, isNonSoftware]);

  const loadGraph = useCallback(async () => {
    if (!apiReady || !selectedProjectId || isNonSoftware || detailAllowed !== true) return;
    setGraphLoading(true);
    setGraphError(null);
    try {
      const res = await apiClient.getUnderstandingGraph<GraphViewResponse>(selectedProjectId, {
        level,
        layers: layerFilter || undefined,
        q: searchTerm.trim() || undefined,
      });
      setGraphView(res);
    } catch (err) {
      setGraphView(null);
      setGraphError(err instanceof Error ? err.message : 'No completed analysis run yet.');
    } finally {
      setGraphLoading(false);
    }
  }, [apiReady, selectedProjectId, isNonSoftware, detailAllowed, level, layerFilter, searchTerm]);

  const loadOverviewAndRuns = useCallback(async () => {
    if (!apiReady || !selectedProjectId || isNonSoftware) return;
    const ov = await loadOverview();
    if (!ov) return;
    const runList = await apiClient
      .listUnderstandingRuns<{ items: UnderstandingRun[] }>(selectedProjectId)
      .catch(() => ({ items: [] }));
    const items = Array.isArray(runList.items) ? runList.items : [];
    setRuns(items);
    const completed = items.filter((r) => r.status === 'COMPLETED');
    if (completed.length >= 2) {
      setDiffFrom((prev) => prev || completed[1].id);
      setDiffTo((prev) => prev || completed[0].id);
    }
  }, [apiReady, selectedProjectId, isNonSoftware, loadOverview]);

  const loadTourAndDomain = useCallback(async () => {
    if (!apiReady || !selectedProjectId || isNonSoftware || detailAllowed !== true) return;
    const [t, d] = await Promise.all([
      apiClient.getUnderstandingTour<{ items: TourStep[] }>(selectedProjectId).catch(() => ({ items: [] })),
      apiClient.getUnderstandingDomain<DomainPayload>(selectedProjectId).catch(() => null),
    ]);
    setTour(Array.isArray(t.items) ? t.items : []);
    setDomain(d);
  }, [apiReady, selectedProjectId, isNonSoftware, detailAllowed]);

  const loadDiffTab = useCallback(async () => {
    if (!apiReady || !selectedProjectId || isNonSoftware || overviewError) return;
    const [tr, rl] = await Promise.all([
      apiClient.getUnderstandingTrend<{ items: TrendPoint[] }>(selectedProjectId).catch(() => ({ items: [] })),
      apiClient.listUnderstandingRuns<{ items: UnderstandingRun[] }>(selectedProjectId).catch(() => ({ items: [] })),
    ]);
    setTrend(Array.isArray(tr.items) ? tr.items : []);
    const items = Array.isArray(rl.items) ? rl.items : [];
    setRuns(items);
    const completed = items.filter((r) => r.status === 'COMPLETED');
    if (completed.length >= 2) {
      setDiffFrom((prev) => prev || completed[1].id);
      setDiffTo((prev) => prev || completed[0].id);
    }
  }, [apiReady, selectedProjectId, isNonSoftware, overviewError]);

  const loadAdminTab = useCallback(async () => {
    if (!apiReady) return;
    const [dash, q, pol] = await Promise.all([
      apiClient.getUnderstandingDashboard<Record<string, unknown>>().catch(() => null),
      isAdmin ? apiClient.getUnderstandingQueue<Record<string, unknown>>().catch(() => null) : Promise.resolve(null),
      apiClient.getUnderstandingPolicy<Record<string, unknown>>().catch(() => null),
    ]);
    setAdminDash(dash);
    setAdminQueue(q);
    setPolicy(pol);
  }, [apiReady, isAdmin]);

  // Reset per-project/user state and load overview first to check detailAllowed
  useEffect(() => {
    setDetailAllowed(null);
    setOverview(null);
    setOverviewError(null);
    setGraphView(null);
    setGraphError(null);
    setTour([]);
    setDomain(null);
    setSelectedNodeId(null);
    setRuns([]);
    setTrend([]);
    setDiffFrom('');
    setDiffTo('');
    setDiffResult(null);
    if (apiReady && selectedProjectId && !isNonSoftware) {
      void loadOverviewAndRuns();
    }
  }, [apiReady, apiActor?.user?.id, selectedProjectId, isNonSoftware, loadOverviewAndRuns]);

  useEffect(() => {
    if (!apiReady) return;
    if (tab === 'explorer') {
      if (detailAllowed === true) void loadGraph();
    } else if (tab === 'tour') {
      if (detailAllowed === true) void loadTourAndDomain();
    } else if (tab === 'diff') {
      void loadDiffTab();
    } else if (tab === 'admin') {
      void loadAdminTab();
    }
  }, [apiReady, tab, detailAllowed, loadGraph, loadTourAndDomain, loadDiffTab, loadAdminTab]);

  // Load node detail when clicked
  useEffect(() => {
    if (!selectedNodeId || !apiReady || !selectedProjectId || isNonSoftware || detailAllowed !== true) {
      setNodeDetail(null);
      setImpactResult(null);
      setPathResult(null);
      return;
    }
    void apiClient
      .getUnderstandingNode<Record<string, unknown>>(selectedProjectId, selectedNodeId)
      .then((res) => setNodeDetail(res))
      .catch(() => setNodeDetail(null));
  }, [selectedNodeId, apiReady, selectedProjectId, isNonSoftware, detailAllowed]);

  const handleImpact = async () => {
    if (!selectedNodeId) return;
    try {
      const res = await apiClient.getUnderstandingImpact<ImpactPayload>(selectedProjectId, selectedNodeId, 2);
      setImpactResult(res);
    } catch (err) {
      pushToast('Impact analysis failed', err instanceof Error ? err.message : 'Request failed', 'error');
    }
  };

  const handleShortestPath = async () => {
    if (!selectedNodeId || !pathTargetId) return;
    try {
      const res = await apiClient.getUnderstandingPath<PathPayload>(selectedProjectId, selectedNodeId, pathTargetId);
      setPathResult(res);
    } catch (err) {
      pushToast('Path search failed', err instanceof Error ? err.message : 'Request failed', 'error');
    }
  };

  const handleComputeDiff = async () => {
    if (!diffFrom || !diffTo) return;
    setBusy(true);
    try {
      const res = await apiClient.getUnderstandingDiff<GraphDiffPayload>(selectedProjectId, diffFrom, diffTo);
      setDiffResult(res);
    } catch (err) {
      pushToast('Diff failed', err instanceof Error ? err.message : 'Select two completed runs', 'error');
    } finally {
      setBusy(false);
    }
  };

  const subscribeRunEvents = useCallback(
    async (runId: string) => {
      setActiveRunId(runId);
      const token = getApiSessionToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      try {
        const res = await fetch(`/api/v1/understanding/runs/${encodeURIComponent(runId)}/events`, { headers });
        if (!res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            try {
              const evt = JSON.parse(line.slice(6)) as { stage: string; message: string; progressPct: number; at: string };
              setProgressLog((prev) => [...prev, evt]);
              if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(evt.stage)) {
                setActiveRunId(null);
                void loadOverviewAndRuns();
                void loadGraph();
              }
            } catch {
              // ignore malformed chunk
            }
          }
        }
      } catch {
        setActiveRunId(null);
      }
    },
    [loadOverviewAndRuns, loadGraph]
  );

  const handleStartRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProgressLog([]);
    try {
      const body: Record<string, unknown> = {
        mode: runMode,
        summaryProvider: 'NONE',
        branch: branch.trim() || undefined,
        commitSha: commitSha.trim() || undefined,
      };
      if (runMode === 'IMPORT') {
        const trimmed = rawJson.trim();
        if (!trimmed) {
          pushToast('Graph JSON required', 'Paste a knowledge-graph.json payload or load the sample', 'warning');
          setBusy(false);
          return;
        }
        body.rawGraphJson = trimmed;
      }
      const created = await apiClient.startUnderstandingRun<UnderstandingRun>(selectedProjectId, body);
      pushToast('Analysis run started', `${created.id} · ${created.mode}`, 'success');
      await subscribeRunEvents(created.id);
    } catch (err) {
      pushToast('Run failed to start', err instanceof Error ? err.message : 'Check project category & JSON', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRun = async (runId: string) => {
    try {
      await apiClient.cancelUnderstandingRun(runId);
      pushToast('Run cancelled', runId, 'info');
      setActiveRunId(null);
      await loadOverviewAndRuns();
    } catch (err) {
      pushToast('Cancel failed', err instanceof Error ? err.message : 'Request failed', 'error');
    }
  };

  const handleExport = async (format: 'json' | 'csv-nodes' | 'csv-edges' | 'graphml' | 'mermaid') => {
    try {
      const text = await apiClient.exportUnderstanding(selectedProjectId, format, level);
      const ext =
        format === 'json' ? 'json' : format === 'graphml' ? 'graphml' : format === 'mermaid' ? 'mmd' : 'csv';
      triggerDownload(text, `understanding-${selectedProjectId}-${format}.${ext}`);
      pushToast('Export downloaded', format.toUpperCase(), 'success');
    } catch (err) {
      pushToast('Export unavailable', err instanceof Error ? err.message : 'Run an analysis first', 'warning');
    }
  };

  const handleJsonUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawJson(reader.result);
        setRunMode('IMPORT');
        pushToast('File loaded', file.name, 'info');
      }
    };
    reader.readAsText(file);
  };

  // Compute SVG layout positions safely from backend x/y hints or deterministic circle
  const layout = useMemo(() => {
    const nodes = graphView?.nodes ?? [];
    const edges = graphView?.edges ?? [];
    const width = 920;
    const height = 520;
    const pad = 70;

    const layerKeys = Array.from(new Set(nodes.map((n) => n.layerId || n.clusterId || n.kind)));
    const hasCoords = nodes.length > 0 && nodes.every((n) => typeof n.x === 'number' && typeof n.y === 'number');

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    if (hasCoords) {
      for (const n of nodes) {
        if ((n.x ?? 0) < minX) minX = n.x ?? 0;
        if ((n.x ?? 0) > maxX) maxX = n.x ?? 0;
        if ((n.y ?? 0) < minY) minY = n.y ?? 0;
        if ((n.y ?? 0) > maxY) maxY = n.y ?? 0;
      }
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);

    const positioned = nodes.map((n, idx) => {
      let cx: number;
      let cy: number;
      if (hasCoords && nodes.length > 1 && (maxX !== minX || maxY !== minY)) {
        cx = pad + (((n.x ?? 0) - minX) / spanX) * (width - pad * 2);
        cy = pad + (((n.y ?? 0) - minY) / spanY) * (height - pad * 2);
      } else {
        const angle = (idx / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
        const r = nodes.length === 1 ? 0 : Math.min(width, height) * 0.36;
        cx = width / 2 + Math.cos(angle) * r;
        cy = height / 2 + Math.sin(angle) * r;
      }
      return {
        node: n,
        cx,
        cy,
        color: colorForGroup(n.layerId || n.clusterId || n.kind, layerKeys),
      };
    });

    const map = new Map(positioned.map((p) => [p.node.id, p]));
    return { positioned, map, edges, width, height, layerKeys };
  }, [graphView]);

  const activeNodeObj = graphView?.nodes.find((n) => n.id === selectedNodeId) || null;
  const completedRuns = runs.filter((r) => r.status === 'COMPLETED');

  return (
    <div className="max-w-[1280px] mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <p className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            Software Architecture · Knowledge Graph · Safe Plain-Text Inspector
          </p>
          <h1 className="font-headline text-3xl font-bold text-ink dark:text-dark-on-surface tracking-tight text-balance">
            Project Understanding
          </h1>
          <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant max-w-2xl">
            Explore dependency layers, clusters, central hubs, impact radius, and run-to-run diffs for Software projects. All summaries render safely as plain text.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={selectedProjectId}
            onChange={(e) => {
              setSelectedProjectId(e.target.value);
              setSelectedNodeId(null);
            }}
            aria-label="Select software project"
            className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface max-w-xs"
          >
            {(softwareProjects.length > 0 ? softwareProjects : apiProjects).map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.title}
              </option>
            ))}
            {apiProjects.length === 0 && <option value={selectedProjectId}>{selectedProjectId}</option>}
          </select>
          <button
            type="button"
            onClick={() => navigate('monitoring')}
            className="min-h-[40px] px-4 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm font-label font-semibold text-ink dark:text-dark-on-surface whitespace-nowrap"
          >
            Repo Monitoring
          </button>
          <button
            type="button"
            onClick={() => {
              if (!apiReady) void refreshApiSession();
              else if (tab === 'explorer') void loadGraph();
              else if (tab === 'overview') void loadOverviewAndRuns();
              else if (tab === 'tour') void loadTourAndDomain();
              else if (tab === 'diff') void loadDiffTab();
              else if (tab === 'runs') void loadOverviewAndRuns();
              else void loadAdminTab();
            }}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-electric-violet text-white text-sm font-label font-semibold whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
        </div>
      </div>

      {!apiReady && (
        <div className="p-4 rounded-2xl bg-amber-tint dark:bg-amber-950/40 border border-amber/40 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm text-on-amber dark:text-amber-100">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{apiError || 'Connecting to portal API session...'}</span>
          </div>
          <button
            type="button"
            onClick={() => void refreshApiSession()}
            className="px-3 py-1.5 rounded-lg bg-amber text-on-amber text-xs font-label font-semibold"
          >
            Reconnect
          </button>
        </div>
      )}

      {isNonSoftware && (
        <div className="p-5 rounded-2xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface">
          Project Understanding is available for <strong>SOFTWARE</strong> projects only. Select a software project above to explore architecture graphs.
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant w-fit">
        {([
          ...(detailAllowed !== false ? [{ id: 'explorer' as UnderstandingTab, label: 'Graph Explorer', icon: Network }] : []),
          { id: 'overview' as UnderstandingTab, label: 'Overview', icon: Layers },
          ...(detailAllowed !== false ? [{ id: 'tour' as UnderstandingTab, label: 'Tour & Domain', icon: Compass }] : []),
          { id: 'diff' as UnderstandingTab, label: 'Diff & Trend', icon: GitCompare },
          { id: 'runs' as UnderstandingTab, label: 'Runs & Import', icon: Upload },
          { id: 'admin' as UnderstandingTab, label: 'Admin', icon: Settings2 },
        ] as Array<{ id: UnderstandingTab; label: string; icon: React.FC<{ className?: string }> }>).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-label font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white dark:bg-dark-surface text-ink dark:text-dark-on-surface shadow-sm'
                  : 'text-ink-muted dark:text-dark-on-surface-variant hover:text-ink dark:hover:text-dark-on-surface'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: GRAPH EXPLORER */}
      {tab === 'explorer' && !isNonSoftware && (
        <div className="flex flex-col gap-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container">
                {(['LAYER', 'CLUSTER', 'FOLDER', 'FILE', 'SYMBOL'] as GraphLevel[]).map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    onClick={() => setLevel(lv)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-label font-semibold transition-colors ${
                      level === lv
                        ? 'bg-electric-violet text-white'
                        : 'text-ink-muted dark:text-dark-on-surface-variant hover:text-ink dark:hover:text-dark-on-surface'
                    }`}
                  >
                    {lv[0] + lv.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
              {graphView?.layers && graphView.layers.length > 0 && (
                <select
                  value={layerFilter}
                  onChange={(e) => setLayerFilter(e.target.value)}
                  aria-label="Filter by architecture layer"
                  className="min-h-[34px] px-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                >
                  <option value="">All layers</option>
                  {graphView.layers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.nodeCount})
                    </option>
                  ))}
                </select>
              )}
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 pointer-events-none" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filter nodes..."
                  className="min-h-[34px] pl-8 pr-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface w-44"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                className="w-8 h-8 rounded-lg border border-mist dark:border-dark-outline-variant flex items-center justify-center text-ink dark:text-dark-on-surface"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant w-11 text-center tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                className="w-8 h-8 rounded-lg border border-mist dark:border-dark-outline-variant flex items-center justify-center text-ink dark:text-dark-on-surface"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Reset view"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="w-8 h-8 rounded-lg border border-mist dark:border-dark-outline-variant flex items-center justify-center text-ink dark:text-dark-on-surface"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Interactive Graph Canvas */}
            <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant overflow-hidden flex flex-col min-h-[520px]">
              {graphLoading ? (
                <div className="flex-1 flex items-center justify-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
                  Loading architecture graph...
                </div>
              ) : graphError || !graphView || graphView.nodes.length === 0 ? (
                <div className="flex-1 p-8 flex flex-col items-center justify-center text-center gap-3">
                  <Network className="w-8 h-8 text-ink-muted" />
                  <p className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    No architecture graph yet
                  </p>
                  <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant max-w-md">
                    {graphError || 'Import a knowledge-graph.json file or run native analysis to generate this project’s interactive dependency map.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (!rawJson) setRawJson(SAMPLE_IMPORT_JSON);
                      setTab('runs');
                    }}
                    className="mt-1 px-4 py-2 rounded-xl bg-electric-violet text-white text-sm font-label font-semibold"
                  >
                    Import Graph JSON
                  </button>
                </div>
              ) : (
                <>
                  <CytoscapeGraph
                    nodes={graphView.nodes}
                    edges={graphView.edges}
                    layers={graphView.layers}
                    selectedNodeId={selectedNodeId}
                    onSelectNode={setSelectedNodeId}
                    highlightedNodeIds={[
                      ...(impactResult?.upstream?.map((n) => n.id) ?? []),
                      ...(impactResult?.downstream?.map((n) => n.id) ?? []),
                      ...(pathResult?.nodeIds ?? []),
                    ]}
                    darkMode={darkMode}
                  />

                  <div className="px-4 py-2.5 border-t border-mist dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant tabular-nums">
                    <span>
                      Showing {graphView.nodes.length}/{graphView.totals.nodes} nodes · {graphView.edges.length}/{graphView.totals.edges} edges
                      {graphView.truncated ? ' (filtered for readability)' : ''}
                    </span>
                    <span>Scroll to zoom · Drag canvas or nodes · Click node to inspect</span>
                  </div>
                </>
              )}
            </div>

            {/* Node Inspector Drawer */}
            <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant p-5 flex flex-col gap-4">
              <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                Node Inspector
              </h2>
              {!activeNodeObj ? (
                <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                  Select any node in the graph to inspect its dependencies, PageRank, impact radius, and shortest path to another node.
                </p>
              ) : (
                <div className="flex flex-col gap-4 text-sm">
                  <div>
                    <p className="font-label font-bold text-ink dark:text-dark-on-surface break-words">
                      {activeNodeObj.name}
                    </p>
                    <p className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5 break-all">
                      {activeNodeObj.kind}
                      {activeNodeObj.layerId ? ` · ${activeNodeObj.layerId}` : ''}
                      {activeNodeObj.path ? ` · ${activeNodeObj.path}` : ''}
                    </p>
                  </div>

                  {activeNodeObj.summary && (
                    <p className="text-xs text-ink dark:text-dark-on-surface leading-relaxed bg-light-surface-container-low dark:bg-dark-surface-container p-3 rounded-xl">
                      {activeNodeObj.summary}
                    </p>
                  )}

                  {activeNodeObj.metrics && (
                    <div className="grid grid-cols-3 gap-2 text-center border-y border-mist dark:border-dark-outline-variant py-3 font-mono tabular-nums">
                      <div>
                        <p className="text-[11px] text-ink-muted dark:text-dark-on-surface-variant">Fan-In</p>
                        <p className="text-base font-bold text-ink dark:text-dark-on-surface">{activeNodeObj.metrics.fanIn}</p>
                      </div>
                      <div>
                        <p className="text-[11px] text-ink-muted dark:text-dark-on-surface-variant">Fan-Out</p>
                        <p className="text-base font-bold text-ink dark:text-dark-on-surface">{activeNodeObj.metrics.fanOut}</p>
                      </div>
                      <div>
                        <p className="text-[11px] text-ink-muted dark:text-dark-on-surface-variant">Rank</p>
                        <p className="text-base font-bold text-ink dark:text-dark-on-surface">
                          {activeNodeObj.metrics.pageRank.toFixed(2)}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Impact Analysis */}
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => void handleImpact()}
                      className="w-full py-2 rounded-xl bg-electric-violet text-white text-xs font-label font-semibold"
                    >
                      Run 2-Hop Impact Analysis
                    </button>
                    {impactResult && (
                      <div className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant flex flex-col gap-1.5 bg-light-surface-container-low dark:bg-dark-surface-container p-2.5 rounded-xl">
                        <p className="tabular-nums text-ink dark:text-dark-on-surface">
                          Upstream: {impactResult.upstream?.length ?? 0} · Downstream: {impactResult.downstream?.length ?? 0}
                        </p>
                        {Array.isArray(impactResult.upstream) && impactResult.upstream.length > 0 && (
                          <p className="break-words">
                            ↑ {impactResult.upstream.slice(0, 6).map((n) => n.name).join(', ')}
                            {impactResult.upstream.length > 6 ? ` +${impactResult.upstream.length - 6}` : ''}
                          </p>
                        )}
                        {Array.isArray(impactResult.downstream) && impactResult.downstream.length > 0 && (
                          <p className="break-words">
                            ↓ {impactResult.downstream.slice(0, 6).map((n) => n.name).join(', ')}
                            {impactResult.downstream.length > 6 ? ` +${impactResult.downstream.length - 6}` : ''}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Shortest Path */}
                  <div className="flex flex-col gap-2 pt-2 border-t border-mist dark:border-dark-outline-variant">
                    <label className="text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                      Shortest Path To
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        value={pathTargetId}
                        onChange={(e) => setPathTargetId(e.target.value)}
                        className="flex-1 min-h-[36px] px-2 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                      >
                        <option value="">Choose target node...</option>
                        {(graphView?.nodes ?? [])
                          .filter((n) => n.id !== activeNodeObj.id)
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.name}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={!pathTargetId}
                        onClick={() => void handleShortestPath()}
                        className="min-h-[36px] px-3 rounded-lg border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold disabled:opacity-50"
                      >
                        Find
                      </button>
                    </div>
                    {pathResult && (
                      <p className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant break-words bg-light-surface-container-low dark:bg-dark-surface-container p-2.5 rounded-xl">
                        {pathResult.found && Array.isArray(pathResult.nodeIds) && pathResult.nodeIds.length > 0
                          ? `Path (${Math.max(0, pathResult.nodeIds.length - 1)} hops): ${pathResult.nodeIds
                              .map((id) => graphView?.nodes.find((n) => n.id === id)?.name || id)
                              .join(' → ')}`
                          : 'No directed path found between these nodes.'}
                      </p>
                    )}
                  </div>

                  {nodeDetail && Array.isArray(nodeDetail.incoming) && (
                    <div className="text-xs text-ink-muted dark:text-dark-on-surface-variant pt-2 border-t border-mist dark:border-dark-outline-variant font-mono tabular-nums">
                      Incoming: {(nodeDetail.incoming as unknown[]).length} · Outgoing:{' '}
                      {Array.isArray(nodeDetail.outgoing) ? (nodeDetail.outgoing as unknown[]).length : 0}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: OVERVIEW */}
      {tab === 'overview' && !isNonSoftware && (
        <div className="flex flex-col gap-6">
          {detailAllowed === false && !overviewError && (
            <div className="p-4 rounded-2xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink-muted dark:text-dark-on-surface-variant">
              Showing summary overview only. Detailed node graphs, guided tours, and domain diagrams require project membership or an explicit access grant.
            </div>
          )}

          {overviewError ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
              {overviewError}
            </div>
          ) : overviewLoading && !overview ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
              Loading architecture overview...
            </div>
          ) : !overview?.metrics ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
              No completed understanding run found yet for this project. Open <strong>Runs &amp; Import</strong> to analyze or import a graph.
            </div>
          ) : (
            <>
              {overview.latestRun && (
                <div className="px-4 py-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant tabular-nums">
                  <span>
                    Latest run: <strong className="text-ink dark:text-dark-on-surface">{overview.latestRun.id}</strong> · {overview.latestRun.mode} · {overview.latestRun.status}
                  </span>
                  <span>
                    {overview.latestRun.branch ? `${overview.latestRun.branch}` : 'main'}
                    {overview.latestRun.commitSha ? ` @ ${overview.latestRun.commitSha.slice(0, 7)}` : ''} · {formatDateTime(overview.latestRun.startedAt)}
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Nodes', val: overview.metrics.nodeCount },
                  { label: 'Edges', val: overview.metrics.edgeCount },
                  { label: 'Layers', val: overview.metrics.layerCount },
                  { label: 'Clusters', val: overview.metrics.clusterCount },
                  { label: 'Cycles', val: overview.metrics.cycleCount },
                  { label: 'Doc Ratio', val: `${Math.round(overview.metrics.documentationRatio * 100)}%` },
                ].map((m) => (
                  <div key={m.label} className="p-4 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant">
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">{m.label}</p>
                    <p className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface mt-1 tabular-nums">
                      {m.val}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Top Central Hubs */}
                <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-3">
                  <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Most Central Modules
                  </h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-mist dark:border-dark-outline-variant text-ink-muted dark:text-dark-on-surface-variant">
                          <th className="py-2 pr-2">Module</th>
                          <th className="py-2 px-2 text-right">Fan-In</th>
                          <th className="py-2 px-2 text-right">Fan-Out</th>
                          <th className="py-2 pl-2 text-right">PageRank</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-mist/60 dark:divide-dark-outline-variant font-mono tabular-nums">
                        {overview.metrics.topCentralNodes.slice(0, 8).map((n) => (
                          <tr key={n.id}>
                            <td className="py-2 pr-2 text-ink dark:text-dark-on-surface font-sans font-medium">{n.name}</td>
                            <td className="py-2 px-2 text-right">{n.fanIn}</td>
                            <td className="py-2 px-2 text-right">{n.fanOut}</td>
                            <td className="py-2 pl-2 text-right">{n.pageRank.toFixed(3)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Advisory Layer Violations */}
                <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-3">
                  <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Advisory Findings ({overview.metrics.layerViolationCount})
                  </h2>
                  <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                    {overview.metrics.advisoryDisclaimer || 'Architectural signals are advisory conversation starters, not automated grades.'}
                  </p>
                  {overview.metrics.layerViolations.length === 0 ? (
                    <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant pt-2">
                      No cross-layer violations detected.
                    </p>
                  ) : (
                    <ul className="divide-y divide-mist/60 dark:divide-dark-outline-variant text-xs">
                      {overview.metrics.layerViolations.slice(0, 6).map((v) => (
                        <li key={v.edgeId} className="py-2 flex flex-col gap-0.5">
                          <span className="font-label font-semibold text-ink dark:text-dark-on-surface">
                            {v.fromName} ({v.fromLayer}) → {v.toName} ({v.toLayer})
                          </span>
                          <span className="text-ink-muted dark:text-dark-on-surface-variant">{v.reason}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: TOUR & DOMAIN */}
      {tab === 'tour' && !isNonSoftware && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
            <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
              Guided Architecture Tour
            </h2>
            {tour.length === 0 ? (
              <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                No guided tour steps generated yet for this project.
              </p>
            ) : (
              <ol className="flex flex-col gap-4">
                {tour.map((step) => (
                  <li key={step.order} className="border-t border-mist/60 dark:border-dark-outline-variant pt-3 first:border-0 first:pt-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label font-bold text-sm text-ink dark:text-dark-on-surface">
                        {step.order}. {step.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedNodeId(step.nodeId);
                          setLevel('FILE');
                          setTab('explorer');
                        }}
                        className="text-xs font-label font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline whitespace-nowrap"
                      >
                        Focus node
                      </button>
                    </div>
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant mt-1 leading-relaxed">
                      {step.explanation}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
            <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
              Domain Entities &amp; Flows
            </h2>
            {!domain || (domain.entities.length === 0 && domain.flows.length === 0) ? (
              <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                No domain graph extracted yet for this project.
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                {domain.entities.map((ent) => (
                  <div key={ent.id} className="border-t border-mist/60 dark:border-dark-outline-variant pt-3 first:border-0 first:pt-0">
                    <p className="text-sm font-label font-semibold text-ink dark:text-dark-on-surface">
                      {ent.name} <span className="font-mono text-xs text-ink-muted font-normal">· {ent.kind}</span>
                    </p>
                    {ent.summary && (
                      <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5">{ent.summary}</p>
                    )}
                  </div>
                ))}
                {domain.flows.length > 0 && (
                  <div className="pt-3 border-t border-mist dark:border-dark-outline-variant flex flex-col gap-2">
                    <p className="text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                      Key Execution Flows
                    </p>
                    {domain.flows.map((fl) => (
                      <div key={fl.id} className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container text-xs">
                        <p className="font-label font-semibold text-ink dark:text-dark-on-surface">{fl.name}</p>
                        <p className="font-mono text-ink-muted dark:text-dark-on-surface-variant mt-1">
                          {fl.steps.join(' → ')}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: DIFF & TREND */}
      {tab === 'diff' && !isNonSoftware && (
        <div className="flex flex-col gap-6">
          {/* Trend Chart */}
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
            <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
              Architecture Trend ({trend.length} runs)
            </h2>
            {trend.length === 0 ? (
              <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                Complete at least one understanding run to see architecture growth trends.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-mist dark:border-dark-outline-variant text-ink-muted dark:text-dark-on-surface-variant">
                      <th className="py-2 pr-3">Run</th>
                      <th className="py-2 px-3 text-right">Nodes</th>
                      <th className="py-2 px-3 text-right">Edges</th>
                      <th className="py-2 px-3 text-right">Cycles</th>
                      <th className="py-2 pl-3 text-right">Layer Violations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-mist/60 dark:divide-dark-outline-variant font-mono tabular-nums">
                    {trend.map((pt) => (
                      <tr key={pt.runId}>
                        <td className="py-2 pr-3 text-ink dark:text-dark-on-surface">{pt.runId}</td>
                        <td className="py-2 px-3 text-right">{pt.nodeCount}</td>
                        <td className="py-2 px-3 text-right">{pt.edgeCount}</td>
                        <td className="py-2 px-3 text-right">{pt.cycleCount ?? 0}</td>
                        <td className="py-2 pl-3 text-right">{pt.layerViolationCount ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Diff Comparator */}
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
            <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
              Compare Two Runs
            </h2>
            {completedRuns.length < 2 ? (
              <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                Run at least two completed analyses to compute a structural diff.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={diffFrom}
                    onChange={(e) => setDiffFrom(e.target.value)}
                    aria-label="Baseline run"
                    className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs font-mono"
                  >
                    {completedRuns.map((r) => (
                      <option key={r.id} value={r.id}>
                        From: {r.id} ({r.nodeCount}n)
                      </option>
                    ))}
                  </select>
                  <select
                    value={diffTo}
                    onChange={(e) => setDiffTo(e.target.value)}
                    aria-label="Target run"
                    className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs font-mono"
                  >
                    {completedRuns.map((r) => (
                      <option key={r.id} value={r.id}>
                        To: {r.id} ({r.nodeCount}n)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleComputeDiff()}
                    className="min-h-[40px] px-4 rounded-xl bg-electric-violet text-white text-xs font-label font-semibold"
                  >
                    Compare Runs
                  </button>
                </div>

                {diffResult && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container font-mono tabular-nums">
                      <p className="text-xs text-ink-muted">Added Nodes</p>
                      <p className="text-lg font-bold text-mint">+{diffResult.addedNodes.length}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container font-mono tabular-nums">
                      <p className="text-xs text-ink-muted">Removed Nodes</p>
                      <p className="text-lg font-bold text-rose">-{diffResult.removedNodes.length}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container font-mono tabular-nums">
                      <p className="text-xs text-ink-muted">Layer Moves</p>
                      <p className="text-lg font-bold text-ink dark:text-dark-on-surface">{diffResult.layerMoves.length}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container font-mono tabular-nums">
                      <p className="text-xs text-ink-muted">Material Change</p>
                      <p className="text-lg font-bold text-ink dark:text-dark-on-surface">
                        {diffResult.materialChange ? 'Yes' : 'No'}
                      </p>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: RUNS & IMPORT */}
      {tab === 'runs' && !isNonSoftware && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleStartRun}
            className="lg:col-span-7 p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                Import or Run Analysis
              </h2>
              <button
                type="button"
                onClick={() => {
                  setRunMode('IMPORT');
                  setRawJson(SAMPLE_IMPORT_JSON);
                }}
                className="text-xs font-label font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline"
              >
                Load sample JSON
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={runMode}
                onChange={(e) => setRunMode(e.target.value as 'IMPORT' | 'NATIVE')}
                className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
              >
                <option value="IMPORT">Import knowledge-graph.json</option>
                <option value="NATIVE">Native static analysis</option>
              </select>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="Branch (e.g. main)"
                className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface w-36"
              />
              <input
                type="text"
                value={commitSha}
                onChange={(e) => setCommitSha(e.target.value)}
                placeholder="Commit SHA (optional)"
                className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm font-mono text-ink dark:text-dark-on-surface flex-1 min-w-[140px]"
              />
            </div>

            {runMode === 'IMPORT' && (
              <>
                <label className="inline-flex items-center gap-2 text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant cursor-pointer w-fit">
                  <Upload className="w-4 h-4" />
                  Upload JSON file
                  <input type="file" accept=".json,application/json" onChange={handleJsonUpload} className="sr-only" />
                </label>
                <textarea
                  rows={8}
                  value={rawJson}
                  onChange={(e) => setRawJson(e.target.value)}
                  placeholder='{"nodes":[],"edges":[]}'
                  className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs font-mono text-ink dark:text-dark-on-surface"
                />
              </>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 min-h-[40px] px-5 rounded-xl bg-electric-violet text-white text-sm font-label font-semibold disabled:opacity-60"
              >
                <Play className="w-4 h-4" />
                Start Run
              </button>
              {activeRunId && (
                <button
                  type="button"
                  onClick={() => void handleCancelRun(activeRunId)}
                  className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl border border-rose/40 text-rose text-sm font-label font-semibold"
                >
                  <Square className="w-3.5 h-3.5" />
                  Cancel
                </button>
              )}
            </div>

            {progressLog.length > 0 && (
              <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container flex flex-col gap-1.5 text-xs font-mono">
                {progressLog.map((evt, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <span className="text-ink dark:text-dark-on-surface">
                      {evt.stage}: {evt.message}
                    </span>
                    <span className="text-ink-muted tabular-nums">{evt.progressPct}%</span>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* Exports & Run History */}
          <div className="lg:col-span-5 flex flex-col gap-6">
            <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-3">
              <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                Export Latest Graph
              </h2>
              <div className="flex flex-wrap gap-2">
                {(['json', 'csv-nodes', 'csv-edges', 'graphml', 'mermaid'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => void handleExport(fmt)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {fmt.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-3">
              <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                Run History ({runs.length})
              </h2>
              {runs.length === 0 ? (
                <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">No runs recorded yet.</p>
              ) : (
                <ul className="divide-y divide-mist/60 dark:divide-dark-outline-variant text-xs">
                  {runs.slice(0, 8).map((r) => (
                    <li key={r.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-ink dark:text-dark-on-surface truncate">{r.id}</p>
                        <p className="text-ink-muted dark:text-dark-on-surface-variant">
                          {r.mode} · {r.status} · {r.nodeCount}n / {r.edgeCount}e
                        </p>
                      </div>
                      <span className="font-mono text-ink-muted shrink-0">{formatDateTime(r.startedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: ADMIN */}
      {tab === 'admin' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-2">
            <h2 className="font-headline text-base font-bold text-ink dark:text-dark-on-surface">
              Understanding Adoption
            </h2>
            {adminDash ? (
              <pre className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant whitespace-pre-wrap break-words">
                {JSON.stringify(adminDash, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                Available to scoped reviewers and administrators.
              </p>
            )}
          </div>
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-2">
            <h2 className="font-headline text-base font-bold text-ink dark:text-dark-on-surface">
              Run Queue Status
            </h2>
            {adminQueue ? (
              <pre className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant whitespace-pre-wrap break-words">
                {JSON.stringify(adminQueue, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                Queue metrics restricted to administrators.
              </p>
            )}
          </div>
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-2">
            <h2 className="font-headline text-base font-bold text-ink dark:text-dark-on-surface">
              Analysis Policy
            </h2>
            {policy ? (
              <pre className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant whitespace-pre-wrap break-words">
                {JSON.stringify(policy, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                Policy settings unavailable.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
