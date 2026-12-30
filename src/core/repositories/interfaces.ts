import {
  ActivityEvent,
  ActivityProfile,
  AnalysisPolicy,
  Approval,
  AuditEvent,
  CheckIn,
  CheckInAmendment,
  CheckInSchedule,
  Comment,
  ConsentRecord,
  ContributionSummary,
  DataPrincipalRequest,
  DeadlineRule,
  Department,
  EvidenceExport,
  ExpertProfile,
  FairnessFlag,
  FeeRule,
  FileRecord,
  FileVersion,
  GitConfig,
  GitIdentity,
  GitLink,
  Grant,
  GraphArtifact,
  GraphDiff,
  HealthRule,
  HealthSnapshot,
  IdempotencyRecord,
  Institute,
  IprDraft,
  IprInventor,
  IprRequest,
  IprReview,
  IprRoutingRule,
  JobRun,
  MetadataSchema,
  Milestone,
  NotificationPreference,
  NotificationRecord,
  Programme,
  Project,
  ProjectMember,
  RoleAssignment,
  RubricConfig,
  StudentProfile,
  TemplateVersion,
  Theme,
  UnderstandingRun,
  User,
  UserProfile,
  Vertical,
} from '../types';

export interface BaseRepository<T extends { id: string }> {
  getById(id: string): Promise<T | null>;
  list(): Promise<T[]>;
  insert(item: T): Promise<T>;
  update(item: T): Promise<T>;
  delete(id: string): Promise<void>;
}

export interface ProjectRepository extends BaseRepository<Project> {
  searchByText(instituteId: string, query: string): Promise<Project[]>;
  listByProgrammeAndStatus(instituteId: string, programmeId?: string, status?: Project['status']): Promise<Project[]>;
  listByDepartmentAndStatus(instituteId: string, departmentId?: string, status?: Project['status']): Promise<Project[]>;
  softDelete(id: string, deletedAt: string): Promise<void>;
  hardDeleteForErasure(id: string): Promise<void>;
}

export interface UserRepository extends BaseRepository<User> {
  getByEmail(instituteId: string, email: string): Promise<User | null>;
  softDelete(id: string, deletedAt: string): Promise<void>;
  hardDeleteForErasure(id: string): Promise<void>;
}

export interface FileVersionRepository {
  getById(id: string): Promise<FileVersion | null>;
  listByFile(fileId: string): Promise<FileVersion[]>;
  listByProject(projectId: string): Promise<FileVersion[]>;
  list(): Promise<FileVersion[]>;
  insert(item: FileVersion): Promise<FileVersion>;
  // Explicitly throws: file_versions are insert-only.
  update(_item: FileVersion): Promise<never>;
  delete(_id: string): Promise<never>;
}

export interface IprDraftRepository {
  getById(id: string): Promise<IprDraft | null>;
  listByRequest(requestId: string): Promise<IprDraft[]>;
  list(): Promise<IprDraft[]>;
  insert(item: IprDraft): Promise<IprDraft>;
  // Throws IMMUTABLE_RECORD if existing record is locked.
  update(item: IprDraft): Promise<IprDraft>;
  delete(_id: string): Promise<never>;
}

export interface AuditEventRepository {
  getLatest(instituteId: string): Promise<AuditEvent | null>;
  listByInstitute(instituteId: string): Promise<AuditEvent[]>;
  list(): Promise<AuditEvent[]>;
  insert(item: AuditEvent): Promise<AuditEvent>;
  // Explicitly throws: audit_events are append-only.
  update(_item: AuditEvent): Promise<never>;
  delete(_id: string): Promise<never>;
  // Only used by DPDP erasure job to anonymize personal fields while keeping hash chain note.
  anonymiseActorForErasure(userId: string): Promise<number>;
}

export interface IprRequestRepository extends BaseRepository<IprRequest> {
  listByStageAndExpert(instituteId: string, stage?: IprRequest['stage'], expertId?: string): Promise<IprRequest[]>;
  listByProject(projectId: string): Promise<IprRequest[]>;
}

export interface ActivityEventRepository {
  getById(id: string): Promise<ActivityEvent | null>;
  list(): Promise<ActivityEvent[]>;
  listByProject(projectId: string): Promise<ActivityEvent[]>;
  findByExternalEventId(projectId: string, externalEventId: string): Promise<ActivityEvent | null>;
  insert(item: ActivityEvent): Promise<ActivityEvent>;
  // Insert-only: updates/deletes throw.
  update(_item: ActivityEvent): Promise<never>;
  delete(_id: string): Promise<never>;
}

export interface CheckInRepository extends BaseRepository<CheckIn> {
  listByProject(projectId: string): Promise<CheckIn[]>;
  listByMentor(mentorId: string): Promise<CheckIn[]>;
}

export interface HealthSnapshotRepository {
  getById(id: string): Promise<HealthSnapshot | null>;
  list(): Promise<HealthSnapshot[]>;
  listByProject(projectId: string): Promise<HealthSnapshot[]>;
  getLatestForProject(projectId: string): Promise<HealthSnapshot | null>;
  insert(item: HealthSnapshot): Promise<HealthSnapshot>;
  // Insert-only history.
  update(_item: HealthSnapshot): Promise<never>;
  delete(_id: string): Promise<never>;
}

export interface WebhookDeliveryStore {
  has(deliveryId: string): Promise<boolean>;
  mark(deliveryId: string, receivedAt: string): Promise<void>;
  count(): Promise<number>;
  purgeOlderThan(cutoffIso: string): Promise<number>;
}

export interface UnderstandingRunRepository extends BaseRepository<UnderstandingRun> {
  listByProject(projectId: string): Promise<UnderstandingRun[]>;
}

export interface GraphArtifactRepository {
  getByRunId(runId: string): Promise<GraphArtifact | null>;
  put(artifact: GraphArtifact): Promise<GraphArtifact>;
  delete(runId: string): Promise<void>;
}

export interface GraphDiffRepository {
  getById(id: string): Promise<GraphDiff | null>;
  put(diff: GraphDiff): Promise<GraphDiff>;
  listByProject(projectId: string): Promise<GraphDiff[]>;
}

export interface UnderstandingCacheStore {
  get(key: string): Promise<{ runId: string; storedAt: string } | null>;
  set(key: string, runId: string, storedAt: string): Promise<void>;
}

export interface RepositoryBundle {
  institutes: BaseRepository<Institute>;
  departments: BaseRepository<Department>;
  programmes: BaseRepository<Programme>;
  verticals: BaseRepository<Vertical>;
  metadataSchemas: BaseRepository<MetadataSchema>;
  themes: BaseRepository<Theme>;
  users: UserRepository;
  userProfiles: BaseRepository<UserProfile>;
  studentProfiles: BaseRepository<StudentProfile>;
  expertProfiles: BaseRepository<ExpertProfile>;
  roleAssignments: BaseRepository<RoleAssignment>;
  grants: BaseRepository<Grant>;
  projects: ProjectRepository;
  projectMembers: BaseRepository<ProjectMember>;
  milestones: BaseRepository<Milestone>;
  comments: BaseRepository<Comment>;
  files: BaseRepository<FileRecord>;
  fileVersions: FileVersionRepository;
  iprRequests: IprRequestRepository;
  iprRoutingRules: BaseRepository<IprRoutingRule>;
  iprInventors: BaseRepository<IprInventor>;
  iprDrafts: IprDraftRepository;
  iprReviews: BaseRepository<IprReview>;
  templateVersions: BaseRepository<TemplateVersion>;
  deadlineRules: BaseRepository<DeadlineRule>;
  feeRules: BaseRepository<FeeRule>;
  rubricConfigs: BaseRepository<RubricConfig>;
  approvals: BaseRepository<Approval>;
  auditEvents: AuditEventRepository;
  consents: BaseRepository<ConsentRecord>;
  dataPrincipalRequests: BaseRepository<DataPrincipalRequest>;
  notifications: BaseRepository<NotificationRecord>;
  notificationPreferences: BaseRepository<NotificationPreference>;
  jobs: BaseRepository<JobRun>;
  exports: BaseRepository<EvidenceExport>;
  idempotency: {
    get(key: string): Promise<IdempotencyRecord | null>;
    set(record: IdempotencyRecord): Promise<void>;
  };
  // Repo Monitoring (§12)
  activityEvents: ActivityEventRepository;
  gitConfigs: BaseRepository<GitConfig>;
  gitLinks: BaseRepository<GitLink>;
  gitIdentities: BaseRepository<GitIdentity>;
  contributionSummaries: BaseRepository<ContributionSummary>;
  fairnessFlags: BaseRepository<FairnessFlag>;
  checkInSchedules: BaseRepository<CheckInSchedule>;
  checkIns: CheckInRepository;
  checkInAmendments: BaseRepository<CheckInAmendment>;
  activityProfiles: BaseRepository<ActivityProfile>;
  healthRules: BaseRepository<HealthRule>;
  healthSnapshots: HealthSnapshotRepository;
  webhookDeliveries: WebhookDeliveryStore;
  // Project Understanding
  understandingPolicies: BaseRepository<AnalysisPolicy>;
  understandingRuns: UnderstandingRunRepository;
  graphArtifacts: GraphArtifactRepository;
  graphDiffs: GraphDiffRepository;
  understandingCache: UnderstandingCacheStore;
  snapshot(): unknown;
  restore(snap: unknown): void;
}

// Infrastructure port interfaces
export interface StorageObject {
  key: string;
  bytes: Uint8Array;
  mime: string;
  sha256: string;
  bucket: 'uploads' | 'clean' | 'quarantine' | 'exports';
}

export interface SignedDownloadResult {
  url: string;
  expiresAt: string;
  watermark?: {
    viewerName: string;
    viewerId: string;
    downloadedAtIst: string;
    notice: string;
  };
}

export interface StorageAdapter {
  putObject(obj: StorageObject): Promise<void>;
  getObject(key: string): Promise<StorageObject | null>;
  moveToBucket(key: string, target: StorageObject['bucket']): Promise<string>;
  createSignedDownloadUrl(
    key: string,
    ttlSeconds: number,
    watermark?: SignedDownloadResult['watermark']
  ): Promise<SignedDownloadResult>;
  deleteObject(key: string): Promise<void>;
}

export interface ScannerAdapter {
  scanBytes(fileName: string, bytes: Uint8Array): Promise<{ clean: boolean; detail: string }>;
}

export interface EmailMessage {
  id: string;
  to: string;
  subject: string;
  bodyText: string; // Never contains draft content
  queuedAt: string;
}

export interface EmailProvider {
  send(message: Omit<EmailMessage, 'id' | 'queuedAt'>): Promise<EmailMessage>;
  listSent(): EmailMessage[];
}

export interface GitVisibilityChecker {
  checkVisibility(repoUrl: string): Promise<'PUBLIC' | 'PRIVATE' | 'UNKNOWN'>;
}
