import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BadgeCheck,
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';
import { shortHash } from '../utils/crypto';
import { JourneyPath } from '../components/JourneyPath';
import {
  LiveIprRequest,
  ReferenceData,
  bytesToBase64,
  extractErrorMessage,
  formatDateTime,
  formatShortDate,
  getInitials,
  healthBadgeClass,
  humanizeCode,
  stageBadgeClass,
  stageToJourneyNumber,
} from '../utils/portalDisplay';

type WorkspaceTab = 'overview' | 'files' | 'milestones' | 'comments' | 'ipr';

interface LiveProject {
  id: string;
  code: string;
  title: string;
  abstract?: string;
  domain?: string;
  category: string;
  programmeId?: string;
  departmentId?: string;
  primaryVertical?: string;
  status?: string;
  visibility?: string;
  ipHold?: boolean;
  ipHoldReleaseNumber?: string | null;
  gitUrl?: string | null;
  archived?: boolean;
  currentHealthStatus?: string | null;
  updatedAt?: string;
}

interface LiveMember {
  id: string;
  userId: string;
  projectRole: string;
  active?: boolean;
  isExternal?: boolean;
}

interface LiveFileVersion {
  id: string;
  versionNo?: number;
  version?: number;
  sizeBytes?: number;
  sha256?: string;
  scanStatus?: string;
  uploadedBy?: string;
  createdAt?: string;
}

interface LiveFile {
  id: string;
  fileName?: string;
  name?: string;
  mime?: string;
  versions?: LiveFileVersion[];
}

interface LiveMilestone {
  id: string;
  title: string;
  ownerId: string;
  dueDate: string;
  status: string;
  mentorReviewed?: boolean;
  reviewedBy?: string | null;
}

interface LiveComment {
  id: string;
  authorId?: string;
  createdBy?: string;
  refType?: string;
  refId?: string;
  body: string;
  createdAt?: string;
}

interface ProjectDetailPayload {
  project: LiveProject;
  members: LiveMember[];
  files: LiveFile[];
  milestones: LiveMilestone[];
  comments: LiveComment[];
  iprRequests: LiveIprRequest[];
}

export const ProjectWorkspacePage: React.FC<{ isDirectory?: boolean }> = ({ isDirectory = false }) => {
  const {
    activeProjectId,
    setActiveProjectId,
    apiReady,
    apiActor,
    apiProjects,
    apiError,
    refreshApiSession,
    navigate,
    pushToast,
  } = useApp();

  const [reference, setReference] = useState<ReferenceData | null>(null);
  const [detail, setDetail] = useState<ProjectDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [tab, setTab] = useState<WorkspaceTab>('files');

  // Directory filters
  const [dirSearch, setDirSearch] = useState('');
  const [dirCategory, setDirCategory] = useState('ALL');
  const [dirHold, setDirHold] = useState<'ALL' | 'HOLD' | 'OPEN'>('ALL');

  // Upload revision state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [fileName, setFileName] = useState('notes-revision.txt');
  const [fileMime, setFileMime] = useState('text/plain');
  const [fileBase64, setFileBase64] = useState('');
  const [textDraft, setTextDraft] = useState('');
  const [uploading, setUploading] = useState(false);

  // Forms
  const [commentText, setCommentText] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'CONTRIBUTOR' | 'CO_LEAD'>('CONTRIBUTOR');
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [milestoneDue, setMilestoneDue] = useState('2027-02-15');
  const [downloadNote, setDownloadNote] = useState<string | null>(null);

  const selectedProjectId = useMemo(() => {
    if (apiProjects.some((p) => p.id === activeProjectId)) return activeProjectId;
    return apiProjects[0]?.id || '';
  }, [apiProjects, activeProjectId]);

  useEffect(() => {
    if (!apiReady) return;
    void apiClient.getReference<ReferenceData>().then(setReference).catch(() => null);
  }, [apiReady]);

  const loadDetail = useCallback(
    async (projectId: string) => {
      if (!apiReady || !projectId || isDirectory) return;
      setLoading(true);
      setLoadError(null);
      setActionError(null);
      setDownloadNote(null);
      try {
        const res = await apiClient.getProject<ProjectDetailPayload>(projectId);
        setDetail(res);
      } catch (err) {
        setDetail(null);
        setLoadError(extractErrorMessage(err, 'Unable to load project workspace.'));
      } finally {
        setLoading(false);
      }
    },
    [apiReady, isDirectory]
  );

  useEffect(() => {
    if (!isDirectory && apiReady && selectedProjectId) {
      void loadDetail(selectedProjectId);
    }
  }, [isDirectory, apiReady, selectedProjectId, apiActor?.user.id, loadDetail]);

  const userMap = useMemo(() => {
    const map = new Map<string, { name: string; email: string }>();
    reference?.demoAccounts.forEach((u) => map.set(u.id, { name: u.name, email: u.email }));
    return map;
  }, [reference]);

  const filteredDirectory = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return apiProjects.filter((p) => {
      if (dirCategory !== 'ALL' && p.category !== dirCategory) return false;
      if (dirHold === 'HOLD' && !p.ipHold) return false;
      if (dirHold === 'OPEN' && p.ipHold) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.abstract ?? '').toLowerCase().includes(q) ||
        (p.primaryVertical ?? '').toLowerCase().includes(q)
      );
    });
  }, [apiProjects, dirSearch, dirCategory, dirHold]);

  if (isDirectory) {
    return (
      <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
              PRIVATE REPOSITORIES &amp; VAULTS
            </span>
            <h1 className="font-display text-3xl lg:text-[32px] font-bold text-ink dark:text-dark-on-surface">
              Projects ({filteredDirectory.length})
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('monitoring')}
              className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-ink dark:text-dark-on-surface font-label text-xs font-semibold hover:bg-light-surface-container-low"
            >
              Monitoring
            </button>
            <button
              type="button"
              onClick={() => navigate('understanding')}
              className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-ink dark:text-dark-on-surface font-label text-xs font-semibold hover:bg-light-surface-container-low"
            >
              Understanding
            </button>
            <button
              type="button"
              onClick={() => navigate('home')}
              className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-electric-violet text-white font-label text-xs font-semibold hover:-translate-y-0.5 transition-transform"
            >
              <Plus className="w-4 h-4" />
              <span>New Vault</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="p-4 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={dirSearch}
              onChange={(e) => setDirSearch(e.target.value)}
              placeholder="Search projects by title, code, or vertical..."
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
            />
          </div>
          <select
            value={dirCategory}
            onChange={(e) => setDirCategory(e.target.value)}
            aria-label="Filter by category"
            className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface"
          >
            <option value="ALL">All Categories</option>
            <option value="SOFTWARE">Software</option>
            <option value="HARDWARE">Hardware</option>
            <option value="THEORY_RESEARCH">Theory &amp; Research</option>
            <option value="SERVICE_BUSINESS">Service / Business</option>
          </select>
          <select
            value={dirHold}
            onChange={(e) => setDirHold(e.target.value as 'ALL' | 'HOLD' | 'OPEN')}
            aria-label="Filter by IP Hold status"
            className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface"
          >
            <option value="ALL">All Visibility</option>
            <option value="HOLD">IP Hold Active</option>
            <option value="OPEN">Hold Lifted / Open</option>
          </select>
        </div>

        {!apiReady && (
          <div className="p-4 rounded-2xl bg-amber-tint border border-amber text-on-amber text-sm flex items-center justify-between gap-3">
            <span>{apiError || 'Connecting to live portal API...'}</span>
            <button
              type="button"
              onClick={() => void refreshApiSession()}
              className="px-3 py-1.5 rounded-full bg-amber text-on-amber font-label text-xs font-semibold"
            >
              Reconnect
            </button>
          </div>
        )}

        {filteredDirectory.length === 0 ? (
          <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-dashed border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
            No projects match your current filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredDirectory.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setActiveProjectId(p.id);
                  navigate('workspace', p.id);
                }}
                className="text-left bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm hover:-translate-y-0.5 transition-transform flex flex-col gap-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-label text-xs font-semibold ${
                        p.ipHold ? 'bg-ink text-lime' : 'bg-mint-tint text-on-mint'
                      }`}
                    >
                      {p.ipHold ? <Lock className="w-3 h-3" /> : <Globe className="w-3 h-3" />}
                      <span>{p.ipHold ? 'IP Hold' : 'Open'}</span>
                    </span>
                    <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
                      {p.code}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
                    {humanizeCode(p.category)}
                  </span>
                </div>
                <div>
                  <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                    {p.title}
                  </h2>
                  <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant mt-1 line-clamp-2">
                    {p.abstract || 'No abstract provided yet.'}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-mist dark:border-dark-outline-variant text-xs">
                  <span className="font-label font-semibold text-ink dark:text-dark-on-surface">
                    {humanizeCode(p.primaryVertical)} · {humanizeCode(p.status)}
                  </span>
                  <span className="font-mono text-ink-muted dark:text-dark-on-surface-variant tabular-nums">
                    Updated {formatShortDate(p.updatedAt)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const project = detail?.project || null;
  const members = detail?.members.filter((m) => m.active !== false) ?? [];
  const files = detail?.files ?? [];
  const milestones = detail?.milestones ?? [];
  const comments = detail?.comments ?? [];
  const iprRequests = detail?.iprRequests ?? [];
  const primaryIpr = iprRequests[0] || null;

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setFileMime(file.type || 'text/plain');
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        setFileBase64(bytesToBase64(new Uint8Array(reader.result)));
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || !fileName.trim()) return;
    setUploading(true);
    setActionError(null);
    try {
      const contentBase64 =
        fileBase64 ||
        bytesToBase64(new TextEncoder().encode(textDraft || `Revision notes for ${project.code}: ${fileName}`));
      await apiClient.uploadFileVersion({
        projectId: project.id,
        fileName: fileName.trim(),
        mime: fileMime || 'text/plain',
        contentBase64,
        ownerType: 'PROJECT',
        ownerId: project.id,
      });
      pushToast('Revision uploaded', `${fileName.trim()} scanned & SHA-256 hashed`, 'success');
      setUploadOpen(false);
      setFileBase64('');
      setTextDraft('');
      await loadDetail(project.id);
      setTab('files');
    } catch (err) {
      setActionError(extractErrorMessage(err, 'File upload rejected by server policy.'));
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadVersion = async (versionId: string, label: string) => {
    setActionError(null);
    try {
      const res = await apiClient.getFileDownloadUrl<{ url: string; expiresAt?: string }>(versionId);
      setDownloadNote(`Signed download link ready for ${label} (expires ${formatDateTime(res.expiresAt)}).`);
      pushToast('Download link issued', label, 'success');
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Could not generate signed download URL.'));
    }
  };

  const handleCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || !commentText.trim()) return;
    setActionError(null);
    try {
      await apiClient.addComment({
        projectId: project.id,
        refType: 'PROJECT',
        refId: project.id,
        body: commentText.trim(),
      });
      setCommentText('');
      pushToast('Comment posted', 'Saved to project discussion', 'success');
      await loadDetail(project.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Failed to post comment.'));
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || !memberEmail.trim()) return;
    setActionError(null);
    try {
      await apiClient.addProjectMember(project.id, {
        email: memberEmail.trim(),
        projectRole: memberRole,
      });
      setMemberEmail('');
      pushToast('Member added', memberEmail.trim(), 'success');
      await loadDetail(project.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Could not add member.'));
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!project) return;
    setActionError(null);
    try {
      await apiClient.removeProjectMember(project.id, userId);
      pushToast('Member removed', userMap.get(userId)?.name || userId, 'info');
      await loadDetail(project.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Could not remove member.'));
    }
  };

  const handleAddMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || !milestoneTitle.trim()) return;
    setActionError(null);
    try {
      await apiClient.addMilestone(project.id, {
        title: milestoneTitle.trim(),
        dueDate: milestoneDue,
        ownerId: apiActor?.user.id,
      });
      setMilestoneTitle('');
      pushToast('Milestone added', milestoneTitle.trim(), 'success');
      await loadDetail(project.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Could not create milestone.'));
    }
  };

  const handleReviewMilestone = async (milestoneId: string) => {
    if (!project) return;
    setActionError(null);
    try {
      await apiClient.reviewMilestone(milestoneId);
      pushToast('Milestone reviewed', 'Mentor review recorded', 'success');
      await loadDetail(project.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Only mentors or authorised leads can review milestones.'));
    }
  };

  const handleRequestPublicVisibility = async () => {
    if (!project) return;
    setActionError(null);
    try {
      await apiClient.changeProjectVisibility(project.id, project.visibility === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC');
      pushToast('Visibility request updated', 'Checked against IP Hold rules', 'success');
      await loadDetail(project.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Visibility change blocked by policy or IP Hold.'));
    }
  };

  return (
    <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-6">
      {/* Breadcrumb + Project Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 font-label text-xs font-semibold text-ink-muted dark:text-dark-on-surface-variant"
        >
          <button
            type="button"
            onClick={() => navigate('projects')}
            className="hover:text-ink dark:hover:text-dark-on-surface"
          >
            Projects
          </button>
          <span aria-hidden="true">/</span>
          <span className="font-mono text-ink dark:text-dark-on-surface">
            {project?.code || selectedProjectId || '—'}
          </span>
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          {apiProjects.length > 0 && (
            <select
              value={selectedProjectId}
              onChange={(e) => {
                setActiveProjectId(e.target.value);
                void loadDetail(e.target.value);
              }}
              aria-label="Switch project workspace"
              className="min-h-[38px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface max-w-xs"
            >
              {apiProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.title}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => selectedProjectId && void loadDetail(selectedProjectId)}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {(loadError || actionError) && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-tint border border-rose p-4 flex items-center justify-between gap-3 text-on-rose text-sm"
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{actionError || loadError}</span>
          </div>
          {actionError && (
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-xs font-label font-semibold underline"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {loading && !project ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
          Loading live project workspace...
        </div>
      ) : !project ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
          Select a project from the directory to open its workspace.
        </div>
      ) : (
        <>
          {/* Project Header Card */}
          <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div className="flex flex-col gap-3 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-label text-xs font-semibold ${
                      project.ipHold ? 'bg-ink text-lime' : 'bg-mint-tint text-on-mint'
                    }`}
                  >
                    {project.ipHold ? <Lock className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                    <span>{project.ipHold ? 'Protected · IP Hold' : humanizeCode(project.visibility || 'OPEN')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-electric-violet-tint dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-label text-xs font-semibold">
                    {humanizeCode(project.category)}
                  </span>
                  {project.currentHealthStatus && (
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-label text-xs font-semibold ${healthBadgeClass(
                        project.currentHealthStatus
                      )}`}
                    >
                      {humanizeCode(project.currentHealthStatus)}
                    </span>
                  )}
                </div>

                <h1 className="font-display text-3xl lg:text-[32px] font-bold text-ink dark:text-dark-on-surface leading-tight">
                  {project.title}
                </h1>
                <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant max-w-prose">
                  {project.abstract || 'No abstract recorded yet.'}
                </p>
              </div>

              <div className="flex flex-col sm:items-end gap-3 shrink-0">
                <div className="flex items-center gap-3">
                  <span className="font-label text-xs font-semibold text-ink-muted dark:text-dark-on-surface-variant">
                    Team ({members.length})
                  </span>
                  <div className="flex items-center -space-x-2">
                    {members.slice(0, 5).map((m) => {
                      const name = userMap.get(m.userId)?.name || m.userId;
                      return (
                        <span
                          key={m.id}
                          title={`${name} (${humanizeCode(m.projectRole)})`}
                          className="w-9 h-9 rounded-full bg-electric-violet text-white font-label text-xs font-bold flex items-center justify-center ring-2 ring-white dark:ring-dark-surface"
                        >
                          {getInitials(name)}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRequestPublicVisibility()}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-ink dark:text-dark-on-surface font-label text-xs font-semibold hover:bg-amber-tint"
                  >
                    {project.visibility === 'PUBLIC' ? <Lock className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                    <span>{project.visibility === 'PUBLIC' ? 'Make Private' : 'Request Public'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      setUploadOpen(true);
                    }}
                    className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold hover:-translate-y-0.5 transition-transform"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload Revision</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          {project.ipHold && (
            <div
              role="alert"
              className="rounded-2xl bg-amber-tint border border-amber p-4 flex items-start gap-3 text-on-amber"
            >
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="flex flex-col gap-0.5">
                <span className="font-label text-sm font-semibold">Patent novelty warning</span>
                <p className="font-body text-sm leading-relaxed">
                  Public visibility changes remain locked by the server while IP Hold is active to protect patent novelty prior to filing.
                </p>
              </div>
            </div>
          )}

          {/* Tabs */}
          <div
            className="border-b border-mist dark:border-dark-outline-variant flex items-center gap-2 overflow-x-auto"
            role="tablist"
            aria-label="Project sections"
          >
            {(
              [
                { id: 'overview', label: 'Overview & Team', count: members.length },
                { id: 'files', label: 'Files', count: files.length },
                { id: 'milestones', label: 'Milestones', count: milestones.length },
                { id: 'comments', label: 'Comments', count: comments.length },
                { id: 'ipr', label: 'IPR', count: iprRequests.length },
              ] as Array<{ id: WorkspaceTab; label: string; count?: number }>
            ).map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={`min-h-[44px] px-4 py-2 font-label text-sm font-semibold border-b-2 whitespace-nowrap flex items-center gap-2 transition-colors ${
                    active
                      ? 'text-electric-violet dark:text-dark-on-primary-container border-electric-violet'
                      : 'text-ink-muted dark:text-dark-on-surface-variant border-transparent hover:text-ink dark:hover:text-dark-on-surface'
                  }`}
                >
                  <span>{t.label}</span>
                  {typeof t.count === 'number' && (
                    <span className="px-2 py-0.5 rounded-full bg-electric-violet-tint dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-mono text-xs tabular-nums">
                      {t.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* FILES TAB */}
          {tab === 'files' && (
            <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-mist dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                    Version history
                  </h2>
                  <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant">
                    Every artifact is scanned and SHA-256 hashed on upload.
                  </p>
                </div>
                {downloadNote && (
                  <span className="text-xs font-mono text-mint bg-mint-tint text-on-mint px-3 py-1 rounded-full">
                    {downloadNote}
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-light-surface-container-low dark:bg-dark-surface-container border-b border-mist dark:border-dark-outline-variant">
                    <tr>
                      <th className="py-3 px-6 font-label text-xs font-semibold text-ink-muted">File &amp; Version</th>
                      <th className="py-3 px-4 font-label text-xs font-semibold text-ink-muted">Uploaded</th>
                      <th className="py-3 px-4 font-label text-xs font-semibold text-ink-muted">Scan Status</th>
                      <th className="py-3 px-4 font-label text-xs font-semibold text-ink-muted">SHA-256</th>
                      <th className="py-3 px-6 font-label text-xs font-semibold text-ink-muted text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-mist dark:divide-dark-outline-variant">
                    {files.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-10 text-center font-body text-sm text-ink-muted dark:text-dark-on-surface-variant"
                        >
                          No files uploaded yet. Click Upload Revision to seal your first artifact.
                        </td>
                      </tr>
                    ) : (
                      files.map((f) => {
                        const versions = f.versions ?? [];
                        const latest = versions[versions.length - 1];
                        const label = f.fileName || f.name || f.id;
                        const isZip = label.toLowerCase().endsWith('.zip');
                        const isCad = /\.(step|stl|cad|obj)$/i.test(label);
                        const FileIcon = isZip ? Archive : isCad ? FileCode2 : FileText;
                        const sizeLabel = latest?.sizeBytes
                          ? latest.sizeBytes > 1024 * 1024
                            ? `${(latest.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                            : `${Math.max(1, Math.round(latest.sizeBytes / 1024))} KB`
                          : '—';

                        return (
                          <tr key={f.id} className="hover:bg-light-surface-container-low/60 dark:hover:bg-dark-surface-container/60">
                            <td className="py-4 px-6">
                              <div className="flex items-center gap-3">
                                <FileIcon className={`w-5 h-5 shrink-0 ${isZip ? 'text-spark-coral' : 'text-electric-violet'}`} />
                                <div>
                                  <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                                    {label}
                                  </p>
                                  <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
                                    v{latest?.versionNo ?? latest?.version ?? versions.length} · {sizeLabel}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td className="py-4 px-4 font-mono text-xs text-ink-muted tabular-nums whitespace-nowrap">
                              {formatDateTime(latest?.createdAt)}
                            </td>
                            <td className="py-4 px-4">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-label text-xs font-semibold ${
                                  latest?.scanStatus === 'CLEAN'
                                    ? 'bg-mint-tint text-on-mint'
                                    : 'bg-amber-tint text-on-amber'
                                }`}
                              >
                                <BadgeCheck className="w-3.5 h-3.5" />
                                <span>{humanizeCode(latest?.scanStatus || 'PENDING')}</span>
                              </span>
                            </td>
                            <td className="py-4 px-4 font-mono text-xs text-ink dark:text-dark-on-surface tabular-nums whitespace-nowrap">
                              {latest?.sha256 ? shortHash(latest.sha256) : '—'}
                            </td>
                            <td className="py-4 px-6 text-right">
                              {latest?.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadVersion(latest.id, label)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface hover:bg-light-surface-container-low"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Link</span>
                                </button>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* OVERVIEW & TEAM TAB */}
          {tab === 'overview' && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-5">
                <div>
                  <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                    Repository Overview
                  </h2>
                  <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant leading-relaxed mt-1">
                    {project.abstract || 'No abstract recorded.'}
                  </p>
                </div>
                <JourneyPath
                  stageNumber={primaryIpr ? stageToJourneyNumber(primaryIpr.stage) : 1}
                  nextActor={primaryIpr ? humanizeCode(primaryIpr.stage) : 'Team'}
                />
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => navigate('monitoring')}
                    className="px-4 py-2 rounded-full border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold text-ink dark:text-dark-on-surface hover:bg-light-surface-container-low"
                  >
                    Open Repo Monitoring
                  </button>
                  {project.category === 'SOFTWARE' && (
                    <button
                      type="button"
                      onClick={() => navigate('understanding')}
                      className="px-4 py-2 rounded-full border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold text-ink dark:text-dark-on-surface hover:bg-light-surface-container-low"
                    >
                      Open Architecture Graph
                    </button>
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 flex flex-col gap-6">
                <div className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-3">
                  <h3 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Metadata
                  </h3>
                  <dl className="divide-y divide-mist dark:divide-dark-outline-variant text-sm">
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-ink-muted">Record Code</dt>
                      <dd className="font-mono text-xs text-ink dark:text-dark-on-surface">{project.code}</dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-ink-muted">Category</dt>
                      <dd className="font-label font-semibold text-ink dark:text-dark-on-surface">{humanizeCode(project.category)}</dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-ink-muted">Vertical</dt>
                      <dd className="font-label font-semibold text-ink dark:text-dark-on-surface">{humanizeCode(project.primaryVertical)}</dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-ink-muted">Visibility</dt>
                      <dd className="font-label font-semibold text-ink dark:text-dark-on-surface">{humanizeCode(project.visibility)}</dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-ink-muted">Linked Git</dt>
                      <dd className="font-mono text-xs text-ink dark:text-dark-on-surface truncate max-w-[180px]">
                        {project.gitUrl || 'Not linked'}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-4">
                  <h3 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Team Members ({members.length})
                  </h3>
                  <ul className="divide-y divide-mist dark:divide-dark-outline-variant">
                    {members.map((m) => {
                      const info = userMap.get(m.userId);
                      return (
                        <li key={m.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface truncate">
                              {info?.name || m.userId}
                            </p>
                            <p className="font-mono text-[11px] text-ink-muted truncate">
                              {humanizeCode(m.projectRole)}
                            </p>
                          </div>
                          {m.projectRole !== 'OWNER' && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember(m.userId)}
                              aria-label={`Remove ${info?.name || m.userId}`}
                              className="p-1.5 rounded-lg text-ink-muted hover:text-rose hover:bg-rose-tint/50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <form onSubmit={handleAddMember} className="flex flex-col gap-2 pt-2 border-t border-mist dark:border-dark-outline-variant">
                    <div className="flex gap-2">
                      <input
                        type="email"
                        required
                        value={memberEmail}
                        onChange={(e) => setMemberEmail(e.target.value)}
                        placeholder="Add teammate email..."
                        className="flex-1 min-h-[38px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                      />
                      <select
                        value={memberRole}
                        onChange={(e) => setMemberRole(e.target.value as 'CONTRIBUTOR' | 'CO_LEAD')}
                        className="min-h-[38px] px-2 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs"
                      >
                        <option value="CONTRIBUTOR">Contributor</option>
                        <option value="CO_LEAD">Co-Lead</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Add Member</span>
                    </button>
                  </form>
                </div>
              </div>
            </section>
          )}

          {/* MILESTONES TAB */}
          {tab === 'milestones' && (
            <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                  Milestones
                </h2>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {milestones.filter((m) => m.status === 'COMPLETED' || m.mentorReviewed).length} / {milestones.length} reviewed
                </span>
              </div>

              <form onSubmit={handleAddMilestone} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  required
                  value={milestoneTitle}
                  onChange={(e) => setMilestoneTitle(e.target.value)}
                  placeholder="Add milestone title..."
                  className="flex-1 min-w-[200px] min-h-[40px] px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
                />
                <input
                  type="date"
                  value={milestoneDue}
                  onChange={(e) => setMilestoneDue(e.target.value)}
                  className="min-h-[40px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs font-mono"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add</span>
                </button>
              </form>

              {milestones.length === 0 ? (
                <p className="font-body text-sm text-ink-muted py-4">No milestones added yet.</p>
              ) : (
                <ul className="divide-y divide-mist dark:divide-dark-outline-variant">
                  {milestones.map((m) => {
                    const done = m.status === 'COMPLETED' || Boolean(m.mentorReviewed);
                    return (
                      <li key={m.id} className="py-3.5 flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <CheckCircle2 className={`w-5 h-5 shrink-0 ${done ? 'text-mint' : 'text-mist dark:text-dark-outline'}`} />
                          <div>
                            <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                              {m.title}
                            </p>
                            <p className="font-mono text-xs text-ink-muted">
                              {userMap.get(m.ownerId)?.name || m.ownerId} · Due {formatShortDate(m.dueDate)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-full font-label text-xs font-semibold shrink-0 ${
                              done ? 'bg-mint-tint text-on-mint' : 'bg-amber-tint text-on-amber'
                            }`}
                          >
                            {done ? 'Reviewed' : humanizeCode(m.status)}
                          </span>
                          {!m.mentorReviewed && (
                            <button
                              type="button"
                              onClick={() => void handleReviewMilestone(m.id)}
                              className="px-3 py-1 rounded-full border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold hover:bg-light-surface-container-low"
                            >
                              Mark reviewed
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {/* COMMENTS TAB */}
          {tab === 'comments' && (
            <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-5">
              <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                Team &amp; Mentor Comments
              </h2>
              <form onSubmit={handleCommentSubmit} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Add a note for your team or faculty mentor..."
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface focus:border-electric-violet focus:outline-none focus:ring-[3px] focus:ring-electric-violet/25"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full bg-electric-violet text-white font-label text-sm font-semibold shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>Post note</span>
                </button>
              </form>

              <div className="flex flex-col gap-3">
                {comments.length === 0 ? (
                  <p className="font-body text-sm text-ink-muted py-6 text-center">No comments yet.</p>
                ) : (
                  comments.map((c) => {
                    const authorId = c.authorId || c.createdBy || '';
                    const authorName = userMap.get(authorId)?.name || authorId || 'Member';
                    return (
                      <article
                        key={c.id}
                        className="p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant flex items-start gap-3"
                      >
                        <span className="w-9 h-9 rounded-full bg-electric-violet text-white font-label text-xs font-bold flex items-center justify-center shrink-0">
                          {getInitials(authorName)}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                              {authorName}
                            </span>
                            <span className="font-mono text-xs text-ink-muted">
                              · {formatDateTime(c.createdAt)}
                            </span>
                            {c.refType && (
                              <span className="px-2 py-0.5 rounded-full bg-electric-violet-tint text-light-on-primary-container font-label text-[11px] font-semibold">
                                {humanizeCode(c.refType)}
                              </span>
                            )}
                          </div>
                          <p className="font-body text-sm text-ink dark:text-dark-on-surface mt-1 leading-relaxed whitespace-pre-wrap">
                            {c.body}
                          </p>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* IPR TAB */}
          {tab === 'ipr' && (
            <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs text-electric-violet dark:text-dark-on-primary-container">
                    <ShieldCheck className="w-4 h-4" />
                    <span>{project.code} · {humanizeCode(project.category)}</span>
                  </span>
                  <h2 className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface">
                    Linked IPR Requests ({iprRequests.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('ipr', primaryIpr?.id || project.id)}
                  className="min-h-[42px] px-5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
                >
                  Open IPR Hub
                </button>
              </div>

              {iprRequests.length === 0 ? (
                <p className="font-body text-sm text-ink-muted">
                  No IPR requests created for this project yet. Open the IPR Hub to file a new invention disclosure.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {iprRequests.map((r) => (
                    <div
                      key={r.id}
                      className="p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant flex flex-col gap-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-ink-muted">{r.code}</span>
                        <span className={`px-2.5 py-0.5 rounded-full font-label text-[11px] font-semibold ${stageBadgeClass(r.stage)}`}>
                          {humanizeCode(r.stage)}
                        </span>
                      </div>
                      <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                        {r.ideaForm?.title || humanizeCode(r.type)}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => navigate('ipr', r.id)}
                          className="px-3 py-1.5 rounded-full border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold"
                        >
                          Details
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate('editor', r.id)}
                          className="px-3 py-1.5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
                        >
                          Draft Editor
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate('review', r.id)}
                          className="px-3 py-1.5 rounded-full border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold"
                        >
                          Review
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* Upload Revision Modal */}
      {uploadOpen && project && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
          onClick={() => setUploadOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant shadow-xl p-6 flex flex-col gap-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                  Upload Revision
                </h2>
                <p className="font-body text-xs text-ink-muted mt-0.5">
                  Uploads directly to the portal file pipeline with SHA-256 verification.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                aria-label="Close upload dialog"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:bg-light-surface-container-low"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="flex flex-col gap-4">
              <label className="border-2 border-dashed border-mist dark:border-dark-outline-variant rounded-xl p-4 text-center cursor-pointer hover:border-electric-violet transition-colors">
                <input type="file" onChange={handleFilePick} className="sr-only" />
                <Upload className="w-6 h-6 text-electric-violet mx-auto mb-1.5" />
                <span className="font-label text-xs font-semibold text-ink dark:text-dark-on-surface block">
                  {fileBase64 ? `Selected: ${fileName}` : 'Choose a local file to upload (optional)'}
                </span>
              </label>

              <div className="flex flex-col gap-1.5">
                <label className="font-label text-xs font-semibold text-ink dark:text-dark-on-surface">
                  Filename
                </label>
                <input
                  required
                  type="text"
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  className="min-h-[42px] px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant font-mono text-xs text-ink dark:text-dark-on-surface"
                />
              </div>

              {!fileBase64 && (
                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-xs font-semibold text-ink dark:text-dark-on-surface">
                    Text content (if no file selected)
                  </label>
                  <textarea
                    rows={3}
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                    placeholder="Enter revision notes or specification text..."
                    className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs text-ink dark:text-dark-on-surface"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  className="min-h-[42px] px-4 rounded-full border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="min-h-[42px] px-5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold disabled:opacity-60"
                >
                  {uploading ? 'Uploading...' : 'Upload & Hash'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
