// Server-side Firebase Admin SDK adapter for Firestore and Cloud Storage.
// Activated when ADAPTER_MODE=FIREBASE. Uses Application Default Credentials (no key files)
// and binds explicitly to the configured Enterprise Firestore database ID.
// Because Admin SDK bypasses firestore.rules, every Express route MUST enforce verifyIdToken + RBAC.

import type { Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { adminApp, getAdminFirestore } from '../../lib/firebase-admin';
import { AppError } from '../errors';
import { formatUtcAsIst } from '../time';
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
import { FIRESTORE_COLLECTIONS } from './firebaseAdapter';
import {
  ActivityEventRepository,
  AuditEventRepository,
  BaseRepository,
  CheckInRepository,
  FileVersionRepository,
  GraphArtifactRepository,
  GraphDiffRepository,
  HealthSnapshotRepository,
  IprDraftRepository,
  IprRequestRepository,
  ProjectRepository,
  RepositoryBundle,
  SignedDownloadResult,
  StorageAdapter,
  StorageObject,
  UnderstandingCacheStore,
  UnderstandingRunRepository,
  UserRepository,
  WebhookDeliveryStore,
} from './interfaces';

const DEFAULT_LIST_LIMIT = 250;

// Recursively remove object keys whose value is `undefined` so Admin Firestore `.set()` never rejects optional TS fields.
function stripUndefined<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((entry) => stripUndefined(entry)) as unknown as T;
  }
  if (typeof value === 'object' && !(value instanceof Date) && !ArrayBuffer.isView(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

class AdminBaseRepository<T extends { id: string }> implements BaseRepository<T> {
  constructor(
    protected readonly db: Firestore,
    protected readonly collectionName: string
  ) {}

  async getById(id: string): Promise<T | null> {
    const snap = await this.db.collection(this.collectionName).doc(id).get();
    return snap.exists ? (snap.data() as T) : null;
  }

  async list(): Promise<T[]> {
    const snap = await this.db.collection(this.collectionName).limit(DEFAULT_LIST_LIMIT).get();
    return snap.docs.map((d) => d.data() as T);
  }

  async insert(item: T): Promise<T> {
    const clean = stripUndefined(item);
    await this.db.collection(this.collectionName).doc(item.id).set(clean);
    return item;
  }

  async update(item: T): Promise<T> {
    const clean = stripUndefined(item);
    await this.db.collection(this.collectionName).doc(item.id).set(clean, { merge: false });
    return item;
  }

  async delete(id: string): Promise<void> {
    await this.db.collection(this.collectionName).doc(id).delete();
  }
}

class AdminProjectRepository extends AdminBaseRepository<Project> implements ProjectRepository {
  private assertIpHold(project: Project) {
    if (project.ipHold && project.visibility !== 'PRIVATE') {
      throw new AppError(
        'IP_HOLD_ACTIVE',
        `Invariant violation: Project ${project.code} has ipHold=true and must stay PRIVATE.`
      );
    }
  }

  override async insert(item: Project): Promise<Project> {
    this.assertIpHold(item);
    return super.insert(item);
  }

  override async update(item: Project): Promise<Project> {
    this.assertIpHold(item);
    return super.update(item);
  }

  async searchByText(instituteId: string, q: string): Promise<Project[]> {
    const term = q.trim().toLowerCase();
    const snap = await this.db
      .collection(this.collectionName)
      .where('instituteId', '==', instituteId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as Project)
      .filter((p) => {
        if (p.deletedAt) return false;
        if (!term) return true;
        return [p.code, p.title, p.abstract, p.domain, ...(p.sdgTags ?? []), ...(p.techTags ?? [])]
          .join(' ')
          .toLowerCase()
          .includes(term);
      });
  }

  async listByProgrammeAndStatus(
    instituteId: string,
    programmeId?: string,
    status?: Project['status']
  ): Promise<Project[]> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('instituteId', '==', instituteId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as Project)
      .filter((p) => {
        if (p.deletedAt) return false;
        if (
          programmeId &&
          p.programmeId !== programmeId &&
          !(p.coProgrammeIds ?? []).includes(programmeId)
        ) {
          return false;
        }
        if (status && p.status !== status) return false;
        return true;
      });
  }

  async listByDepartmentAndStatus(
    instituteId: string,
    departmentId?: string,
    status?: Project['status']
  ): Promise<Project[]> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('instituteId', '==', instituteId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as Project)
      .filter((p) => {
        if (p.deletedAt) return false;
        if (departmentId && p.departmentId !== departmentId) return false;
        if (status && p.status !== status) return false;
        return true;
      });
  }

  async softDelete(id: string, deletedAt: string): Promise<void> {
    const existing = await this.getById(id);
    if (!existing) throw new AppError('NOT_FOUND', `Project ${id} not found.`);
    await this.update({ ...existing, deletedAt, updatedAt: deletedAt });
  }

  async hardDeleteForErasure(id: string): Promise<void> {
    await this.delete(id);
  }
}

class AdminUserRepository extends AdminBaseRepository<User> implements UserRepository {
  async getByEmail(instituteId: string, email: string): Promise<User | null> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('instituteId', '==', instituteId)
      .where('email', '==', email.trim().toLowerCase())
      .limit(10)
      .get();
    const hit = snap.docs.map((d) => d.data() as User).find((u) => !u.deletedAt);
    return hit ?? null;
  }

  async softDelete(id: string, deletedAt: string): Promise<void> {
    const existing = await this.getById(id);
    if (!existing) throw new AppError('NOT_FOUND', `User ${id} not found.`);
    await this.update({ ...existing, deletedAt, status: 'DEACTIVATED', updatedAt: deletedAt });
  }

  async hardDeleteForErasure(id: string): Promise<void> {
    await this.delete(id);
  }
}

class AdminFileVersionRepository implements FileVersionRepository {
  constructor(private readonly db: Firestore) {}

  async getById(id: string): Promise<FileVersion | null> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.fileVersions).doc(id).get();
    return snap.exists ? (snap.data() as FileVersion) : null;
  }

  async listByFile(fileId: string): Promise<FileVersion[]> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.fileVersions)
      .where('fileId', '==', fileId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs.map((d) => d.data() as FileVersion).sort((a, b) => b.versionNo - a.versionNo);
  }

  async listByProject(projectId: string): Promise<FileVersion[]> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.fileVersions)
      .where('projectId', '==', projectId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs.map((d) => d.data() as FileVersion);
  }

  async list(): Promise<FileVersion[]> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.fileVersions).limit(DEFAULT_LIST_LIMIT).get();
    return snap.docs.map((d) => d.data() as FileVersion);
  }

  async insert(item: FileVersion): Promise<FileVersion> {
    await this.db.collection(FIRESTORE_COLLECTIONS.fileVersions).doc(item.id).set(stripUndefined(item));
    return item;
  }

  async update(_item: FileVersion): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'file_versions is insert-only.');
  }

  async delete(_id: string): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'file_versions is insert-only.');
  }
}

class AdminIprDraftRepository implements IprDraftRepository {
  constructor(private readonly db: Firestore) {}

  async getById(id: string): Promise<IprDraft | null> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.iprDrafts).doc(id).get();
    return snap.exists ? (snap.data() as IprDraft) : null;
  }

  async listByRequest(requestId: string): Promise<IprDraft[]> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.iprDrafts)
      .where('requestId', '==', requestId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as IprDraft)
      .sort((a, b) => b.draftNo - a.draftNo || b.versionNo - a.versionNo);
  }

  async list(): Promise<IprDraft[]> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.iprDrafts).limit(DEFAULT_LIST_LIMIT).get();
    return snap.docs.map((d) => d.data() as IprDraft);
  }

  async insert(item: IprDraft): Promise<IprDraft> {
    await this.db.collection(FIRESTORE_COLLECTIONS.iprDrafts).doc(item.id).set(stripUndefined(item));
    return item;
  }

  async update(item: IprDraft): Promise<IprDraft> {
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.iprDrafts).doc(item.id);
    const next = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new AppError('NOT_FOUND', `IprDraft ${item.id} not found.`);
      const existing = snap.data() as IprDraft;
      if (existing.locked) {
        throw new AppError('IMMUTABLE_RECORD', 'Locked IPR drafts cannot be updated.');
      }
      if (item.optimisticVersion !== existing.optimisticVersion) {
        throw new AppError('CONFLICT', 'Optimistic lock conflict on draft.');
      }
      const updated = { ...item, optimisticVersion: existing.optimisticVersion + 1 };
      tx.set(ref, stripUndefined(updated));
      return updated;
    });
    return next;
  }

  async delete(_id: string): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'ipr_drafts cannot be deleted.');
  }
}

class AdminAuditEventRepository implements AuditEventRepository {
  constructor(private readonly db: Firestore) {}

  async getLatest(instituteId: string): Promise<AuditEvent | null> {
    const items = await this.listByInstitute(instituteId);
    return items.length > 0 ? items[items.length - 1] : null;
  }

  async listByInstitute(instituteId: string): Promise<AuditEvent[]> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.auditEvents)
      .where('instituteId', '==', instituteId)
      .limit(500)
      .get();
    return snap.docs.map((d) => d.data() as AuditEvent).sort((a, b) => a.at.localeCompare(b.at));
  }

  async list(): Promise<AuditEvent[]> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.auditEvents).limit(500).get();
    return snap.docs.map((d) => d.data() as AuditEvent).sort((a, b) => a.at.localeCompare(b.at));
  }

  async insert(item: AuditEvent): Promise<AuditEvent> {
    await this.db.collection(FIRESTORE_COLLECTIONS.auditEvents).doc(item.id).set(stripUndefined(item));
    return item;
  }

  async update(_item: AuditEvent): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'audit_events is append-only.');
  }

  async delete(_id: string): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'audit_events is append-only.');
  }

  async anonymiseActorForErasure(_userId: string): Promise<number> {
    // audit_events is strictly immutable; PII erasure updates mutable user_profiles instead.
    return 0;
  }
}

class AdminIprRequestRepository extends AdminBaseRepository<IprRequest> implements IprRequestRepository {
  async listByStageAndExpert(
    instituteId: string,
    stage?: IprRequest['stage'],
    expertId?: string
  ): Promise<IprRequest[]> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('instituteId', '==', instituteId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as IprRequest)
      .filter((r) => (!stage || r.stage === stage) && (!expertId || r.expertId === expertId));
  }

  async listByProject(projectId: string): Promise<IprRequest[]> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('projectId', '==', projectId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs.map((d) => d.data() as IprRequest);
  }
}

class AdminActivityEventRepository implements ActivityEventRepository {
  constructor(private readonly db: Firestore) {}

  async getById(id: string): Promise<ActivityEvent | null> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.activityEvents).doc(id).get();
    return snap.exists ? (snap.data() as ActivityEvent) : null;
  }

  async list(): Promise<ActivityEvent[]> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.activityEvents).limit(DEFAULT_LIST_LIMIT).get();
    return snap.docs
      .map((d) => d.data() as ActivityEvent)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  }

  async listByProject(projectId: string): Promise<ActivityEvent[]> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.activityEvents)
      .where('projectId', '==', projectId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as ActivityEvent)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  }

  async findByExternalEventId(projectId: string, externalEventId: string): Promise<ActivityEvent | null> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.activityEvents)
      .where('projectId', '==', projectId)
      .where('externalEventId', '==', externalEventId)
      .limit(1)
      .get();
    return snap.empty ? null : (snap.docs[0].data() as ActivityEvent);
  }

  async insert(item: ActivityEvent): Promise<ActivityEvent> {
    await this.db.collection(FIRESTORE_COLLECTIONS.activityEvents).doc(item.id).set(stripUndefined(item));
    return item;
  }

  async update(_item: ActivityEvent): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'activity_events is insert-only.');
  }

  async delete(_id: string): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'activity_events is insert-only.');
  }
}

class AdminCheckInRepository extends AdminBaseRepository<CheckIn> implements CheckInRepository {
  async listByProject(projectId: string): Promise<CheckIn[]> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('projectId', '==', projectId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs.map((d) => d.data() as CheckIn).sort((a, b) => b.dueOn.localeCompare(a.dueOn));
  }

  async listByMentor(mentorId: string): Promise<CheckIn[]> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('mentorId', '==', mentorId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs.map((d) => d.data() as CheckIn).sort((a, b) => b.dueOn.localeCompare(a.dueOn));
  }
}

class AdminHealthSnapshotRepository implements HealthSnapshotRepository {
  constructor(private readonly db: Firestore) {}

  async getById(id: string): Promise<HealthSnapshot | null> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.healthSnapshots).doc(id).get();
    return snap.exists ? (snap.data() as HealthSnapshot) : null;
  }

  async list(): Promise<HealthSnapshot[]> {
    const snap = await this.db.collection(FIRESTORE_COLLECTIONS.healthSnapshots).limit(DEFAULT_LIST_LIMIT).get();
    return snap.docs
      .map((d) => d.data() as HealthSnapshot)
      .sort((a, b) => b.computedAt.localeCompare(a.computedAt));
  }

  async listByProject(projectId: string): Promise<HealthSnapshot[]> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.healthSnapshots)
      .where('projectId', '==', projectId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as HealthSnapshot)
      .sort((a, b) => b.computedAt.localeCompare(a.computedAt));
  }

  async getLatestForProject(projectId: string): Promise<HealthSnapshot | null> {
    const items = await this.listByProject(projectId);
    return items[0] ?? null;
  }

  async insert(item: HealthSnapshot): Promise<HealthSnapshot> {
    await this.db.collection(FIRESTORE_COLLECTIONS.healthSnapshots).doc(item.id).set(stripUndefined(item));
    return item;
  }

  async update(_item: HealthSnapshot): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'health_snapshots is insert-only.');
  }

  async delete(_id: string): Promise<never> {
    throw new AppError('IMMUTABLE_RECORD', 'health_snapshots is insert-only.');
  }
}

class AdminUnderstandingRunRepository
  extends AdminBaseRepository<UnderstandingRun>
  implements UnderstandingRunRepository
{
  private readonly terminalStatuses = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

  override async update(item: UnderstandingRun): Promise<UnderstandingRun> {
    const existing = await this.getById(item.id);
    if (existing && this.terminalStatuses.has(existing.status)) {
      throw new AppError('IMMUTABLE_RECORD', `understanding_runs/${item.id} is terminal and immutable.`);
    }
    return super.update(item);
  }

  async listByProject(projectId: string): Promise<UnderstandingRun[]> {
    const snap = await this.db
      .collection(this.collectionName)
      .where('projectId', '==', projectId)
      .limit(DEFAULT_LIST_LIMIT)
      .get();
    return snap.docs
      .map((d) => d.data() as UnderstandingRun)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}

export class FirebaseAdminStorageAdapter implements StorageAdapter {
  constructor(private readonly bucketName: string) {}

  private getBucket() {
    if (!this.bucketName) {
      throw new AppError('VALIDATION_FAILED', 'Firebase Storage bucket is not configured.');
    }
    return getStorage(adminApp).bucket(this.bucketName);
  }

  async putObject(obj: StorageObject): Promise<void> {
    const file = this.getBucket().file(obj.key);
    await file.save(Buffer.from(obj.bytes), {
      resumable: false,
      contentType: obj.mime,
      metadata: { metadata: { sha256: obj.sha256, bucket: obj.bucket } },
    });
  }

  async getObject(key: string): Promise<StorageObject | null> {
    try {
      const file = this.getBucket().file(key);
      const [exists] = await file.exists();
      if (!exists) return null;
      const [buf] = await file.download();
      const [meta] = await file.getMetadata();
      return {
        key,
        bytes: new Uint8Array(buf),
        mime: meta.contentType || 'application/octet-stream',
        sha256: String(meta.metadata?.sha256 || ''),
        bucket: (meta.metadata?.bucket as StorageObject['bucket']) || 'clean',
      };
    } catch {
      return null;
    }
  }

  async moveToBucket(key: string, target: StorageObject['bucket']): Promise<string> {
    const newKey = key.replace(/^(uploads|clean|quarantine|exports)\//, `${target}/`);
    const bucket = this.getBucket();
    await bucket.file(key).move(newKey);
    return newKey;
  }

  async createSignedDownloadUrl(
    key: string,
    ttlSeconds: number,
    watermark?: SignedDownloadResult['watermark']
  ): Promise<SignedDownloadResult> {
    const expiresMs = Date.now() + ttlSeconds * 1000;
    const [url] = await this.getBucket().file(key).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: expiresMs,
    });
    return {
      url,
      expiresAt: new Date(expiresMs).toISOString(),
      watermark: watermark
        ? { ...watermark, downloadedAtIst: watermark.downloadedAtIst || formatUtcAsIst(new Date().toISOString()) }
        : undefined,
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.getBucket().file(key).delete({ ignoreNotFound: true });
  }
}

export interface FirebaseAdminAdapterConfig {
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

export interface FirebaseAdminAdapterBundle {
  db: Firestore;
  storage: StorageAdapter;
  repositories: RepositoryBundle;
}

export function createFirebaseAdminAdapter(
  config: FirebaseAdminAdapterConfig = {}
): FirebaseAdminAdapterBundle {
  const db = getAdminFirestore(config.firestoreDatabaseId);
  const storage = new FirebaseAdminStorageAdapter(config.storageBucket || '');

  const repositories: RepositoryBundle = {
    institutes: new AdminBaseRepository<Institute>(db, FIRESTORE_COLLECTIONS.institutes),
    departments: new AdminBaseRepository<Department>(db, FIRESTORE_COLLECTIONS.departments),
    programmes: new AdminBaseRepository<Programme>(db, FIRESTORE_COLLECTIONS.programmes),
    verticals: new AdminBaseRepository<Vertical>(db, FIRESTORE_COLLECTIONS.verticals),
    metadataSchemas: new AdminBaseRepository<MetadataSchema>(db, FIRESTORE_COLLECTIONS.metadataSchemas),
    themes: new AdminBaseRepository<Theme>(db, FIRESTORE_COLLECTIONS.themes),
    users: new AdminUserRepository(db, FIRESTORE_COLLECTIONS.users),
    userProfiles: new AdminBaseRepository<UserProfile>(db, FIRESTORE_COLLECTIONS.userProfiles),
    studentProfiles: new AdminBaseRepository<StudentProfile>(db, FIRESTORE_COLLECTIONS.studentProfiles),
    expertProfiles: new AdminBaseRepository<ExpertProfile>(db, FIRESTORE_COLLECTIONS.expertProfiles),
    roleAssignments: new AdminBaseRepository<RoleAssignment>(db, FIRESTORE_COLLECTIONS.roleAssignments),
    grants: new AdminBaseRepository<Grant>(db, FIRESTORE_COLLECTIONS.grants),
    projects: new AdminProjectRepository(db, FIRESTORE_COLLECTIONS.projects),
    projectMembers: new AdminBaseRepository<ProjectMember>(db, FIRESTORE_COLLECTIONS.projectMembers),
    milestones: new AdminBaseRepository<Milestone>(db, FIRESTORE_COLLECTIONS.milestones),
    comments: new AdminBaseRepository<Comment>(db, FIRESTORE_COLLECTIONS.comments),
    files: new AdminBaseRepository<FileRecord>(db, FIRESTORE_COLLECTIONS.files),
    fileVersions: new AdminFileVersionRepository(db),
    iprRequests: new AdminIprRequestRepository(db, FIRESTORE_COLLECTIONS.iprRequests),
    iprRoutingRules: new AdminBaseRepository<IprRoutingRule>(db, FIRESTORE_COLLECTIONS.iprRoutingRules),
    iprInventors: new AdminBaseRepository<IprInventor>(db, FIRESTORE_COLLECTIONS.iprInventors),
    iprDrafts: new AdminIprDraftRepository(db),
    iprReviews: new AdminBaseRepository<IprReview>(db, FIRESTORE_COLLECTIONS.iprReviews),
    templateVersions: new AdminBaseRepository<TemplateVersion>(db, FIRESTORE_COLLECTIONS.templateVersions),
    deadlineRules: new AdminBaseRepository<DeadlineRule>(db, FIRESTORE_COLLECTIONS.deadlineRules),
    feeRules: new AdminBaseRepository<FeeRule>(db, FIRESTORE_COLLECTIONS.feeRules),
    rubricConfigs: new AdminBaseRepository<RubricConfig>(db, FIRESTORE_COLLECTIONS.rubricConfigs),
    approvals: new AdminBaseRepository<Approval>(db, FIRESTORE_COLLECTIONS.approvals),
    auditEvents: new AdminAuditEventRepository(db),
    consents: new AdminBaseRepository<ConsentRecord>(db, FIRESTORE_COLLECTIONS.consents),
    dataPrincipalRequests: new AdminBaseRepository<DataPrincipalRequest>(
      db,
      FIRESTORE_COLLECTIONS.dataPrincipalRequests
    ),
    notifications: new AdminBaseRepository<NotificationRecord>(db, FIRESTORE_COLLECTIONS.notifications),
    notificationPreferences: new AdminBaseRepository<NotificationPreference>(
      db,
      FIRESTORE_COLLECTIONS.notificationPreferences
    ),
    jobs: new AdminBaseRepository<JobRun>(db, FIRESTORE_COLLECTIONS.jobs),
    exports: new AdminBaseRepository<EvidenceExport>(db, FIRESTORE_COLLECTIONS.exports),
    idempotency: {
      async get(key: string) {
        const snap = await db.collection(FIRESTORE_COLLECTIONS.idempotency).doc(key).get();
        return snap.exists ? (snap.data() as IdempotencyRecord) : null;
      },
      async set(record: IdempotencyRecord) {
        await db.collection(FIRESTORE_COLLECTIONS.idempotency).doc(record.key).set(stripUndefined(record));
      },
    },
    activityEvents: new AdminActivityEventRepository(db),
    gitConfigs: new AdminBaseRepository<GitConfig>(db, FIRESTORE_COLLECTIONS.gitConfigs),
    gitLinks: new AdminBaseRepository<GitLink>(db, FIRESTORE_COLLECTIONS.gitLinks),
    gitIdentities: new AdminBaseRepository<GitIdentity>(db, FIRESTORE_COLLECTIONS.gitIdentities),
    contributionSummaries: new AdminBaseRepository<ContributionSummary>(
      db,
      FIRESTORE_COLLECTIONS.contributionSummaries
    ),
    fairnessFlags: new AdminBaseRepository<FairnessFlag>(db, FIRESTORE_COLLECTIONS.fairnessFlags),
    checkInSchedules: new AdminBaseRepository<CheckInSchedule>(db, FIRESTORE_COLLECTIONS.checkInSchedules),
    checkIns: new AdminCheckInRepository(db, FIRESTORE_COLLECTIONS.checkIns),
    checkInAmendments: new AdminBaseRepository<CheckInAmendment>(db, FIRESTORE_COLLECTIONS.checkInAmendments),
    activityProfiles: new AdminBaseRepository<ActivityProfile>(db, FIRESTORE_COLLECTIONS.activityProfiles),
    healthRules: new AdminBaseRepository<HealthRule>(db, FIRESTORE_COLLECTIONS.healthRules),
    healthSnapshots: new AdminHealthSnapshotRepository(db),
    webhookDeliveries: {
      async has(deliveryId: string) {
        const snap = await db.collection(FIRESTORE_COLLECTIONS.webhookDeliveries).doc(deliveryId).get();
        return snap.exists;
      },
      async mark(deliveryId: string, receivedAt: string) {
        await db
          .collection(FIRESTORE_COLLECTIONS.webhookDeliveries)
          .doc(deliveryId)
          .set({ id: deliveryId, receivedAt });
      },
      async count() {
        const agg = await db.collection(FIRESTORE_COLLECTIONS.webhookDeliveries).count().get();
        return agg.data().count;
      },
      async purgeOlderThan(cutoffIso: string) {
        const snap = await db
          .collection(FIRESTORE_COLLECTIONS.webhookDeliveries)
          .where('receivedAt', '<', cutoffIso)
          .limit(200)
          .get();
        for (const d of snap.docs) {
          await d.ref.delete();
        }
        return snap.size;
      },
    } satisfies WebhookDeliveryStore,
    understandingPolicies: new AdminBaseRepository<AnalysisPolicy>(
      db,
      FIRESTORE_COLLECTIONS.understandingPolicies
    ),
    understandingRuns: new AdminUnderstandingRunRepository(db, FIRESTORE_COLLECTIONS.understandingRuns),
    graphArtifacts: {
      async getByRunId(runId: string) {
        const snap = await db.collection(FIRESTORE_COLLECTIONS.graphArtifacts).doc(runId).get();
        return snap.exists ? (snap.data() as GraphArtifact) : null;
      },
      async put(artifact: GraphArtifact) {
        await db
          .collection(FIRESTORE_COLLECTIONS.graphArtifacts)
          .doc(artifact.runId)
          .set(stripUndefined(artifact));
        return artifact;
      },
      async delete(runId: string) {
        await db.collection(FIRESTORE_COLLECTIONS.graphArtifacts).doc(runId).delete();
      },
    } satisfies GraphArtifactRepository,
    graphDiffs: {
      async getById(id: string) {
        const snap = await db.collection(FIRESTORE_COLLECTIONS.graphDiffs).doc(id).get();
        return snap.exists ? (snap.data() as GraphDiff) : null;
      },
      async put(diff: GraphDiff) {
        await db.collection(FIRESTORE_COLLECTIONS.graphDiffs).doc(diff.id).set(stripUndefined(diff));
        return diff;
      },
      async listByProject(projectId: string) {
        const snap = await db
          .collection(FIRESTORE_COLLECTIONS.graphDiffs)
          .where('projectId', '==', projectId)
          .limit(DEFAULT_LIST_LIMIT)
          .get();
        return snap.docs.map((d) => d.data() as GraphDiff);
      },
    } satisfies GraphDiffRepository,
    understandingCache: {
      async get(key: string) {
        const snap = await db.collection(FIRESTORE_COLLECTIONS.understandingCache).doc(key).get();
        return snap.exists ? (snap.data() as { runId: string; storedAt: string }) : null;
      },
      async set(key: string, runId: string, storedAt: string) {
        await db.collection(FIRESTORE_COLLECTIONS.understandingCache).doc(key).set({ runId, storedAt });
      },
    } satisfies UnderstandingCacheStore,
    snapshot() {
      // Firestore transactions use server-side atomic writes rather than memory snapshots.
      return null;
    },
    restore() {
      // No-op for Firestore Admin adapter.
    },
  };

  return { db, storage, repositories };
}
