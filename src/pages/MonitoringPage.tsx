import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  GitBranch,
  Link2,
  RefreshCw,
  Scale,
  Settings2,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { apiClient } from '../services/apiClient';
import { useApp } from '../context/AppContext';

type MonitoringTab = 'attention' | 'dashboards' | 'project' | 'config';
type HealthStatus = 'NOT_STARTED' | 'HEALTHY' | 'SLOWING' | 'STALLED' | 'AT_RISK';

interface HealthReason {
  code: string;
  text: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
}

interface HealthSnapshot {
  id: string;
  projectId: string;
  programmeId: string;
  category: string;
  verticals: string[];
  computedAt: string;
  status: HealthStatus;
  score: null;
  reasons: HealthReason[];
  inputs: {
    daysSinceMeaningfulActivity: number | null;
    overdueMilestones: number;
    missedCheckIns: number;
    consecutiveMissedCheckIns: number;
    latestCheckInStatus: string | null;
    openFairnessFlags: number;
    gitSyncStatus: string | null;
    ipHoldPublicRepoAlert: boolean;
  };
}

interface NeedsAttentionItem {
  projectId: string;
  projectCode: string;
  projectTitle: string;
  programmeId: string;
  category: string;
  verticals: string[];
  status: HealthStatus;
  daysStalled: number;
  topReason: HealthReason | null;
  mentorIds: string[];
  lastCheckInDate: string | null;
}

interface NeedsAttentionResponse {
  items: NeedsAttentionItem[];
  countInScope: number;
  hiddenOutOfScopeCount: number;
  countsByStatus: Record<HealthStatus, number>;
}

interface GitLink {
  id: string;
  projectId: string;
  repoUrl: string;
  owner: string;
  repo: string;
  mode: 'ORG_APP' | 'PUBLIC_ONLY';
  lastSyncAt: string | null;
  syncStatus: string;
  consecutiveErrors: number;
  lastErrorSummary: string | null;
  isPublic: boolean;
  active: boolean;
}

interface GitAggregate {
  periodKey: string;
  startDate: string;
  endDate: string;
  commitCount: number;
  activeDays: number;
  contributorsCount: number;
  prsOpened: number;
  prsMerged: number;
  releases: number;
  issuesOpened: number;
  issuesClosed: number;
}

interface ContributionSummary {
  id?: string;
  memberUserId: string | null;
  memberName?: string | null;
  externalActor: string | null;
  period?: string;
  githubCommits?: number;
  githubPrsOpened?: number;
  githubPrsMerged?: number;
  githubReleases?: number;
  githubIssues?: number;
  totalActivityUnits: number;
  sharePct: number;
  anonymised: boolean;
  isMinor?: boolean;
}

interface FairnessFlag {
  id: string;
  type: string;
  severity: string;
  periodKey: string;
  affectedUserId: string | null;
  externalActor: string | null;
  explanation: string;
  disclaimer: string;
  mentorTaskStatus: string;
}

interface CheckInItem {
  id: string;
  projectId: string;
  mentorId: string;
  dueOn: string;
  completedOn: string | null;
  status: string;
  summary: string;
  nextSteps: string[];
  mentorPrivateNote?: string | null;
  locked: boolean;
  studentAcknowledgedAt?: string | null;
  studentReply?: string | null;
}

interface ActivityEventItem {
  id: string;
  source: string;
  type: string;
  actorUserId: string | null;
  externalActor: string | null;
  occurredAt: string;
  meta: Record<string, string | number | boolean | null>;
}

interface GitIdentityItem {
  id: string;
  userId: string;
  githubLogin: string;
  verifiedAt: string | null;
  method: string;
  consentWithdrawnAt: string | null;
  active: boolean;
}

const HEALTH_STYLE: Record<HealthStatus, { label: string; bg: string; text: string }> = {
  HEALTHY: { label: 'Healthy', bg: 'bg-mint-tint dark:bg-emerald-950/50', text: 'text-on-mint dark:text-emerald-200' },
  SLOWING: { label: 'Slowing', bg: 'bg-amber-tint dark:bg-amber-950/50', text: 'text-on-amber dark:text-amber-200' },
  STALLED: { label: 'Stalled', bg: 'bg-spark-coral-tint dark:bg-dark-secondary-container', text: 'text-light-on-secondary-container dark:text-dark-on-secondary-container' },
  AT_RISK: { label: 'At risk', bg: 'bg-rose-tint dark:bg-rose-950/60', text: 'text-rose dark:text-rose-200' },
  NOT_STARTED: { label: 'Not started', bg: 'bg-light-surface-container dark:bg-dark-surface-container', text: 'text-ink-muted dark:text-dark-on-surface-variant' },
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function humanizeCode(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ''))
    .join(' ');
}

export const MonitoringPage: React.FC = () => {
  const { apiReady, apiActor, apiProjects, apiError, refreshApiSession, pushToast, navigate } = useApp();

  const [tab, setTab] = useState<MonitoringTab>('attention');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('proj-vyaparpulse');

  // Needs Attention state
  const [attention, setAttention] = useState<NeedsAttentionResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [attentionLoading, setAttentionLoading] = useState(false);

  // Dashboards state
  const [healthDash, setHealthDash] = useState<Record<string, unknown> | null>(null);
  const [checkInDash, setCheckInDash] = useState<Record<string, unknown> | null>(null);
  const [gitDash, setGitDash] = useState<Record<string, unknown> | null>(null);
  const [dashLoading, setDashLoading] = useState(false);

  // Project Monitor state
  const [projectHealth, setProjectHealth] = useState<HealthSnapshot | null>(null);
  const [healthHistory, setHealthHistory] = useState<HealthSnapshot[]>([]);
  const [gitLink, setGitLink] = useState<GitLink | null>(null);
  const [gitAggPeriod, setGitAggPeriod] = useState<'week' | 'month' | 'quarter'>('week');
  const [gitAggs, setGitAggs] = useState<GitAggregate[]>([]);
  const [contribPeriod, setContribPeriod] = useState<'week' | 'month' | 'quarter' | 'all'>('month');
  const [contributions, setContributions] = useState<ContributionSummary[]>([]);
  const [fairnessFlags, setFairnessFlags] = useState<FairnessFlag[]>([]);
  const [checkIns, setCheckIns] = useState<CheckInItem[]>([]);
  const [activity, setActivity] = useState<ActivityEventItem[]>([]);
  const [projectLoading, setProjectLoading] = useState(false);
  const [projectError, setProjectError] = useState<string | null>(null);

  // Git Link Form
  const [repoUrlInput, setRepoUrlInput] = useState('');
  const [repoMode, setRepoMode] = useState<'PUBLIC_ONLY' | 'ORG_APP'>('PUBLIC_ONLY');
  const [actionBusy, setActionBusy] = useState(false);

  // Check-In Form
  const [newCheckInDue, setNewCheckInDue] = useState('');
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [completeStatus, setCompleteStatus] = useState<'ON_TRACK' | 'AT_RISK' | 'BLOCKED' | 'MISSED'>('ON_TRACK');
  const [completeSummary, setCompleteSummary] = useState('');
  const [completeNextSteps, setCompleteNextSteps] = useState('');
  const [completePrivateNote, setCompletePrivateNote] = useState('');
  const [ackReplies, setAckReplies] = useState<Record<string, string>>({});

  // Config & Identities state
  const [activityProfiles, setActivityProfiles] = useState<Array<Record<string, unknown>>>([]);
  const [healthRules, setHealthRules] = useState<Array<Record<string, unknown>>>([]);
  const [checkInSchedules, setCheckInSchedules] = useState<Array<Record<string, unknown>>>([]);
  const [gitConfig, setGitConfig] = useState<Record<string, unknown> | null>(null);
  const [gitIdentities, setGitIdentities] = useState<GitIdentityItem[]>([]);
  const [claimLogin, setClaimLogin] = useState('');
  const [configLoading, setConfigLoading] = useState(false);

  // Pick first available API project if current isn't found
  useEffect(() => {
    if (apiProjects.length > 0 && !apiProjects.some((p) => p.id === selectedProjectId)) {
      const preferred = apiProjects.find((p) => p.category === 'SOFTWARE') || apiProjects[0];
      setSelectedProjectId(preferred.id);
    }
  }, [apiProjects, selectedProjectId]);

  const roleList = useMemo(
    () => (apiActor?.roleAssignments ?? []).map((r) => r.role),
    [apiActor]
  );
  const isMentorOrAdmin = roleList.some((r) =>
    ['FACULTY_MENTOR', 'CONVENER', 'IPR_COORDINATOR', 'SUPER_ADMIN', 'VICE_PRESIDENT', 'PRESIDENT', 'PROGRAMME_HEAD'].includes(r)
  );

  const loadAttention = useCallback(async () => {
    if (!apiReady) return;
    setAttentionLoading(true);
    try {
      const res = await apiClient.getNeedsAttention<NeedsAttentionResponse>({
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
      });
      setAttention(res);
    } catch (err) {
      pushToast('Could not load attention queue', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setAttentionLoading(false);
    }
  }, [apiReady, statusFilter, categoryFilter, pushToast]);

  const loadDashboards = useCallback(async () => {
    if (!apiReady) return;
    setDashLoading(true);
    try {
      const [h, c, g] = await Promise.all([
        apiClient.getHealthDashboard<Record<string, unknown>>().catch(() => null),
        apiClient.getCheckInDashboard<Record<string, unknown>>().catch(() => null),
        apiClient.getGitActivityDashboard<Record<string, unknown>>().catch(() => null),
      ]);
      setHealthDash(h);
      setCheckInDash(c);
      setGitDash(g);
    } finally {
      setDashLoading(false);
    }
  }, [apiReady]);

  const loadProjectMonitor = useCallback(
    async (projectId: string) => {
      if (!apiReady || !projectId) return;
      setProjectLoading(true);
      setProjectError(null);
      try {
        const [healthRes, historyRes, gitRes, aggsRes, contribRes, ciRes, actRes] = await Promise.all([
          apiClient.getProjectHealth<{ snapshot: HealthSnapshot | null }>(projectId).catch(() => ({ snapshot: null })),
          apiClient.getProjectHealthHistory<{ items: HealthSnapshot[] }>(projectId).catch(() => ({ items: [] })),
          apiClient.getProjectGitLink<{ link: GitLink | null }>(projectId).catch(() => ({ link: null })),
          apiClient.getProjectGitAggregates<{ items: GitAggregate[] }>(projectId, gitAggPeriod).catch(() => ({ items: [] })),
          apiClient
            .getProjectContributions<{
              members?: ContributionSummary[];
              summaries?: ContributionSummary[];
              fairnessFlags?: FairnessFlag[];
              items?: ContributionSummary[];
              flags?: FairnessFlag[];
            }>(projectId, contribPeriod)
            .catch(() => null),
          apiClient.listProjectCheckIns<{ items: CheckInItem[] }>(projectId).catch(() => ({ items: [] })),
          apiClient.getProjectActivity<{ items: ActivityEventItem[] }>(projectId).catch(() => ({ items: [] })),
        ]);
        setProjectHealth(healthRes.snapshot);
        setHealthHistory(Array.isArray(historyRes.items) ? historyRes.items : []);
        setGitLink(gitRes.link);
        setGitAggs(Array.isArray(aggsRes.items) ? aggsRes.items : []);
        setContributions(
          Array.isArray(contribRes?.members)
            ? contribRes.members
            : Array.isArray(contribRes?.summaries)
            ? contribRes.summaries
            : Array.isArray(contribRes?.items)
            ? contribRes.items
            : []
        );
        setFairnessFlags(
          Array.isArray(contribRes?.fairnessFlags)
            ? contribRes.fairnessFlags
            : Array.isArray(contribRes?.flags)
            ? contribRes.flags
            : []
        );
        setCheckIns(Array.isArray(ciRes.items) ? ciRes.items : []);
        setActivity(Array.isArray(actRes.items) ? actRes.items : []);
      } catch (err) {
        setProjectError(err instanceof Error ? err.message : 'Unable to load project monitoring data');
      } finally {
        setProjectLoading(false);
      }
    },
    [apiReady, contribPeriod, gitAggPeriod]
  );

  const loadConfig = useCallback(async () => {
    if (!apiReady) return;
    setConfigLoading(true);
    try {
      const [profiles, rules, schedules, gitCfg, identities] = await Promise.all([
        apiClient.listActivityProfiles<{ items: Array<Record<string, unknown>> }>().catch(() => ({ items: [] })),
        apiClient.listHealthRules<{ items: Array<Record<string, unknown>> }>().catch(() => ({ items: [] })),
        apiClient.listCheckInSchedules<{ items: Array<Record<string, unknown>> }>().catch(() => ({ items: [] })),
        apiClient.getGitConfig<Record<string, unknown>>().catch(() => null),
        apiClient.listGitIdentities<{ items: GitIdentityItem[] }>().catch(() => ({ items: [] })),
      ]);
      setActivityProfiles(Array.isArray(profiles.items) ? profiles.items : []);
      setHealthRules(Array.isArray(rules.items) ? rules.items : []);
      setCheckInSchedules(Array.isArray(schedules.items) ? schedules.items : []);
      setGitConfig(gitCfg);
      setGitIdentities(Array.isArray(identities.items) ? identities.items : []);
    } finally {
      setConfigLoading(false);
    }
  }, [apiReady]);

  useEffect(() => {
    if (!apiReady) return;
    if (tab === 'attention') void loadAttention();
    else if (tab === 'dashboards') void loadDashboards();
    else if (tab === 'project') void loadProjectMonitor(selectedProjectId);
    else if (tab === 'config') void loadConfig();
  }, [apiReady, tab, selectedProjectId, loadAttention, loadDashboards, loadProjectMonitor, loadConfig]);

  const handleLinkRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrlInput.trim()) return;
    setActionBusy(true);
    try {
      await apiClient.linkProjectGit(selectedProjectId, { repoUrl: repoUrlInput.trim(), mode: repoMode });
      setRepoUrlInput('');
      pushToast('Repository linked', 'Metadata-only sync initialized', 'success');
      await loadProjectMonitor(selectedProjectId);
    } catch (err) {
      pushToast('Could not link repository', err instanceof Error ? err.message : 'Check URL and permissions', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUnlinkRepo = async () => {
    setActionBusy(true);
    try {
      await apiClient.unlinkProjectGit(selectedProjectId);
      pushToast('Repository unlinked', 'Historical aggregates preserved', 'info');
      await loadProjectMonitor(selectedProjectId);
    } catch (err) {
      pushToast('Could not unlink repository', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSyncRepo = async () => {
    setActionBusy(true);
    try {
      await apiClient.syncProjectGit(selectedProjectId, false);
      pushToast('Git sync complete', 'Metadata counts updated', 'success');
      await loadProjectMonitor(selectedProjectId);
    } catch (err) {
      pushToast('Sync unavailable', err instanceof Error ? err.message : 'Rate limit or network issue', 'warning');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    try {
      await apiClient.createCheckIn(selectedProjectId, newCheckInDue || undefined);
      setNewCheckInDue('');
      pushToast('Check-in scheduled', 'Added to project record', 'success');
      await loadProjectMonitor(selectedProjectId);
    } catch (err) {
      pushToast('Could not schedule check-in', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCompleteCheckIn = async (checkInId: string) => {
    if (!completeSummary.trim()) {
      pushToast('Summary required', 'Enter brief progress notes before saving', 'warning');
      return;
    }
    setActionBusy(true);
    try {
      await apiClient.completeCheckIn(checkInId, {
        status: completeStatus,
        summary: completeSummary.trim(),
        nextSteps: completeNextSteps
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        mentorPrivateNote: completePrivateNote.trim() || undefined,
      });
      setCompletingId(null);
      setCompleteSummary('');
      setCompleteNextSteps('');
      setCompletePrivateNote('');
      pushToast('Check-in completed', 'Recorded in immutable timeline', 'success');
      await loadProjectMonitor(selectedProjectId);
    } catch (err) {
      pushToast('Could not complete check-in', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAcknowledge = async (checkInId: string) => {
    setActionBusy(true);
    try {
      await apiClient.acknowledgeCheckIn(checkInId, ackReplies[checkInId]?.trim() || undefined);
      pushToast('Check-in acknowledged', 'Your reply has been recorded', 'success');
      await loadProjectMonitor(selectedProjectId);
    } catch (err) {
      pushToast('Could not acknowledge', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleClaimIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimLogin.trim()) return;
    setActionBusy(true);
    try {
      await apiClient.claimGitIdentity({ githubLogin: claimLogin.trim(), method: 'OWNER_APPROVAL' });
      setClaimLogin('');
      pushToast('GitHub login claimed', 'Awaiting owner or mentor verification', 'success');
      await loadConfig();
    } catch (err) {
      pushToast('Claim failed', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleVerifyIdentity = async (identityId: string) => {
    setActionBusy(true);
    try {
      await apiClient.verifyGitIdentity(identityId, selectedProjectId);
      pushToast('Identity verified', 'Commits now attribute cleanly', 'success');
      await loadConfig();
    } catch (err) {
      pushToast('Verify failed', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleWithdrawConsent = async () => {
    setActionBusy(true);
    try {
      await apiClient.withdrawGitConsent();
      pushToast('Consent withdrawn', 'Future summaries will anonymise your GitHub handle', 'info');
      await loadConfig();
    } catch (err) {
      pushToast('Withdrawal failed', err instanceof Error ? err.message : 'Request failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const openProjectMonitor = (projectId: string) => {
    setSelectedProjectId(projectId);
    setTab('project');
  };

  const activeProjectMeta = apiProjects.find((p) => p.id === selectedProjectId);

  return (
    <div className="max-w-[1280px] mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <p className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            Project Signals · Explainable Health · Metadata-Only Git
          </p>
          <h1 className="font-headline text-3xl font-bold text-ink dark:text-dark-on-surface tracking-tight text-balance">
            Repo Monitoring &amp; Health
          </h1>
          <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant max-w-2xl">
            Qualitative signals only — never a single numeric score. Repository sync captures counts and dates only, never commit messages, diffs, or source code.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('understanding')}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm font-label font-semibold text-ink dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors whitespace-nowrap"
          >
            Architecture Graph
          </button>
          <button
            type="button"
            onClick={() => {
              if (!apiReady) void refreshApiSession();
              else if (tab === 'attention') void loadAttention();
              else if (tab === 'dashboards') void loadDashboards();
              else if (tab === 'project') void loadProjectMonitor(selectedProjectId);
              else void loadConfig();
            }}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-electric-violet text-white text-sm font-label font-semibold hover:opacity-95 transition-opacity whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
        </div>
      </div>

      {/* Session Warning if API offline */}
      {!apiReady && (
        <div className="p-4 rounded-2xl bg-amber-tint dark:bg-amber-950/40 border border-amber/40 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm text-on-amber dark:text-amber-100">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{apiError || 'Connecting to portal API session...'}</span>
          </div>
          <button
            type="button"
            onClick={() => void refreshApiSession()}
            className="px-3 py-1.5 rounded-lg bg-amber text-on-amber text-xs font-label font-semibold whitespace-nowrap"
          >
            Reconnect
          </button>
        </div>
      )}

      {/* Segmented Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant w-fit">
        {([
          { id: 'attention', label: 'Needs Attention', icon: AlertTriangle },
          { id: 'dashboards', label: 'Dashboards', icon: Activity },
          { id: 'project', label: 'Project Monitor', icon: GitBranch },
          { id: 'config', label: 'Config & Identities', icon: Settings2 },
        ] as Array<{ id: MonitoringTab; label: string; icon: React.FC<{ className?: string }> }>).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-label font-semibold transition-colors whitespace-nowrap ${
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

      {/* TAB 1: NEEDS ATTENTION */}
      {tab === 'attention' && (
        <div className="flex flex-col gap-6">
          {/* Status Summary Row */}
          {attention && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {(['AT_RISK', 'STALLED', 'SLOWING', 'HEALTHY', 'NOT_STARTED'] as HealthStatus[]).map((st) => {
                const count = attention.countsByStatus?.[st] ?? 0;
                const style = HEALTH_STYLE[st];
                const selected = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(selected ? '' : st)}
                    className={`p-4 rounded-2xl border text-left transition-colors ${
                      selected
                        ? 'border-electric-violet bg-electric-violet-tint/50 dark:bg-dark-primary-container/40'
                        : 'border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container'
                    }`}
                  >
                    <span className={`inline-block text-xs font-label font-semibold ${style.text}`}>
                      {style.label}
                    </span>
                    <p className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface mt-1 tabular-nums">
                      {count}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by health status"
                className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
              >
                <option value="">All statuses</option>
                <option value="AT_RISK">At risk</option>
                <option value="STALLED">Stalled</option>
                <option value="SLOWING">Slowing</option>
                <option value="HEALTHY">Healthy</option>
                <option value="NOT_STARTED">Not started</option>
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filter by project category"
                className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
              >
                <option value="">All categories</option>
                <option value="SOFTWARE">Software</option>
                <option value="HARDWARE">Hardware</option>
                <option value="THESIS_WHITE_PAPER">Thesis / White Paper</option>
              </select>
            </div>
            {attention && (
              <p className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant tabular-nums">
                {attention.countInScope} in scope · {attention.hiddenOutOfScopeCount} outside your scope
              </p>
            )}
          </div>

          {/* Attention Table */}
          <div className="rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant overflow-hidden">
            {attentionLoading ? (
              <div className="p-8 text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
                Loading health signals...
              </div>
            ) : !attention || attention.items.length === 0 ? (
              <div className="p-10 text-center flex flex-col items-center gap-2">
                <CheckCircle2 className="w-6 h-6 text-mint" />
                <p className="font-headline text-base font-bold text-ink dark:text-dark-on-surface">
                  No projects match this filter
                </p>
                <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                  Clear filters or open the Project Monitor tab to inspect an individual project.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                      <th className="py-3 px-4">Project</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Inactive Days</th>
                      <th className="py-3 px-4">Primary Signal</th>
                      <th className="py-3 px-4">Last Check-In</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-mist/70 dark:divide-dark-outline-variant text-sm">
                    {attention.items.map((item) => {
                      const st = HEALTH_STYLE[item.status] || HEALTH_STYLE.NOT_STARTED;
                      return (
                        <tr
                          key={item.projectId}
                          className="hover:bg-light-surface-container-low/60 dark:hover:bg-dark-surface-container/40 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <p className="font-label font-semibold text-ink dark:text-dark-on-surface">
                              {item.projectTitle}
                            </p>
                            <p className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
                              {item.projectCode}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-xs text-ink-muted dark:text-dark-on-surface-variant">
                            {humanizeCode(item.category)}
                          </td>
                          <td className="py-3 px-4">
                            <span className={`inline-flex px-2.5 py-1 rounded-md text-xs font-label font-semibold ${st.bg} ${st.text}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-ink dark:text-dark-on-surface">
                            {item.daysStalled}
                          </td>
                          <td className="py-3 px-4 text-xs text-ink-muted dark:text-dark-on-surface-variant max-w-xs">
                            {item.topReason?.text ?? 'No active warning signals'}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant whitespace-nowrap">
                            {item.lastCheckInDate || 'None yet'}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => openProjectMonitor(item.projectId)}
                              className="text-xs font-label font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline whitespace-nowrap"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DASHBOARDS */}
      {tab === 'dashboards' && (
        <div className="flex flex-col gap-6">
          {dashLoading ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink-muted dark:text-dark-on-surface-variant text-center">
              Loading monitoring dashboards...
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Health Breakdown */}
              <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
                <div>
                  <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Health Distribution
                  </h2>
                  <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                    Scoped project signal counts (no numeric scores)
                  </p>
                </div>
                {renderKeyValueCounts((healthDash?.countsByStatus as Record<string, number>) ?? {})}
                {(typeof healthDash?.countInScope === 'number' || typeof healthDash?.hiddenOutOfScopeCount === 'number') && (
                  <p className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant tabular-nums border-t border-mist dark:border-dark-outline-variant pt-3">
                    {typeof healthDash?.countInScope === 'number' ? `${healthDash.countInScope} projects in scope` : ''}
                    {typeof healthDash?.hiddenOutOfScopeCount === 'number' && healthDash.hiddenOutOfScopeCount > 0
                      ? ` · ${healthDash.hiddenOutOfScopeCount} outside scope`
                      : ''}
                  </p>
                )}
              </div>

              {/* Check-In Breakdown */}
              <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
                <div>
                  <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Check-In Cadence
                  </h2>
                  <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                    Scheduled, on-track, overdue, and missed reviews
                  </p>
                </div>
                {renderKeyValueCounts(
                  Object.keys((checkInDash?.byStatus as Record<string, number>) ?? {}).length > 0
                    ? Object.fromEntries(
                        Object.entries(checkInDash?.byStatus as Record<string, number>).map(([k, v]) => [
                          humanizeCode(k),
                          Number(v ?? 0),
                        ])
                      )
                    : {
                        'In Scope': Number(checkInDash?.totalCheckInsInScope ?? 0),
                        Overdue: Array.isArray(checkInDash?.overdueProjects) ? checkInDash.overdueProjects.length : 0,
                      }
                )}
                {(typeof checkInDash?.totalCheckInsInScope === 'number' || Array.isArray(checkInDash?.overdueProjects)) && (
                  <p className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant tabular-nums border-t border-mist dark:border-dark-outline-variant pt-3">
                    {typeof checkInDash?.totalCheckInsInScope === 'number'
                      ? `${checkInDash.totalCheckInsInScope} check-ins in scope`
                      : ''}
                    {Array.isArray(checkInDash?.overdueProjects)
                      ? ` · ${checkInDash.overdueProjects.length} overdue projects`
                      : ''}
                  </p>
                )}
              </div>

              {/* Git Activity Breakdown */}
              <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
                <div>
                  <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Git Metadata Sync
                  </h2>
                  <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                    Aggregate counts only — zero code or commit text stored
                  </p>
                </div>
                {renderKeyValueCounts({
                  'Linked Repos': Number(gitDash?.linkedReposCount ?? 0),
                  'IP Hold Alerts': Number(gitDash?.publicReposOnIpHold ?? 0),
                  'Failing Syncs': Number(gitDash?.failingSyncs ?? 0),
                  'Commits Pushed': Number((gitDash?.countsByType as Record<string, number> | undefined)?.COMMITS_PUSHED ?? 0),
                  'PRs Merged': Number((gitDash?.countsByType as Record<string, number> | undefined)?.PR_MERGED ?? 0),
                })}
                {typeof gitDash?.hiddenProjectsTotalOnly === 'number' && gitDash.hiddenProjectsTotalOnly > 0 && (
                  <p className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant tabular-nums border-t border-mist dark:border-dark-outline-variant pt-3">
                    {gitDash.hiddenProjectsTotalOnly} outside scope (aggregate only)
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PROJECT MONITOR */}
      {tab === 'project' && (
        <div className="flex flex-col gap-6">
          {/* Project Selector Row */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="mon-project-select" className="text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                Project
              </label>
              <select
                id="mon-project-select"
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface max-w-md"
              >
                {apiProjects.length > 0 ? (
                  apiProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.title} ({humanizeCode(p.category)})
                    </option>
                  ))
                ) : (
                  <option value={selectedProjectId}>{selectedProjectId}</option>
                )}
              </select>
            </div>
            <div className="flex items-center gap-2">
              {activeProjectMeta?.category === 'SOFTWARE' && (
                <button
                  type="button"
                  onClick={() => navigate('understanding')}
                  className="px-3 py-2 rounded-lg text-xs font-label font-semibold text-electric-violet dark:text-dark-on-primary-container hover:bg-electric-violet-tint dark:hover:bg-dark-primary-container/30 transition-colors"
                >
                  Open Understanding Graph
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadProjectMonitor(selectedProjectId)}
                disabled={projectLoading}
                className="px-3 py-2 rounded-lg border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface"
              >
                {projectLoading ? 'Loading...' : 'Reload'}
              </button>
            </div>
          </div>

          {projectError && (
            <div className="p-4 rounded-2xl bg-rose-tint dark:bg-rose-950/40 border border-rose/30 text-sm text-rose dark:text-rose-200">
              {projectError}
            </div>
          )}

          {/* IP Hold + Public Repo Alert */}
          {projectHealth?.inputs?.ipHoldPublicRepoAlert && (
            <div className="p-4 rounded-2xl bg-rose-tint dark:bg-rose-950/50 border border-rose/40 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-label font-bold text-rose dark:text-rose-200">
                  Public repository detected while IP Hold is active
                </p>
                <p className="text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                  Switch the repository to private or request an authorised IP Hold release before publishing code externally.
                </p>
              </div>
            </div>
          )}

          {/* Health Header */}
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant">
                  Explainable Health Signal · Computed {formatDateTime(projectHealth?.computedAt)}
                </p>
                <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface mt-1">
                  {activeProjectMeta?.title || selectedProjectId}
                </h2>
              </div>
              {projectHealth && (
                <span
                  className={`inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-label font-bold ${
                    (HEALTH_STYLE[projectHealth.status] || HEALTH_STYLE.NOT_STARTED).bg
                  } ${(HEALTH_STYLE[projectHealth.status] || HEALTH_STYLE.NOT_STARTED).text}`}
                >
                  {(HEALTH_STYLE[projectHealth.status] || HEALTH_STYLE.NOT_STARTED).label}
                </span>
              )}
            </div>

            {projectHealth ? (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 py-3 border-y border-mist dark:border-dark-outline-variant text-sm">
                  <div>
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">Inactive Days</p>
                    <p className="font-mono font-bold text-lg text-ink dark:text-dark-on-surface tabular-nums">
                      {projectHealth.inputs.daysSinceMeaningfulActivity ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">Overdue Milestones</p>
                    <p className="font-mono font-bold text-lg text-ink dark:text-dark-on-surface tabular-nums">
                      {projectHealth.inputs.overdueMilestones}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">Missed Check-Ins</p>
                    <p className="font-mono font-bold text-lg text-ink dark:text-dark-on-surface tabular-nums">
                      {projectHealth.inputs.missedCheckIns}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">Advisory Flags</p>
                    <p className="font-mono font-bold text-lg text-ink dark:text-dark-on-surface tabular-nums">
                      {projectHealth.inputs.openFairnessFlags}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                    Signal Reasons
                  </p>
                  {projectHealth.reasons.length === 0 ? (
                    <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                      No risk signals detected in the current review window.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {projectHealth.reasons.map((r, i) => (
                        <li key={`${r.code}-${i}`} className="text-sm text-ink dark:text-dark-on-surface flex items-center gap-2">
                          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant shrink-0">
                            {r.severity}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{r.text}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                No health snapshot computed yet for this project.
              </p>
            )}

            {healthHistory.length > 0 && (
              <div className="pt-2 border-t border-mist dark:border-dark-outline-variant">
                <p className="text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant mb-2">
                  Recent Health History ({healthHistory.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {healthHistory.slice(0, 6).map((h) => (
                    <span key={h.id} className="text-xs font-mono text-ink-muted dark:text-dark-on-surface-variant">
                      {humanizeCode(h.status)} · {formatDateTime(h.computedAt)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Git Repository & Aggregates */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-electric-violet" />
                  <h3 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Git Repository
                  </h3>
                </div>
                {gitLink && (
                  <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
                    {gitLink.syncStatus} · {gitLink.isPublic ? 'Public' : 'Private'}
                  </span>
                )}
              </div>

              {gitLink ? (
                <div className="flex flex-col gap-3">
                  <div className="text-sm">
                    <p className="font-mono font-semibold text-ink dark:text-dark-on-surface break-all">
                      {gitLink.owner}/{gitLink.repo}
                    </p>
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                      Last synced: {formatDateTime(gitLink.lastSyncAt)} · Mode: {humanizeCode(gitLink.mode)}
                    </p>
                    {gitLink.lastErrorSummary && (
                      <p className="text-xs text-rose mt-1">{gitLink.lastErrorSummary}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleSyncRepo()}
                      className="px-3.5 py-2 rounded-xl bg-electric-violet text-white text-xs font-label font-semibold disabled:opacity-60"
                    >
                      Sync Metadata
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleUnlinkRepo()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-rose disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Unlink
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleLinkRepo} className="flex flex-col gap-3">
                  <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                    Link a GitHub repository to track commit, PR, and release counts only.
                  </p>
                  <input
                    type="url"
                    required
                    value={repoUrlInput}
                    onChange={(e) => setRepoUrlInput(e.target.value)}
                    placeholder="https://github.com/org/repo"
                    className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={repoMode}
                      onChange={(e) => setRepoMode(e.target.value as 'PUBLIC_ONLY' | 'ORG_APP')}
                      className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                    >
                      <option value="PUBLIC_ONLY">Public Only</option>
                      <option value="ORG_APP">Org GitHub App</option>
                    </select>
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="min-h-[40px] px-4 rounded-xl bg-electric-violet text-white text-xs font-label font-semibold disabled:opacity-60 whitespace-nowrap"
                    >
                      Link Repository
                    </button>
                  </div>
                </form>
              )}

              {/* Period Aggregates */}
              <div className="pt-3 border-t border-mist dark:border-dark-outline-variant flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                    Period Aggregates
                  </span>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container">
                    {(['week', 'month', 'quarter'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setGitAggPeriod(p)}
                        className={`px-2.5 py-1 rounded-md text-xs font-label font-semibold capitalize ${
                          gitAggPeriod === p
                            ? 'bg-white dark:bg-dark-surface text-ink dark:text-dark-on-surface'
                            : 'text-ink-muted dark:text-dark-on-surface-variant'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
                {gitAggs.length === 0 ? (
                  <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                    No synced repository activity for this period yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="text-ink-muted dark:text-dark-on-surface-variant border-b border-mist dark:border-dark-outline-variant">
                          <th className="py-1.5 pr-2">Period</th>
                          <th className="py-1.5 px-2 text-right">Commits</th>
                          <th className="py-1.5 px-2 text-right">PRs Merged</th>
                          <th className="py-1.5 pl-2 text-right">Releases</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-mist/60 dark:divide-dark-outline-variant font-mono tabular-nums">
                        {gitAggs.slice(0, 6).map((a) => (
                          <tr key={a.periodKey}>
                            <td className="py-1.5 pr-2 text-ink dark:text-dark-on-surface">{a.periodKey}</td>
                            <td className="py-1.5 px-2 text-right">{a.commitCount}</td>
                            <td className="py-1.5 px-2 text-right">{a.prsMerged}</td>
                            <td className="py-1.5 pl-2 text-right">{a.releases}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Contributions & Fairness Flags */}
            <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-electric-violet" />
                  <h3 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Contributions &amp; Fairness
                  </h3>
                </div>
                <select
                  value={contribPeriod}
                  onChange={(e) => setContribPeriod(e.target.value as 'week' | 'month' | 'quarter' | 'all')}
                  aria-label="Contribution period"
                  className="px-2.5 py-1 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                >
                  <option value="week">Week</option>
                  <option value="month">Month</option>
                  <option value="quarter">Quarter</option>
                  <option value="all">All Time</option>
                </select>
              </div>

              <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3 rounded-xl">
                <Scale className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
                Fairness flags are advisory conversation starters — <strong>not evidence of wrongdoing</strong>. Non-coding work such as hardware, research, and documentation is equally valuable.
              </p>

              {contributions.length === 0 ? (
                <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                  No contribution records recorded for this period yet.
                </p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {contributions.map((c, idx) => (
                    <div key={c.id || `${c.memberUserId || c.externalActor || 'member'}-${idx}`} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-label font-semibold text-ink dark:text-dark-on-surface">
                          {c.anonymised
                            ? 'Anonymised contributor'
                            : c.memberName || c.memberUserId || c.externalActor || 'Unmapped author'}
                        </span>
                        <span className="font-mono tabular-nums text-ink-muted dark:text-dark-on-surface-variant">
                          {c.totalActivityUnits} units · {Math.round(c.sharePct)}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-light-surface-container dark:bg-dark-surface-container overflow-hidden">
                        <div
                          className="h-full bg-electric-violet rounded-full"
                          style={{ width: `${Math.min(100, Math.max(2, c.sharePct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {fairnessFlags.length > 0 && (
                <div className="pt-3 border-t border-mist dark:border-dark-outline-variant flex flex-col gap-2">
                  <p className="text-xs font-label font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                    Advisory Fairness Flags ({fairnessFlags.length})
                  </p>
                  {fairnessFlags.map((f) => (
                    <div key={f.id} className="p-3 rounded-xl bg-amber-tint/70 dark:bg-amber-950/30 text-xs flex flex-col gap-1">
                      <span className="font-label font-semibold text-on-amber dark:text-amber-200">
                        {humanizeCode(f.type)} · {humanizeCode(f.mentorTaskStatus)}
                      </span>
                      <p className="text-ink dark:text-dark-on-surface">{f.explanation}</p>
                      <p className="text-ink-muted dark:text-dark-on-surface-variant italic">
                        {f.disclaimer || 'Advisory signal only — not evidence of wrongdoing.'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Check-Ins */}
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-electric-violet" />
                <h3 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                  Mentor Check-Ins
                </h3>
              </div>
              {isMentorOrAdmin && (
                <form onSubmit={handleCreateCheckIn} className="flex items-center gap-2">
                  <input
                    type="date"
                    value={newCheckInDue}
                    onChange={(e) => setNewCheckInDue(e.target.value)}
                    aria-label="Check-in due date"
                    className="min-h-[36px] px-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                  />
                  <button
                    type="submit"
                    disabled={actionBusy}
                    className="min-h-[36px] px-3 rounded-lg bg-electric-violet text-white text-xs font-label font-semibold whitespace-nowrap"
                  >
                    Schedule Check-In
                  </button>
                </form>
              )}
            </div>

            {checkIns.length === 0 ? (
              <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                No mentor check-ins recorded for this project yet.
              </p>
            ) : (
              <div className="divide-y divide-mist dark:divide-dark-outline-variant">
                {checkIns.map((ci) => (
                  <div key={ci.id} className="py-4 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="font-label font-semibold text-ink dark:text-dark-on-surface">
                          {humanizeCode(ci.status)}
                        </span>
                        <span aria-hidden="true" className="text-ink-muted">·</span>
                        <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
                          Due {ci.dueOn}
                        </span>
                        {ci.completedOn && (
                          <>
                            <span aria-hidden="true" className="text-ink-muted">·</span>
                            <span className="font-mono text-xs text-mint">Completed {ci.completedOn}</span>
                          </>
                        )}
                      </div>
                      {isMentorOrAdmin && !ci.locked && ci.status === 'SCHEDULED' && (
                        <button
                          type="button"
                          onClick={() => setCompletingId(completingId === ci.id ? null : ci.id)}
                          className="text-xs font-label font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline"
                        >
                          {completingId === ci.id ? 'Close form' : 'Complete Check-In'}
                        </button>
                      )}
                    </div>

                    {ci.summary && (
                      <p className="text-sm text-ink dark:text-dark-on-surface">{ci.summary}</p>
                    )}

                    {ci.nextSteps && ci.nextSteps.length > 0 && (
                      <ul className="text-xs text-ink-muted dark:text-dark-on-surface-variant list-disc list-inside">
                        {ci.nextSteps.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    )}

                    {/* Server strips mentorPrivateNote for students */}
                    {ci.mentorPrivateNote && (
                      <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container text-xs">
                        <span className="font-label font-semibold text-ink dark:text-dark-on-surface">
                          Mentor private note:{' '}
                        </span>
                        <span className="text-ink-muted dark:text-dark-on-surface-variant">
                          {ci.mentorPrivateNote}
                        </span>
                      </div>
                    )}

                    {ci.studentAcknowledgedAt ? (
                      <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
                        Student acknowledged {formatDateTime(ci.studentAcknowledgedAt)}
                        {ci.studentReply ? ` — “${ci.studentReply}”` : ''}
                      </p>
                    ) : (
                      ci.completedOn && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={ackReplies[ci.id] || ''}
                            onChange={(e) => setAckReplies((prev) => ({ ...prev, [ci.id]: e.target.value }))}
                            placeholder="Optional student reply..."
                            className="min-h-[36px] px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface flex-1 max-w-sm"
                          />
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAcknowledge(ci.id)}
                            className="min-h-[36px] px-3 rounded-lg border border-electric-violet text-electric-violet dark:text-dark-on-primary-container text-xs font-label font-semibold"
                          >
                            Acknowledge
                          </button>
                        </div>
                      )
                    )}

                    {completingId === ci.id && (
                      <div className="mt-2 p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container flex flex-col gap-3">
                        <div className="flex flex-wrap gap-2">
                          <select
                            value={completeStatus}
                            onChange={(e) => setCompleteStatus(e.target.value as 'ON_TRACK' | 'AT_RISK' | 'BLOCKED' | 'MISSED')}
                            className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                          >
                            <option value="ON_TRACK">On Track</option>
                            <option value="AT_RISK">At Risk</option>
                            <option value="BLOCKED">Blocked</option>
                            <option value="MISSED">Missed</option>
                          </select>
                        </div>
                        <textarea
                          rows={2}
                          value={completeSummary}
                          onChange={(e) => setCompleteSummary(e.target.value)}
                          placeholder="Shared progress summary visible to the student team..."
                          className="p-2.5 rounded-lg bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
                        />
                        <textarea
                          rows={2}
                          value={completeNextSteps}
                          onChange={(e) => setCompleteNextSteps(e.target.value)}
                          placeholder="Next steps (one per line)"
                          className="p-2.5 rounded-lg bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
                        />
                        <input
                          type="text"
                          value={completePrivateNote}
                          onChange={(e) => setCompletePrivateNote(e.target.value)}
                          placeholder="Optional mentor-only private note (hidden from students)"
                          className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                        />
                        <div>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleCompleteCheckIn(ci.id)}
                            className="px-4 py-2 rounded-lg bg-electric-violet text-white text-xs font-label font-semibold"
                          >
                            Save &amp; Lock Check-In
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Activity Feed */}
          <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
            <h3 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
              Unified Activity Stream
            </h3>
            {activity.length === 0 ? (
              <p className="text-sm text-ink-muted dark:text-dark-on-surface-variant">
                No portal or GitHub metadata events recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-mist/70 dark:divide-dark-outline-variant">
                {activity.slice(0, 20).map((evt) => (
                  <li key={evt.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant shrink-0">
                        {evt.source}
                      </span>
                      <span aria-hidden="true" className="text-ink-muted">·</span>
                      <span className="font-label font-semibold text-ink dark:text-dark-on-surface truncate">
                        {humanizeCode(evt.type)}
                      </span>
                      {(evt.actorUserId || evt.externalActor) && (
                        <>
                          <span aria-hidden="true" className="text-ink-muted">·</span>
                          <span className="text-xs text-ink-muted dark:text-dark-on-surface-variant truncate">
                            {evt.actorUserId || evt.externalActor}
                          </span>
                        </>
                      )}
                    </div>
                    <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant shrink-0 tabular-nums">
                      {formatDateTime(evt.occurredAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: CONFIG & IDENTITIES */}
      {tab === 'config' && (
        <div className="flex flex-col gap-6">
          {configLoading ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink-muted dark:text-dark-on-surface-variant text-center">
              Loading monitoring configuration...
            </div>
          ) : (
            <>
              {/* GitHub Identity Mapping */}
              <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                      GitHub Identity &amp; Consent
                    </h2>
                    <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                      Link your GitHub handle for attribution or withdraw metadata consent anytime under DPDP rules.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleWithdrawConsent()}
                    className="px-3.5 py-2 rounded-xl border border-rose/40 text-rose text-xs font-label font-semibold hover:bg-rose-tint dark:hover:bg-rose-950/30"
                  >
                    Withdraw Git Consent
                  </button>
                </div>

                <form onSubmit={handleClaimIdentity} className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={claimLogin}
                    onChange={(e) => setClaimLogin(e.target.value)}
                    placeholder="GitHub username (e.g. aarav-dev)"
                    className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface flex-1 max-w-xs"
                  />
                  <button
                    type="submit"
                    disabled={actionBusy}
                    className="min-h-[40px] px-4 rounded-xl bg-electric-violet text-white text-xs font-label font-semibold"
                  >
                    Claim Handle
                  </button>
                </form>

                {gitIdentities.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-mist dark:border-dark-outline-variant text-ink-muted dark:text-dark-on-surface-variant">
                          <th className="py-2 pr-3">GitHub Login</th>
                          <th className="py-2 px-3">User</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 pl-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-mist/60 dark:divide-dark-outline-variant">
                        {gitIdentities.map((id) => (
                          <tr key={id.id}>
                            <td className="py-2 pr-3 font-mono text-ink dark:text-dark-on-surface">{id.githubLogin}</td>
                            <td className="py-2 px-3 text-ink-muted dark:text-dark-on-surface-variant">{id.userId}</td>
                            <td className="py-2 px-3">
                              {id.consentWithdrawnAt
                                ? 'Consent withdrawn'
                                : id.verifiedAt
                                ? 'Verified'
                                : 'Pending verification'}
                            </td>
                            <td className="py-2 pl-3 text-right">
                              {isMentorOrAdmin && !id.verifiedAt && !id.consentWithdrawnAt && (
                                <button
                                  type="button"
                                  onClick={() => void handleVerifyIdentity(id.id)}
                                  className="text-electric-violet dark:text-dark-on-primary-container font-label font-semibold hover:underline"
                                >
                                  Verify
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Profiles, Rules, Schedules */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-3">
                  <h3 className="font-headline text-base font-bold text-ink dark:text-dark-on-surface">
                    Activity Profiles ({activityProfiles.length})
                  </h3>
                  {activityProfiles.map((p, i) => (
                    <div key={String(p.id ?? i)} className="text-xs border-t border-mist/60 dark:border-dark-outline-variant pt-2.5">
                      <p className="font-label font-semibold text-ink dark:text-dark-on-surface">
                        {humanizeCode(String(p.category ?? 'Profile'))}
                      </p>
                      <p className="text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                        {String(p.description ?? '')}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-3">
                  <h3 className="font-headline text-base font-bold text-ink dark:text-dark-on-surface">
                    Health Rules ({healthRules.length})
                  </h3>
                  {healthRules.map((r, i) => (
                    <div key={String(r.id ?? i)} className="text-xs border-t border-mist/60 dark:border-dark-outline-variant pt-2.5 font-mono">
                      <p className="font-label font-semibold text-ink dark:text-dark-on-surface">
                        {humanizeCode(String(r.scopeType ?? 'DEFAULT'))} · {String(r.scopeId ?? 'ALL')}
                      </p>
                      <p className="text-ink-muted dark:text-dark-on-surface-variant mt-0.5 tabular-nums">
                        Slowing &gt; {String(r.slowingMaxInactiveDays ?? '—')}d · Stalled &gt; {String(r.stalledAfterDays ?? '—')}d
                      </p>
                    </div>
                  ))}
                </div>

                <div className="p-6 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-col gap-3">
                  <h3 className="font-headline text-base font-bold text-ink dark:text-dark-on-surface">
                    Check-In Schedules ({checkInSchedules.length})
                  </h3>
                  {checkInSchedules.map((s, i) => (
                    <div key={String(s.id ?? i)} className="text-xs border-t border-mist/60 dark:border-dark-outline-variant pt-2.5 font-mono">
                      <p className="font-label font-semibold text-ink dark:text-dark-on-surface">
                        {humanizeCode(String(s.scopeType ?? 'INSTITUTE'))} · {String(s.scopeId ?? 'ALL')}
                      </p>
                      <p className="text-ink-muted dark:text-dark-on-surface-variant mt-0.5 tabular-nums">
                        Every {String(s.frequencyDays ?? '—')}d · Grace {String(s.graceDays ?? '—')}d
                      </p>
                    </div>
                  ))}
                  {gitConfig && (
                    <div className="text-xs border-t border-mist dark:border-dark-outline-variant pt-3 mt-1">
                      <p className="font-label font-semibold text-ink dark:text-dark-on-surface">
                        Git Integration Mode
                      </p>
                      <p className="text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                        {humanizeCode(String(gitConfig.mode ?? 'PUBLIC_ONLY'))} · Sync limit {String(gitConfig.syncRateLimitMinutes ?? '—')} min
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

function renderKeyValueCounts(counts: Record<string, number>) {
  const entries = Object.entries(counts);
  const max = Math.max(1, ...entries.map(([, v]) => Number(v) || 0));
  if (entries.length === 0) {
    return (
      <p className="text-xs text-ink-muted dark:text-dark-on-surface-variant">
        No aggregate counts available yet.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2.5">
      {entries.map(([key, val]) => {
        const num = Number(val) || 0;
        return (
          <div key={key} className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink-muted dark:text-dark-on-surface-variant">{humanizeCode(key)}</span>
              <span className="font-mono font-semibold text-ink dark:text-dark-on-surface tabular-nums">{num}</span>
            </div>
            <div className="h-2 rounded-full bg-light-surface-container dark:bg-dark-surface-container overflow-hidden">
              <div
                className="h-full bg-electric-violet rounded-full"
                style={{ width: `${Math.max(num > 0 ? 4 : 0, Math.round((num / max) * 100))}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
