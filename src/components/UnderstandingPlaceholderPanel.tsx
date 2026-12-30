import React, { useState } from 'react';
import { apiClient, getApiSessionToken } from '../services/apiClient';

/**
 * Minimal unstyled placeholder panel exercising Project Understanding API endpoints.
 * Renders all text safely via React text bindings (no raw HTML injection).
 * See /docs/UI_BINDING.md for Cytoscape.js / Sigma.js / React Flow recommendations.
 */
export const UnderstandingPlaceholderPanel: React.FC<{ defaultProjectId?: string }> = ({
  defaultProjectId = 'proj-vyaparpulse',
}) => {
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [nodeId, setNodeId] = useState('');
  const [targetNodeId, setTargetNodeId] = useState('');
  const [rawJson, setRawJson] = useState('');
  const [progressLog, setProgressLog] = useState<string[]>([]);
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setLoading(true);
    setError('');
    try {
      const data = await fn();
      setOutput(typeof data === 'string' ? data : JSON.stringify(data, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const subscribeRunEvents = async (runId: string) => {
    const token = getApiSessionToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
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
        if (line.startsWith('data: ')) {
          setProgressLog((prev) => [...prev, line.slice(6)]);
        }
      }
    }
  };

  const triggerImport = async () => {
    setLoading(true);
    setError('');
    setProgressLog([]);
    try {
      const created = (await apiClient.startUnderstandingRun(projectId, {
        mode: 'IMPORT',
        summaryProvider: 'NONE',
        rawGraphJson: rawJson.trim() || undefined,
      })) as { id?: string };
      setOutput(JSON.stringify(created, null, 2));
      if (created?.id) {
        void subscribeRunEvents(created.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section aria-label="Project Understanding Placeholder">
      <h2>Project Understanding (Unstyled Placeholder — SOFTWARE Projects Only)</h2>

      <div>
        <label>
          Project ID:{' '}
          <input type="text" value={projectId} onChange={(e) => setProjectId(e.target.value)} />
        </label>{' '}
        <label>
          Node ID:{' '}
          <input type="text" value={nodeId} onChange={(e) => setNodeId(e.target.value)} />
        </label>{' '}
        <label>
          Target Node ID:{' '}
          <input type="text" value={targetNodeId} onChange={(e) => setTargetNodeId(e.target.value)} />
        </label>
      </div>

      <div>
        <label>
          Optional Graph JSON (IMPORT mode):
          <br />
          <textarea
            rows={4}
            cols={60}
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            placeholder='{"nodes":[],"edges":[]}'
          />
        </label>
      </div>

      <div>
        <button type="button" disabled={loading} onClick={triggerImport}>
          Run / Import
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingOverview(projectId))}>
          Overview
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.listUnderstandingRuns(projectId))}>
          Runs
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingGraph(projectId, { level: 'cluster' }))}>
          Graph (Cluster)
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingTour(projectId))}>
          Tour
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingDomain(projectId))}>
          Domain
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingTrend(projectId))}>
          Trend
        </button>{' '}
        {nodeId.trim() && (
          <>
            <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingNode(projectId, nodeId.trim()))}>
              Node Detail
            </button>{' '}
            <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingImpact(projectId, nodeId.trim(), 2))}>
              Impact
            </button>{' '}
          </>
        )}
        {nodeId.trim() && targetNodeId.trim() && (
          <button
            type="button"
            disabled={loading}
            onClick={() => run(() => apiClient.getUnderstandingPath(projectId, nodeId.trim(), targetNodeId.trim()))}
          >
            Shortest Path
          </button>
        )}{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.exportUnderstanding(projectId, 'mermaid'))}>
          Export Mermaid
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingDashboard())}>
          Dashboard
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingQueue())}>
          Admin Queue
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getUnderstandingPolicy())}>
          Policy Config
        </button>
      </div>

      {progressLog.length > 0 && (
        <ul>
          {progressLog.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      {error && <p role="alert">Error: {error}</p>}
      {output && <pre>{output}</pre>}
    </section>
  );
};
