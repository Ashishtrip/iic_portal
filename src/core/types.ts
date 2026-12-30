// Complete framework-free relational data model for the IIC Innovation and IPR Portal.
// Mirrors PostgreSQL/Firestore schema; every persisted record carries BaseEntity fields.

export type Role =
  | 'STUDENT_OWNER'
  | 'TEAM_MEMBER'
  | 'FACULTY_MENTOR'
  | 'INNOVATION_HEAD'
  | 'VERTICAL_LEAD'
  | 'IPR_COORDINATOR'
  | 'IP_EXPERT'
  | 'CONVENER'
  | 'VICE_PRESIDENT'
  | 'PRESIDENT'
  | 'SUPER_ADMIN';

export type ProjectRole = 'OWNER' | 'CONTRIBUTOR' | 'VIEWER' | 'MENTOR';

export type ScopeType = 'INSTITUTE' | 'PROGRAMME' | 'VERTICAL' | 'CATEGORY' | 'PROJECT';

export type TermType = 'SEMESTER' | 'TRIMESTER' | 'YEAR';

export type ProgrammeLevel = 'UG' | 'PG';

export type ProjectCategory = 'SOFTWARE' | 'HARDWARE' | 'THESIS_WHITE_PAPER';

export type VerticalCode = 'STARTUP' | 'INNOVATION' | 'IPR' | 'RD';

export type IprWorkKind = 'SOFTWARE_CODE' | 'HARDWARE_DEVICE' | 'LITERARY_WORK';

export type RoutingScreeningFlag =
  | 'NONE'
  | 'NOT_ELIGIBLE_FOR_PATENT_LIKELY'
  | 'DISCLOSURE_RISK_PLANNED_PUBLICATION'
  | 'CONSIDER_DUAL_PATENT_AND_COPYRIGHT';

export type DobBand = 'UNDER_18' | '18_PLUS';

export type UserStatus = 'ACTIVE' | 'INVITED' | 'DEACTIVATED';

export type ProjectStatus = 'IDEA' | 'BUILDING' | 'PROTOTYPE' | 'COMPLETED';

export type Visibility = 'PRIVATE' | 'INSTITUTE' | 'PUBLIC_SHOWCASE';

export type ScanStatus = 'PENDING' | 'CLEAN' | 'INFECTED' | 'QUARANTINED_CONFIDENTIAL';

export type IprType = 'PATENT' | 'COPYRIGHT';

export type TriageOutcome = 'PATENT' | 'COPYRIGHT' | 'TRADE_SECRET' | 'NOT_ELIGIBLE';

export type ApplicantType = 'STUDENT' | 'INSTITUTE' | 'JOINT';

export type IprStage =
  | 'DRAFT_IDEA'
  | 'IDEA_SUBMITTED'
  | 'IDEA_APPROVED'
  | 'IDEA_RETURNED'
  | 'DRAFT1_SUBMITTED'
  | 'DRAFT1_ACCEPTED'
  | 'DRAFT1_RETURNED'
  | 'DRAFT2_SUBMITTED'
  | 'DRAFT2_APPROVED'
  | 'DRAFT2_RETURNED'
  | 'FILING_READY'
  | 'FILED'
  | 'CLOSED'
  | 'ON_HOLD'
  | 'WITHDRAWN';

export type PostFilingStatus =
  | 'FILED'
  | 'PUBLISHED'
  | 'EXAMINATION_REPORT'
  | 'OBJECTION'
  | 'GRANTED'
  | 'REGISTERED'
  | 'WITHDRAWN'
  | 'ABANDONED';

export type SectionFieldType =
  | 'RICH_TEXT'
  | 'SHORT_TEXT'
  | 'LIST'
  | 'FIGURE'
  | 'TABLE'
  | 'DATE'
  | 'CHOICE';

export type ValidationSeverity = 'BLOCKING' | 'ADVISORY';

export type VerificationStatus =
  | 'LAW_FIRM_SOURCE'
  | 'OFFICIAL_FAQ'
  | 'UNVERIFIED'
  | 'CONFLICTING';

export type ApprovalType =
  | 'SHOWCASE'
  | 'IP_RELEASE'
  | 'EXTERNAL_COLLABORATOR'
  | 'SCOPE_REQUEST';

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type ConsentPurpose =
  | 'DPDP_NOTICE'
  | 'TERMS_OF_USE'
  | 'PUBLIC_SHOWCASE_NAME'
  | 'PUBLIC_SHOWCASE_PHOTO'
  | 'MESSAGING_EMAIL'
  | 'GUARDIAN_CONSENT'
  | 'GIT_METADATA_MONITORING'
  | 'UNDERSTANDING_ANALYSIS';

export type ErasureRequestType = 'ACCESS' | 'CORRECTION' | 'ERASURE';

export type IicCategory = 'IIC_CALENDAR' | 'MIC_DRIVEN' | 'CELEBRATION' | 'SELF_DRIVEN';

export interface BaseEntity {
  id: string;
  instituteId: string;
  createdAt: string; // ISO-8601 UTC
  updatedAt: string; // ISO-8601 UTC
  createdBy: string;
}

export interface Institute extends BaseEntity {
  name: string;
  code: string;
  allowedEmailDomains: string[];
  currentIicCycle: string;
  stalledThresholdDays: number;
  signatureMethod: 'IN_APP_HASH' | 'SIGNED_PDF_UPLOAD';
  similarityThresholdPct: number | null; // Optional college-configured advisory threshold (blank by default)
  retentionConfig: RetentionSchedule;
}

export interface RetentionSchedule {
  activeProjectsYearsAfterEnrollment: number;
  iprRecordsYearsAfterClose: number;
  auditLogsMinDays: number;
  evidenceExportsDays: number;
  dpdpRequestResponseDays: number;
  note: string;
}

// Optional school/department grouping above Programmes (kept for hierarchy only, not engineering branches).
export interface Department extends BaseEntity {
  name: string;
  code: string;
}

// Configurable Programme entity replacing the old engineering department scope model.
export interface Programme extends BaseEntity {
  code: string; // e.g. BBA, BCA, BAECO, MCA, PGDM
  name: string;
  level: ProgrammeLevel;
  durationYears: number; // Admin-editable, never hard-coded
  termType: TermType; // PGDM typically TRIMESTER, others SEMESTER
  termsPerYear: number;
  calendarYearEndMmDd: string; // e.g. "05-31" or "04-30" for programme-aware archiving
  stalledThresholdDays: number | null; // null = inherit institute default
  active: boolean;
  schoolOrDepartmentId?: string | null; // Optional school/department grouping
}

// Admin-extendable Vertical entity (workflow & reporting lens on the same project record).
export interface Vertical extends BaseEntity {
  code: VerticalCode | string;
  name: string;
  description: string;
  active: boolean;
  milestoneTemplate: Array<{ title: string; order: number; description?: string }>;
}

// Kept as plain project tag/domain reference data (no longer a scope type).
export interface Theme extends BaseEntity {
  name: string;
  code: string;
  description: string;
}

export type MetadataFieldType =
  | 'TEXT'
  | 'TEXTAREA'
  | 'SELECT'
  | 'MULTI_SELECT'
  | 'TAGS'
  | 'BOOLEAN'
  | 'NUMBER'
  | 'URL'
  | 'DATE'
  | 'FILE_REF'
  | 'TABLE';

export interface MetadataFieldSchema {
  key: string;
  label: string;
  type: MetadataFieldType;
  required: boolean;
  options?: string[];
  maxWords?: number;
  min?: number;
  max?: number;
  note?: string;
  tableColumns?: Array<{ key: string; label: string; type: 'TEXT' | 'NUMBER' }>;
  dependsOn?: { key: string; equals: unknown };
}

export interface MetadataSchema extends BaseEntity {
  targetType: 'CATEGORY' | 'VERTICAL';
  targetCode: string; // e.g. SOFTWARE, HARDWARE, THESIS_WHITE_PAPER, STARTUP, INNOVATION, IPR, RD
  version: number;
  title: string;
  description: string;
  fields: MetadataFieldSchema[];
  allowedFileExtensions?: string[]; // Per-category file allow-list extensions
  active: boolean;
}

export interface BomItem {
  item: string;
  quantity: number | string;
  source: string;
  approxCost: number;
}

export interface StudentProfile extends BaseEntity {
  userId: string;
  programmeId: string;
  batchYear: number;
  currentYear: number;
  currentTerm: number;
  termType: TermType;
  enrolmentNo: string;
}

export interface ExpertProfile extends BaseEntity {
  userId: string;
  domains: string[];
  categories: ProjectCategory[];
  maxActiveReviews: number;
  active: boolean;
  bio?: string;
}

export interface User extends BaseEntity {
  email: string;
  name: string;
  initials: string;
  programmeId: string; // Primary programme (students/faculty)
  coProgrammeIds?: string[]; // Optional linked programmes for cross-programme faculty mentors
  linkedVerticals?: string[]; // Optional verticals a faculty mentor is associated with
  departmentId?: string; // Optional school/department grouping
  studentProfile?: {
    programmeId: string;
    batchYear: number;
    currentYear: number;
    currentTerm: number;
    termType: TermType;
    enrolmentNo: string;
  };
  status: UserStatus;
  dobBand: DobBand;
  isExternal: boolean;
  mfaVerified: boolean;
  deletedAt: string | null;
  authSubject: string;
}

// Mutable PII lookup table keyed by userId. Keeps hash-chained audit_events strictly PII-free
// and immutable even after DPDP erasure requests.
export interface UserProfile extends BaseEntity {
  userId: string;
  email: string;
  name: string;
  initials: string;
  erased: boolean;
  erasedAt: string | null;
}

export interface RoleAssignment extends BaseEntity {
  userId: string;
  role: Role;
  scopeType: ScopeType;
  scopeId: string;
  // A role assignment may combine at most ONE programme scope and ONE vertical scope.
  programmeId?: string | null;
  verticalId?: string | null;
  category?: ProjectCategory | null;
  startsOn: string; // IST calendar date YYYY-MM-DD
  endsOn: string | null; // IST calendar date YYYY-MM-DD (default 31 Aug of IIC cycle)
  grantedBy: string;
  reason?: string;
}

export interface Grant extends BaseEntity {
  granteeId: string;
  resourceType: 'IPR_REQUEST' | 'IPR_DRAFT' | 'PROJECT' | 'UNDERSTANDING_RUN';
  resourceId: string;
  permission:
    | 'ipr.draft.read'
    | 'ipr.draft.write'
    | 'ipr.review'
    | 'attorney.view'
    | 'understanding.read_detail'
    | 'understanding.export'
    | 'understanding.policy.override';
  expiresAt: string; // ISO-8601 UTC
  grantedBy: string;
  reason: string;
  isBreakGlass: boolean;
}

export interface SessionActor {
  user: User;
  roleAssignments: RoleAssignment[];
  projectRoles: Record<string, ProjectRole>; // projectId -> ProjectRole
  grants: Grant[];
  mfaClaim: boolean;
  sessionId: string;
  ip: string;
}

export interface ShowcaseSnapshot {
  approvedAt: string;
  approvedBy: string;
  title: string;
  abstract: string;
  themeId: string;
  themeName: string;
  programmeId: string;
  programmeName: string;
  departmentName?: string;
  category: ProjectCategory;
  primaryVertical: string;
  verticals: string[];
  tags: string[];
  thesisPublicationWarning?: string | null;
  approvedImages: Array<{ fileId: string; fileName: string; caption: string; url?: string }>;
  teamDisplay: Array<{
    userId: string;
    name: string;
    role: ProjectRole;
    redactedMinor: boolean;
    photoAllowed: boolean;
  }>;
}

export interface Project extends BaseEntity {
  code: string;
  title: string;
  abstract: string;
  domain: string;
  themeId: string; // Plain project tag/domain reference (no longer a scope type)
  sdgTags: string[];
  techTags: string[];
  programmeId: string; // PRIMARY programme
  coProgrammeIds: string[]; // Co-programmes for cross-programme teams
  departmentId?: string; // Optional school/department grouping above programmes
  category: ProjectCategory; // Required at creation; locked once files or IPR requests exist
  categoryMetadata: Record<string, unknown>; // Validated against MetadataSchema (CATEGORY)
  primaryVertical: VerticalCode | string;
  secondaryVerticals: string[]; // Auto-includes 'IPR' when any IPR request exists
  verticalMetadata: Record<string, unknown>; // Validated against MetadataSchema (VERTICAL)
  academicYear: string;
  term?: number; // Semester/trimester number within academic year
  status: ProjectStatus;
  visibility: Visibility;
  ipHold: boolean;
  ipHoldReleasedAt: string | null;
  ipHoldReleaseNumber: string | null;
  gitUrl: string | null;
  gitVisibility: 'UNKNOWN' | 'PUBLIC' | 'PRIVATE';
  archived: boolean;
  archivedAt: string | null;
  lastActivityAt: string; // ISO-8601 UTC
  lastMeaningfulActivityAt?: string | null; // ISO-8601 UTC (filtered by ActivityProfile)
  currentHealthStatus?: HealthStatus;
  shareCheckInSummaryWithHeads?: boolean;
  ipHoldPublicRepoAlert?: boolean;
  stalled: boolean;
  showcaseSnapshot: ShowcaseSnapshot | null;
  deletedAt: string | null;
}

export interface ProjectMember extends BaseEntity {
  projectId: string;
  userId: string;
  projectRole: ProjectRole;
  isExternal: boolean;
  ownerApproved: boolean;
  mentorApproved: boolean;
  active: boolean;
  removedAt: string | null;
}

export interface Milestone extends BaseEntity {
  projectId: string;
  title: string;
  ownerId: string;
  dueDate: string; // IST calendar date YYYY-MM-DD
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  mentorReviewed: boolean;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

export interface Comment extends BaseEntity {
  projectId: string;
  refType: 'PROJECT' | 'FILE' | 'MILESTONE' | 'DRAFT';
  refId: string;
  authorId: string;
  body: string;
  mentions: string[];
  // Anchored comment metadata (for Draft reviews)
  draftVersionId?: string;
  sectionKey?: string;
  charStart?: number;
  charEnd?: number;
  resolved?: boolean;
}

export interface FileRecord extends BaseEntity {
  ownerType: 'PROJECT' | 'IPR_REQUEST';
  ownerId: string;
  projectId: string;
  name: string;
  currentVersionId: string | null;
  quarantinedFlaggedBy: string | null;
  quarantineReason: string | null;
}

export interface FileVersion extends BaseEntity {
  fileId: string;
  projectId: string;
  versionNo: number;
  storageKey: string;
  size: number;
  mime: string;
  sha256: string;
  uploaderId: string;
  scanStatus: ScanStatus;
  scanDetail: string;
  uploadedAt: string; // UTC ISO
  restoredFromVersionId: string | null;
}

export interface PublicDisclosureEntry {
  channel: 'PUBLIC_REPO' | 'REPORT' | 'PAPER' | 'POSTER' | 'COMPETITION' | 'OTHER';
  date: string; // IST calendar date YYYY-MM-DD
  venue: string;
  details: string;
}

export interface IdeaFormData {
  type: IprType;
  workKind?: IprWorkKind;
  title: string;
  problem: string;
  existingSolutions: string;
  whatIsNew: string;
  howItWorks: string;
  developmentStage: ProjectStatus;
  fundingOrSponsor: string;
  ownershipDeclaration: string;
  collegeResourcesUsed: string;
  facultyGuideId: string;
  applicantTypeRequest: ApplicantType;
  priorPublicDisclosures: PublicDisclosureEntry[];
  hasPriorDisclosure: boolean;
  isSoftwareRelated: boolean;
  softwareTechnicalProblem?: string;
  softwareTechnicalEffect?: string;
  isBusinessMethodOrProcess?: boolean;
  hasEmbeddedSoftware?: boolean;
  plannedPublicationDate?: string;
  plannedPublicationVenue?: string;
}

export interface IprRoutingRule extends BaseEntity {
  category: ProjectCategory;
  defaultRoute: IprType;
  defaultWorkKind: IprWorkKind;
  title: string;
  notesShownToStudent: string;
  considerAlso: string[]; // e.g. ['DESIGN_FUTURE', 'TRADE_SECRET']
  needsLegalReview: boolean;
  lastVerifiedOn: string; // IST calendar date YYYY-MM-DD
  sourceNote: string;
  active: boolean;
}

export interface PriorArtRecord {
  queries: string[];
  sourcesSearched: string[];
  searchedOn: string; // IST calendar date YYYY-MM-DD
  findings: string;
  externalLinks: string[];
}

export interface IprRequest extends BaseEntity {
  code: string;
  projectId: string;
  programmeId: string; // Mirrors project.programmeId
  departmentId?: string; // Optional grouping
  themeId: string;
  category: ProjectCategory;
  type: IprType;
  route: IprType; // Mirrors active decided route ('PATENT' | 'COPYRIGHT')
  workKind: IprWorkKind; // 'SOFTWARE_CODE' | 'HARDWARE_DEVICE' | 'LITERARY_WORK'
  routingRecommendation: IprType | null;
  routingScreeningFlags: RoutingScreeningFlag[];
  routingOverrideReason: string | null;
  publicationDisclosureOverrideReason: string | null;
  triageOutcome: TriageOutcome | null;
  stage: IprStage;
  status: 'OPEN' | 'ON_HOLD' | 'CLOSED' | 'WITHDRAWN';
  applicantType: ApplicantType;
  templateVersionId: string;
  expertId: string | null;
  expertMatchWarning?: string | null;
  officialNumber: string | null;
  filedOn: string | null; // IST calendar date YYYY-MM-DD
  postFilingStatus: PostFilingStatus | null;
  holdReason: string | null;
  ipHoldReleasedIndividually?: boolean;
  ipHoldReleaseNumber?: string | null;
  ideaForm: IdeaFormData;
  disclosureFlagged: boolean;
  priorArt: PriorArtRecord | null;
  draft2ExpertApproved: boolean;
  draft2CoordinatorApproved: boolean;
  dossierHash: string | null;
  dossierGeneratedAt: string | null;
  dossierHtml: string | null;
}

export interface IprInventor extends BaseEntity {
  requestId: string;
  userId: string | null;
  externalName: string | null;
  externalEmail: string | null;
  contribution: string;
  confirmedAt: string | null; // UTC ISO
  confirmedHash: string | null;
  signatureMethod: 'IN_APP_HASH' | 'SIGNED_PDF_UPLOAD';
}

export interface ValidationIssue {
  validator: string;
  sectionKey: string;
  severity: ValidationSeverity;
  message: string;
}

export interface ValidationResult {
  passed: boolean; // true when zero BLOCKING issues
  blockingCount: number;
  advisoryCount: number;
  issues: ValidationIssue[];
  counts: Record<string, { words: number; chars: number }>;
  checkedAt: string;
}

export interface DraftFigure {
  figureNo: number;
  fileId: string;
  caption: string;
  sha256: string;
}

export interface IprDraft extends BaseEntity {
  requestId: string;
  projectId: string;
  draftNo: 1 | 2;
  versionNo: number;
  templateVersionId: string;
  contentJson: Record<string, string>;
  figures: DraftFigure[];
  contentHash: string | null; // SHA-256 over canonical content + figures
  submittedAt: string | null;
  locked: boolean;
  optimisticVersion: number;
  lastValidation: ValidationResult | null;
}

export interface IprReview extends BaseEntity {
  requestId: string;
  draftId: string;
  reviewerId: string;
  reviewerRole: Role;
  checklistJson: Record<string, boolean>;
  decision: 'ACCEPT' | 'APPROVE' | 'RETURN' | 'RECOMMEND';
  comment: string;
}

export interface TemplateSection {
  key: string;
  label: string;
  type: SectionFieldType;
  required: boolean;
  maxWords?: number;
  maxChars?: number;
  helpText: string;
  goodExample: string;
  badExample: string;
  sourceRef: string;
  validators: string[];
  choices?: string[];
}

export interface TemplateVersion extends BaseEntity {
  templateKey: string;
  filingType: IprType;
  category?: ProjectCategory; // Optional category-specific specialization (SOFTWARE, HARDWARE, THESIS_WHITE_PAPER)
  stage: 1 | 2; // Draft 1 or Draft 2
  version: number;
  title: string;
  notice: string; // e.g. "Starter format, replace with college formats"
  sections: TemplateSection[];
  effectiveFrom: string; // IST calendar date
  effectiveTo: string | null;
  published: boolean;
  publishedAt: string | null;
}

export interface DeadlineRule extends BaseEntity {
  filingType: IprType;
  triggerEvent: 'PROVISIONAL_FILED' | 'APPLICATION_FILED' | 'FIRST_EXAMINATION_REPORT' | 'DIARY_NUMBER_ISSUED';
  offsetValue: number;
  offsetUnit: 'DAYS' | 'MONTHS' | 'YEARS';
  label: string;
  sourceUrl: string;
  lastVerifiedOn: string; // IST calendar date YYYY-MM-DD
  verificationStatus: VerificationStatus;
  notes: string;
}

export interface FeeRule extends BaseEntity {
  filingType: IprType;
  formCode: string;
  applicantTier: 'NATURAL_PERSON_OR_EDU' | 'OTHER' | 'GOODS_ARTISTIC' | 'NO_FEE';
  amountInr: number;
  label: string;
  sourceUrl: string;
  lastVerifiedOn: string; // IST calendar date YYYY-MM-DD
  verificationStatus: VerificationStatus;
  notes: string;
}

export interface ComputedDeadline {
  ruleId: string;
  label: string;
  dueDate: string; // IST calendar date YYYY-MM-DD
  daysRemaining: number;
  overdue: boolean;
  reminderBucket: 30 | 14 | 3 | 0 | null;
  stale: boolean;
  verificationStatus: VerificationStatus;
  sourceUrl: string;
  lastVerifiedOn: string;
}

export interface RubricConfig extends BaseEntity {
  cycle: string; // e.g. "2026-27"
  active: boolean;
  yearStart: string; // "2026-09-01"
  yearEnd: string; // "2027-08-31"
  quarters: Array<{ name: 'Q1' | 'Q2' | 'Q3' | 'Q4'; start: string; end: string }>;
  categories: Array<{ code: IicCategory; label: string; weightPct: number }>;
  notes: string;
}

export interface Approval extends BaseEntity {
  type: ApprovalType;
  subjectId: string; // projectId, memberId, or requestId
  projectId: string | null;
  programmeId: string | null;
  verticalId?: string | null;
  category?: ProjectCategory | null;
  departmentId?: string | null;
  themeId: string | null;
  title: string;
  description: string;
  warning?: string | null;
  requestedBy: string;
  approverRole: Role;
  status: ApprovalStatus;
  comment: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  payload: Record<string, unknown>;
}

export interface AuditEvent extends BaseEntity {
  actorId: string;
  actorName: string;
  actorRole: Role | 'SYSTEM';
  action: string;
  recordType: string;
  recordId: string;
  at: string; // UTC ISO
  ip: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  prevHash: string;
  hash: string;
  anonymised?: boolean;
}

export interface ConsentRecord extends BaseEntity {
  userId: string;
  purpose: ConsentPurpose;
  guardianRef: string | null;
  givenAt: string; // UTC ISO
  withdrawnAt: string | null;
  policyVersion: string;
}

export interface DataPrincipalRequest extends BaseEntity {
  userId: string;
  type: ErasureRequestType;
  details: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED';
  dueBy: string; // IST calendar date (90-day DPDP clock)
  resolvedAt: string | null;
}

export interface NotificationRecord extends BaseEntity {
  userId: string;
  type:
    | 'PROJECT_MEMBER_ADDED'
    | 'COMMENT_MENTION'
    | 'IPR_STAGE_CHANGED'
    | 'REVIEW_OVERDUE'
    | 'FILING_DEADLINE'
    | 'SCOPE_EXPIRING'
    | 'SHOWCASE_APPROVAL_NEEDED'
    | 'SECURITY_BREAK_GLASS'
    | 'FILE_QUARANTINED'
    | 'GIT_PUBLIC_WARNING'
    | 'CHECKIN_DUE'
    | 'CHECKIN_OVERDUE'
    | 'CHECKIN_COMPLETED'
    | 'IP_HOLD_PUBLIC_REPO'
    | 'GIT_VISIBILITY_FLIP'
    | 'GITHUB_SYNC_FAILING'
    | 'UNMAPPED_CONTRIBUTOR'
    | 'FAIRNESS_FLAG_TASK'
    | 'UNDERSTANDING_RUN_COMPLETED'
    | 'UNDERSTANDING_RUN_FAILED'
    | 'UNDERSTANDING_SECRET_REDACTED'
    | 'UNDERSTANDING_BUDGET_REACHED'
    | 'PROJECT_SLOWING'
    | 'PROJECT_STALLED'
    | 'PROJECT_AT_RISK';
  title: string;
  body: string;
  mandatory: boolean; // IPR stage changes & deadline reminders cannot be disabled
  read: boolean;
  emailQueued: boolean;
  refType?: string;
  refId?: string;
}

export interface NotificationPreference extends BaseEntity {
  userId: string;
  emailComments: boolean;
  emailWeeklyDigest: boolean;
  emailScopeWarnings: boolean;
  // Note: emailIprStageChanges and emailDeadlines are always forced true.
}

export interface JobRun extends BaseEntity {
  jobName:
    | 'scan_file'
    | 'build_dossier'
    | 'build_export'
    | 'deadline_reminders'
    | 'review_sla'
    | 'stalled_projects'
    | 'scope_expiry'
    | 'git_visibility_check'
    | 'audit_chain_verify'
    | 'retention_review'
    | 'github_sync'
    | 'activity_backfill'
    | 'checkin_scheduler'
    | 'checkin_reminders'
    | 'contribution_build'
    | 'fairness_flags'
    | 'health_compute'
    | 'github_webhook_cleanup'
    | 'understanding_analyze'
    | 'understanding_import'
    | 'understanding_tool_runner';
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  startedAt: string;
  finishedAt: string | null;
  summary: string;
  details: Record<string, unknown>;
}

export interface EvidenceExport extends BaseEntity {
  kind: 'EVIDENCE_PACK' | 'YUKTI_PROJECT' | 'AUDIT_CSV';
  cycle: string;
  quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'ALL';
  category: IicCategory | 'ALL';
  programmeId?: string | 'ALL';
  verticalId?: string | 'ALL';
  projectCategory?: ProjectCategory | 'ALL';
  generatedBy: string;
  filters: Record<string, unknown>;
  expiresAt: string; // 30 days after generation
  rowCount: number;
  pdfHtml: string;
  csvContent: string;
  sha256: string;
}

export interface IdempotencyRecord {
  key: string;
  actorId: string;
  action: string;
  resultJson: string;
  createdAt: string;
}

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: unknown;
  requestId: string;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  totalInScope: number;
}

export interface DomainEvent {
  type:
    | 'project.visibility_changed'
    | 'ipr.stage_changed'
    | 'file.scan_completed'
    | 'deadline.due'
    | 'activity.recorded'
    | 'git.visibility_flipped'
    | 'checkin.completed'
    | 'health.status_changed'
    | 'understanding.progress'
    | 'understanding.completed';
  at: string;
  instituteId: string;
  actorId: string;
  payload: Record<string, unknown>;
}

// ============================================================
// REPO MONITORING & PROJECT HEALTH (§3–§12)
// ============================================================

export type ActivityEventSource = 'PORTAL' | 'GITHUB';

export type PortalActivityEventType =
  | 'FILE_VERSION_ADDED'
  | 'FILE_RESTORED'
  | 'MILESTONE_CREATED'
  | 'MILESTONE_COMPLETED'
  | 'CHECKIN_COMPLETED'
  | 'COMMENT_ADDED'
  | 'IPR_STAGE_PROGRESS'
  | 'BOM_UPDATED'
  | 'TEST_RESULT_UPLOADED'
  | 'PROTOTYPE_STAGE_CHANGED'
  | 'DRAFT_SAVED'
  | 'DRAFT_SUBMITTED'
  | 'SUPERVISOR_FEEDBACK_ADDED'
  | 'SIMILARITY_REPORT_ADDED'
  | 'GIT_VISIBILITY_CHANGED'
  | 'UNDERSTANDING_RUN_COMPLETED'
  | 'UNDERSTANDING_RUN_FAILED'
  | 'SECRET_REDACTED';

export type GithubActivityEventType =
  | 'COMMITS_PUSHED'
  | 'PR_OPENED'
  | 'PR_MERGED'
  | 'ISSUE_OPENED'
  | 'ISSUE_CLOSED'
  | 'RELEASE_PUBLISHED'
  | 'GIT_VISIBILITY_CHANGED';

export type ActivityEventType = PortalActivityEventType | GithubActivityEventType;

export interface ActivityEvent extends BaseEntity {
  projectId: string;
  source: ActivityEventSource;
  type: ActivityEventType;
  actorUserId: string | null;
  externalActor: string | null;
  occurredAt: string; // ISO-8601 UTC
  meta: Record<string, string | number | boolean | null>; // Strict allow-list sanitised metadata only
  externalEventId: string | null; // Idempotency key for backfill / webhook / sync
}

export interface GitConfig extends BaseEntity {
  mode: 'ORG_APP' | 'PUBLIC_ONLY';
  orgLogin: string;
  allowPersonalRepos: boolean;
  webhookEnabled: boolean;
  syncRateLimitMinutes: number;
  alertAfterConsecutiveErrors: number;
  secretRef: string;
  webhookSecretRef: string;
  notes: string;
  unverifiedWarning: string;
}

export type GitSyncStatus = 'OK' | 'ERROR' | 'REVOKED' | 'NOT_FOUND';

export interface GitLink extends BaseEntity {
  projectId: string;
  repoUrl: string;
  owner: string;
  repo: string;
  mode: 'ORG_APP' | 'PUBLIC_ONLY';
  linkedBy: string;
  linkedAt: string;
  unlinkedAt?: string | null;
  unlinkedBy?: string | null;
  installationRef: string | null;
  lastSyncAt: string | null;
  lastEtag: string | null;
  syncStatus: GitSyncStatus;
  consecutiveErrors: number;
  lastErrorSummary: string | null;
  isPublic: boolean;
  lastVisibilityCheckAt: string | null;
  active: boolean;
}

export type GitIdentityVerifyMethod = 'GITHUB_OAUTH' | 'OWNER_APPROVAL' | 'COMMIT_TOKEN' | 'EMAIL_PROOF' | 'MENTOR_CONFIRM';

export interface GitIdentity extends BaseEntity {
  userId: string;
  githubLogin: string;
  verifiedAt: string | null;
  method: GitIdentityVerifyMethod;
  approvedBy: string | null;
  consentWithdrawnAt: string | null;
  active: boolean;
}

export interface GitPeriodAggregate {
  projectId: string;
  period: 'week' | 'month' | 'quarter';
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
  lastActivityDate: string | null;
}

export type ContributionPeriod = 'week' | 'month' | 'quarter' | 'all';

export interface ContributionSummary extends BaseEntity {
  projectId: string;
  memberUserId: string | null;
  externalActor: string | null;
  period: ContributionPeriod;
  periodKey: string;
  portalEventsByType: Partial<Record<PortalActivityEventType, number>>;
  githubCommits: number;
  githubPrsOpened: number;
  githubPrsMerged: number;
  githubReleases: number;
  githubIssues: number;
  totalActivityUnits: number;
  sharePct: number;
  anonymised: boolean;
  computedAt: string;
}

export interface FairnessThresholds {
  dominanceSharePct: number;
  dominanceMinEvents: number;
  inactiveDays: number;
  lateBurstWindowDays: number;
  lateBurstSharePct: number;
  lateBurstMinEvents: number;
}

export type FairnessFlagType =
  | 'SINGLE_CONTRIBUTOR_DOMINANCE'
  | 'INACTIVE_MEMBER'
  | 'LATE_BURST'
  | 'UNMAPPED_COMMITS_PRESENT';

export interface FairnessFlag extends BaseEntity {
  projectId: string;
  type: FairnessFlagType;
  severity: 'ADVISORY';
  periodKey: string;
  affectedUserId: string | null;
  externalActor: string | null;
  explanation: string;
  disclaimer: string;
  mentorTaskStatus: 'OPEN' | 'ACKNOWLEDGED' | 'DISMISSED';
}

export interface CheckInSchedule extends BaseEntity {
  scopeType: 'INSTITUTE' | 'PROGRAMME' | 'VERTICAL' | 'CATEGORY' | 'PROJECT';
  scopeId: string;
  frequencyDays: number;
  graceDays: number;
  remindDays: number;
  holidayWindows: Array<{ label: string; startsOn: string; endsOn: string }>;
  active: boolean;
}

export type CheckInStatus = 'SCHEDULED' | 'ON_TRACK' | 'AT_RISK' | 'BLOCKED' | 'MISSED';

export interface CheckIn extends BaseEntity {
  projectId: string;
  mentorId: string;
  completedByMentorId?: string | null;
  dueOn: string; // IST calendar date YYYY-MM-DD
  completedOn: string | null;
  status: CheckInStatus;
  summary: string;
  nextSteps: string[];
  mentorPrivateNote?: string | null;
  evidenceRefs: string[];
  locked: boolean;
  studentAcknowledgedAt?: string | null;
  studentAcknowledgedBy?: string | null;
  studentReply?: string | null;
  remindedBeforeDueAt?: string | null;
  remindedOnDueAt?: string | null;
  overdueEscalatedAt?: string | null;
}

export interface CheckInAmendment extends BaseEntity {
  checkInId: string;
  projectId: string;
  authorId: string;
  reason: string;
  field: 'summary' | 'nextSteps' | 'status';
  previousValue: string;
  newValue: string;
}

export interface ActivityProfile extends BaseEntity {
  category: ProjectCategory;
  meaningfulEventTypes: ActivityEventType[];
  weights: Partial<Record<ActivityEventType, number>>;
  expectedMilestonesByVertical: Record<string, string[]>;
  description: string;
  active: boolean;
}

export type HealthStatus = 'NOT_STARTED' | 'HEALTHY' | 'SLOWING' | 'STALLED' | 'AT_RISK';

export interface HealthRule extends BaseEntity {
  scopeType: 'DEFAULT' | 'PROGRAMME' | 'CATEGORY';
  scopeId: string;
  notStartedAfterDays: number;
  healthyMaxInactiveDays: number;
  slowingMaxInactiveDays: number;
  stalledAfterDays: number;
  slowingOverdueMilestones: number;
  atRiskOverdueMilestones: number;
  slowingMissedCheckIns: number;
  atRiskConsecutiveMissedCheckIns: number;
  alertCooldownHours: number;
  active: boolean;
}

export interface HealthReason {
  code: string;
  text: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
}

export interface HealthSnapshot extends BaseEntity {
  projectId: string;
  programmeId: string;
  category: ProjectCategory;
  verticals: string[];
  computedAt: string;
  status: HealthStatus;
  score: null; // Signals, not scores
  reasons: HealthReason[];
  inputs: {
    daysSinceMeaningfulActivity: number | null;
    overdueMilestones: number;
    missedCheckIns: number;
    consecutiveMissedCheckIns: number;
    latestCheckInStatus: CheckInStatus | null;
    openFairnessFlags: number;
    gitSyncStatus: GitSyncStatus | null;
    ipHoldPublicRepoAlert: boolean;
  };
}

export interface NeedsAttentionItem {
  projectId: string;
  projectCode: string;
  projectTitle: string;
  programmeId: string;
  category: ProjectCategory;
  verticals: string[];
  status: HealthStatus;
  daysStalled: number;
  topReason: HealthReason | null;
  mentorIds: string[];
  lastCheckInDate: string | null;
}

export interface NeedsAttentionResponse {
  items: NeedsAttentionItem[];
  countInScope: number;
  hiddenOutOfScopeCount: number;
  countsByStatus: Record<HealthStatus, number>;
}

// ============================================================
// PROJECT UNDERSTANDING (SOFTWARE projects only)
// ============================================================

export type UnderstandingMode = 'IMPORT' | 'NATIVE' | 'TOOL_RUNNER';
export type SummaryProviderMode = 'NONE' | 'LOCAL' | 'COLLEGE_APPROVED_CLOUD';
export type UnderstandingRunStatus =
  | 'QUEUED'
  | 'CLONING'
  | 'VALIDATING'
  | 'PARSING'
  | 'SUMMARISING'
  | 'CLUSTERING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface UnderstandingProgressEvent {
  runId: string;
  stage: UnderstandingRunStatus;
  progressPct: number;
  message: string;
  at: string;
  metrics?: {
    filesProcessed?: number;
    nodesCount?: number;
    edgesCount?: number;
    redactedSecrets?: number;
    tokensIn?: number;
    tokensOut?: number;
  };
}

export interface AnalysisPolicy extends BaseEntity {
  enabledModes: UnderstandingMode[];
  defaultMode: UnderstandingMode;
  toolRunnerFeatureFlag: boolean;
  allowedSummaryProviders: SummaryProviderMode[];
  monthlyBudgetPerProject: {
    maxTokensIn: number;
    maxTokensOut: number;
    maxEstimatedCostInr: number;
  };
  maxRepoSizeMb: number;
  maxArtifactSizeBytes: number;
  maxFiles: number;
  maxNodes: number;
  concurrencyLimit: number;
  allowedLanguages: string[];
  allowCloudOnIpHoldWithOverrideOnly: boolean;
  materialChangeNodeDeltaPct: number;
}

export interface UnderstandingRun extends BaseEntity {
  projectId: string;
  programmeId: string;
  category: ProjectCategory;
  verticals: string[];
  mode: UnderstandingMode;
  summaryProvider: SummaryProviderMode;
  status: UnderstandingRunStatus;
  triggeredBy: string;
  commitSha: string | null;
  branch: string | null;
  sourcePath: string | null;
  toolName: string;
  toolVersion: string;
  schemaVariant: string;
  synthetic: boolean;
  fileHash: string | null;
  cacheKey: string;
  cacheHit: boolean;
  incrementalFromRunId: string | null;
  ipHoldAtRunTime: boolean;
  overrideGrantId: string | null;
  nodeCount: number;
  edgeCount: number;
  layerCount: number;
  clusterCount: number;
  redactedSecretCount: number;
  advisoryFindingCount: number;
  tokenUsage: {
    tokensIn: number;
    tokensOut: number;
    estimatedCostInr: number;
    provider: SummaryProviderMode;
    model: string | null;
  };
  errorReason: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  rawSha256: string | null;
  rawStorageKey: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  progressLog: UnderstandingProgressEvent[];
}

export type GraphNodeKind =
  | 'FILE'
  | 'MODULE'
  | 'CLASS'
  | 'FUNCTION'
  | 'INTERFACE'
  | 'TABLE'
  | 'ENDPOINT'
  | 'CONFIG'
  | 'TEST'
  | 'DOC'
  | 'LAYER'
  | 'CLUSTER'
  | 'FOLDER'
  | 'OTHER';

export type GraphEdgeKind =
  | 'IMPORTS'
  | 'CALLS'
  | 'EXTENDS'
  | 'IMPLEMENTS'
  | 'QUERIES'
  | 'EXPOSES'
  | 'TESTS'
  | 'CONTAINS'
  | 'DEPENDS_ON'
  | 'OTHER';

export interface GraphNodeMetrics {
  fanIn: number;
  fanOut: number;
  pageRank: number;
  betweenness?: number;
  inCycle?: boolean;
  cycleGroupId?: string | null;
  isOrphan?: boolean;
  depth?: number;
}

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  sourceType?: string;
  name: string;
  path?: string;
  folder?: string;
  language?: string;
  layerId?: string;
  layerInferred?: boolean;
  clusterId?: string;
  summary?: string;
  tags?: string[];
  complexity?: number;
  loc?: number;
  docPresent?: boolean;
  metrics?: GraphNodeMetrics;
  x?: number;
  y?: number;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: GraphEdgeKind;
  sourceType?: string;
  weight: number;
  isCycleEdge?: boolean;
  isLayerViolation?: boolean;
}

export interface GraphLayer {
  id: string;
  name: string;
  inferred: boolean;
  nodeCount: number;
  order: number;
  description?: string;
}

export interface GraphCluster {
  id: string;
  name: string;
  method: 'SOURCE' | 'LOUVAIN' | 'FOLDER';
  nodeCount: number;
  cohesion: number;
  coupling: number;
  topIdentifiers: string[];
}

export interface TourStep {
  order: number;
  title: string;
  nodeId: string;
  explanation: string;
  layerId?: string;
}

export interface DomainGraph {
  entities: Array<{
    id: string;
    name: string;
    kind: string;
    summary?: string;
    nodeIds: string[];
  }>;
  flows: Array<{
    id: string;
    name: string;
    steps: string[];
    summary?: string;
  }>;
}

export interface LayerViolationFinding {
  edgeId: string;
  fromNodeId: string;
  fromName: string;
  fromLayer: string;
  toNodeId: string;
  toName: string;
  toLayer: string;
  reason: string;
}

export interface RunMetrics {
  nodeCount: number;
  edgeCount: number;
  fileCount: number;
  symbolCount: number;
  layerCount: number;
  clusterCount: number;
  cycleCount: number;
  cyclesSample: string[][];
  orphanCount: number;
  orphanSample: string[];
  maxDependencyDepth: number;
  avgFanIn: number;
  avgFanOut: number;
  documentationRatio: number;
  layerViolationCount: number;
  layerViolations: LayerViolationFinding[];
  languages: Record<string, number>;
  layersDistribution: Record<string, number>;
  topCentralNodes: Array<{
    id: string;
    name: string;
    path?: string;
    pageRank: number;
    fanIn: number;
    fanOut: number;
  }>;
  advisoryDisclaimer: string;
}

export interface GraphLayoutHint {
  nodeId: string;
  x: number;
  y: number;
}

export type GraphAggregationLevel = 'LAYER' | 'CLUSTER' | 'FOLDER' | 'FILE' | 'SYMBOL';

export interface GraphArtifact {
  runId: string;
  projectId: string;
  instituteId: string;
  createdAt: string;
  toolName: string;
  toolVersion: string;
  schemaVariant: string;
  synthetic: boolean;
  rawSha256: string;
  rawStorageKey: string | null;
  redactedSecretCount: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  layers: GraphLayer[];
  clusters: GraphCluster[];
  tour: TourStep[];
  domain: DomainGraph;
  metrics: RunMetrics;
  layouts: Partial<Record<GraphAggregationLevel, GraphLayoutHint[]>>;
}

export interface GraphViewResponse {
  runId: string;
  level: GraphAggregationLevel;
  nodes: GraphNode[];
  edges: GraphEdge[];
  totals: { nodes: number; edges: number };
  truncated: boolean;
  truncationLimit: { nodes: number; edges: number };
  layers: GraphLayer[];
  clusters: GraphCluster[];
  focusApplied: { nodeId: string; depth: number } | null;
}

export interface GraphDiff {
  id: string;
  projectId: string;
  fromRunId: string;
  toRunId: string;
  computedAt: string;
  addedNodes: Array<{ id: string; name: string; kind: GraphNodeKind; path?: string }>;
  removedNodes: Array<{ id: string; name: string; kind: GraphNodeKind; path?: string }>;
  changedNodes: Array<{ id: string; name: string; fields: string[] }>;
  addedEdgesCount: number;
  removedEdgesCount: number;
  addedEdgesSample: Array<{ from: string; to: string; kind: GraphEdgeKind }>;
  removedEdgesSample: Array<{ from: string; to: string; kind: GraphEdgeKind }>;
  layerMoves: Array<{ nodeId: string; name: string; fromLayer: string; toLayer: string }>;
  clusterChanges: Array<{ nodeId: string; name: string; fromCluster: string; toCluster: string }>;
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

export interface UnderstandingTrendPoint {
  runId: string;
  at: string;
  commitSha: string | null;
  mode: UnderstandingMode;
  nodeCount: number;
  edgeCount: number;
  cycleCount: number;
  orphanCount: number;
  layerViolationCount: number;
  documentationRatio: number;
  languages: Record<string, number>;
}

export interface UnderstandingOverviewResponse {
  projectId: string;
  category: ProjectCategory;
  eligible: boolean;
  detailAllowed: boolean;
  latestRun: UnderstandingRun | null;
  runCount: number;
  metrics: RunMetrics | null;
  layers: GraphLayer[];
  clusters: GraphCluster[];
  tourCount: number;
  ipHold: boolean;
  hasOwnerConsent: boolean;
  monthlyBudgetUsed: {
    tokensIn: number;
    tokensOut: number;
    estimatedCostInr: number;
    maxEstimatedCostInr: number;
  };
  disclaimer: string;
}

export interface UnderstandingDashboardResponse {
  scopeNote: string;
  totalSoftwareProjectsInScope: number;
  softwareProjectsWithGraph: number;
  coveragePct: number;
  avgCyclesByProgramme: Record<string, number>;
  layerDistribution: Record<string, number>;
  projectsWithAdvisoryFindings: number;
  disclaimer: string;
}

export interface UnderstandingCheckInDiffSummary {
  projectId: string;
  latestRunId: string;
  previousRunId: string | null;
  summary: string;
  addedNodes: number;
  removedNodes: number;
  cycleDelta: number;
  layerViolationDelta: number;
  at: string;
}
