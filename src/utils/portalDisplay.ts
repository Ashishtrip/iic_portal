// Shared human-readable formatting helpers and live API types for IIC Portal pages.

export interface ReferenceData {
  programmes: Array<{ id: string; code: string; name: string }>;
  verticals: Array<{ id: string; code: string; name: string }>;
  themes: Array<{ id: string; code?: string; name: string }>;
  departments: Array<{ id: string; code?: string; name: string }>;
  demoAccounts: Array<{ id: string; name: string; email: string; initials?: string; roles?: string[] }>;
}

export interface LiveIprRequest {
  id: string;
  code: string;
  projectId: string;
  programmeId?: string;
  departmentId?: string;
  category?: string;
  type: string;
  route?: string | null;
  workKind?: string | null;
  stage: string;
  status?: string;
  applicantType?: string | null;
  expertId?: string | null;
  expertMatchWarning?: string | null;
  officialNumber?: string | null;
  filedOn?: string | null;
  postFilingStatus?: string | null;
  holdReason?: string | null;
  draft2ExpertApproved?: boolean;
  draft2CoordinatorApproved?: boolean;
  dossierHash?: string | null;
  dossierGeneratedAt?: string | null;
  updatedAt?: string;
  createdAt?: string;
  ideaForm?: {
    title?: string;
    problem?: string;
    solution?: string;
    novelty?: string;
    applications?: string;
  };
  priorArt?: {
    notes?: string;
    references?: string[];
    searchedAt?: string;
  } | null;
  routingRecommendation?: string | null;
}

export function humanizeCode(code: string | null | undefined): string {
  if (!code) return '—';
  return code
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function getInitials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function stageToJourneyNumber(stage: string | null | undefined): 1 | 2 | 3 | 4 | 5 {
  switch (stage) {
    case 'DRAFT_IDEA':
    case 'IDEA_SUBMITTED':
    case 'IDEA_RETURNED':
      return 1;
    case 'IDEA_APPROVED':
    case 'DRAFT1_SUBMITTED':
    case 'DRAFT1_RETURNED':
      return 2;
    case 'DRAFT1_ACCEPTED':
    case 'DRAFT2_SUBMITTED':
    case 'DRAFT2_RETURNED':
      return 3;
    case 'DRAFT2_APPROVED':
    case 'FILING_READY':
      return 4;
    case 'FILED':
    case 'CLOSED':
      return 5;
    default:
      return 1;
  }
}

export function stageProgressPct(stage: string | null | undefined): number {
  switch (stage) {
    case 'DRAFT_IDEA':
      return 10;
    case 'IDEA_SUBMITTED':
      return 20;
    case 'IDEA_RETURNED':
      return 15;
    case 'IDEA_APPROVED':
      return 35;
    case 'DRAFT1_SUBMITTED':
      return 45;
    case 'DRAFT1_RETURNED':
      return 40;
    case 'DRAFT1_ACCEPTED':
      return 60;
    case 'DRAFT2_SUBMITTED':
      return 70;
    case 'DRAFT2_RETURNED':
      return 65;
    case 'DRAFT2_APPROVED':
      return 85;
    case 'FILING_READY':
      return 92;
    case 'FILED':
    case 'CLOSED':
      return 100;
    default:
      return 20;
  }
}

export function healthBadgeClass(status: string | null | undefined): string {
  switch (status) {
    case 'ON_TRACK':
    case 'HEALTHY':
      return 'bg-mint-tint text-on-mint';
    case 'AT_RISK':
    case 'STALLED':
    case 'NEEDS_ATTENTION':
      return 'bg-amber-tint text-on-amber';
    case 'BLOCKED':
    case 'CRITICAL':
      return 'bg-rose-tint text-on-rose';
    default:
      return 'bg-light-surface-container-low dark:bg-dark-surface-container text-ink-muted dark:text-dark-on-surface-variant';
  }
}

export function stageBadgeClass(stage: string | null | undefined): string {
  if (!stage) return 'bg-light-surface-container-low text-ink-muted';
  if (stage.includes('RETURNED') || stage === 'PUT_ON_HOLD' || stage === 'WITHDRAWN') {
    return 'bg-rose-tint text-on-rose';
  }
  if (stage === 'FILED' || stage === 'CLOSED' || stage === 'DRAFT2_APPROVED' || stage === 'FILING_READY') {
    return 'bg-mint-tint text-on-mint';
  }
  if (stage.includes('SUBMITTED')) {
    return 'bg-amber-tint text-on-amber';
  }
  return 'bg-electric-violet-tint dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container';
}

export function extractErrorMessage(err: unknown, fallback = 'Request failed. Please try again.'): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
