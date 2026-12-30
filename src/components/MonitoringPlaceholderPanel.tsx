import React, { useState } from 'react';
import { apiClient } from '../services/apiClient';

/**
 * Minimal unstyled placeholder panel exercising Repo Monitoring API endpoints.
 * Do NOT apply Stitch visual redesign here; see /docs/UI_BINDING.md for binding guidance.
 */
export const MonitoringPlaceholderPanel: React.FC<{ defaultProjectId?: string }> = ({
  defaultProjectId = 'proj-vyaparpulse',
}) => {
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [repoUrl, setRepoUrl] = useState('');
  const [output, setOutput] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setLoading(true);
    setError('');
    try {
      const data = await fn();
      setOutput(JSON.stringify(data, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section aria-label="Repo Monitoring Placeholder">
      <h2>Repo Monitoring (Unstyled Placeholder)</h2>
      <p>Signals only — no numeric health score. Fairness flags are advisory and not evidence of wrongdoing.</p>

      <div>
        <label>
          Project ID:{' '}
          <input
            type="text"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            placeholder="proj-vyaparpulse"
          />
        </label>{' '}
        <label>
          Repo URL:{' '}
          <input
            type="url"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://github.com/org/repo"
          />
        </label>
      </div>

      <div>
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getNeedsAttention())}>
          Needs Attention
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getHealthDashboard())}>
          Health Dashboard
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getCheckInDashboard())}>
          Check-In Dashboard
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getGitActivityDashboard())}>
          Git Activity Dashboard
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getProjectActivity(projectId))}>
          Activity Feed
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getProjectHealth(projectId))}>
          Project Health
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getProjectContributions(projectId, 'quarter'))}>
          Contributions &amp; Fairness
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.listProjectCheckIns(projectId))}>
          Check-Ins
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getProjectGitLink(projectId))}>
          Git Link
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.getProjectGitAggregates(projectId, 'week'))}>
          Git Aggregates
        </button>{' '}
        {repoUrl.trim() && (
          <button
            type="button"
            disabled={loading}
            onClick={() => run(() => apiClient.linkProjectGit(projectId, { repoUrl: repoUrl.trim(), mode: 'PUBLIC_ONLY' }))}
          >
            Link Repo
          </button>
        )}{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.syncProjectGit(projectId, false))}>
          Sync Git
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.get('/config/activity-profiles'))}>
          Activity Profiles
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => run(() => apiClient.get('/config/health-rules'))}>
          Health Rules
        </button>
      </div>

      {error && <p role="alert">Error: {error}</p>}
      {output && <pre>{output}</pre>}
    </section>
  );
};
