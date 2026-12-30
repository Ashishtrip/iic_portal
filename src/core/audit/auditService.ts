import { canonicalJson, generateUuid, sha256String } from '../crypto';
import { AppError } from '../errors';
import { AuditEventRepository, BaseRepository } from '../repositories/interfaces';
import { allow } from '../policy/policy';
import { AuditEvent, Role, SessionActor, UserProfile } from '../types';
import { nowUtcIso } from '../time';

export const AUDIT_MAX_EXPORT_ROWS = 50_000;
export const GENESIS_HASH = 'GENESIS_00000000000000000000000000000000000000000000000000000000';

export interface AuditChainVerification {
  valid: boolean;
  checkedCount: number;
  brokenAtIndex: number | null;
  brokenEventId: string | null;
  reason: string | null;
}

export interface AuditSearchFilter {
  actorId?: string;
  action?: string;
  recordType?: string;
  recordId?: string;
  fromIso?: string;
  toIso?: string;
}

// Hash strictly covers non-PII immutable audit facts. Mutable PII (name, email, initials)
// lives in the separate `user_profiles` collection so DPDP erasure never mutates hash-chained rows.
export async function computeAuditEventHash(
  row: Omit<AuditEvent, 'hash'>
): Promise<string> {
  const material = canonicalJson({
    id: row.id,
    instituteId: row.instituteId,
    actorId: row.actorId,
    actorRole: row.actorRole,
    action: row.action,
    recordType: row.recordType,
    recordId: row.recordId,
    at: row.at,
    before: row.before,
    after: row.after,
    prevHash: row.prevHash,
  });
  return sha256String(material);
}

export class AuditService {
  constructor(
    private readonly repo: AuditEventRepository,
    private readonly clock: () => Date = () => new Date(),
    private readonly userProfiles?: BaseRepository<UserProfile>
  ) {}

  private async upsertActorProfile(params: {
    instituteId: string;
    actorId: string;
    actorName: string;
    at: string;
  }): Promise<void> {
    if (!this.userProfiles || !params.actorId || params.actorId === 'SYSTEM') return;
    const existing = await this.userProfiles.getById(params.actorId);
    if (existing?.erased) return;
    if (!existing) {
      const initials = (params.actorName || params.actorId)
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() ?? '')
        .join('') || 'U';
      await this.userProfiles.insert({
        id: params.actorId,
        userId: params.actorId,
        instituteId: params.instituteId,
        createdAt: params.at,
        updatedAt: params.at,
        createdBy: params.actorId,
        email: '',
        name: params.actorName || params.actorId,
        initials,
        erased: false,
        erasedAt: null,
      });
    }
  }

  private async attachDisplayNames(rows: AuditEvent[]): Promise<AuditEvent[]> {
    if (!this.userProfiles) return rows;
    const profiles = await this.userProfiles.list();
    const profileMap = new Map(profiles.map((p) => [p.id, p]));
    return rows.map((row) => {
      const prof = profileMap.get(row.actorId);
      if (!prof) return row;
      return {
        ...row,
        actorName: prof.erased ? 'Erased User' : prof.name || row.actorName,
        anonymised: prof.erased || row.anonymised,
      };
    });
  }

  async record(params: {
    instituteId: string;
    actorId: string;
    actorName: string;
    actorRole: Role | 'SYSTEM';
    action: string;
    recordType: string;
    recordId: string;
    ip: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
  }): Promise<AuditEvent> {
    const latest = await this.repo.getLatest(params.instituteId);
    const prevHash = latest?.hash ?? GENESIS_HASH;
    const at = nowUtcIso(this.clock);
    await this.upsertActorProfile({
      instituteId: params.instituteId,
      actorId: params.actorId,
      actorName: params.actorName,
      at,
    });
    const draft: Omit<AuditEvent, 'hash'> = {
      id: generateUuid(),
      instituteId: params.instituteId,
      createdAt: at,
      updatedAt: at,
      createdBy: params.actorId,
      actorId: params.actorId,
      // Persisted audit rows store zero inline PII; names are joined from user_profiles on read.
      actorName: params.actorId === 'SYSTEM' ? 'System' : '',
      actorRole: params.actorRole,
      action: params.action,
      recordType: params.recordType,
      recordId: params.recordId,
      at,
      ip: '0.0.0.0',
      before: params.before ?? null,
      after: params.after ?? null,
      prevHash,
    };
    const hash = await computeAuditEventHash(draft);
    const inserted = await this.repo.insert({ ...draft, hash });
    return {
      ...inserted,
      actorName: params.actorName || inserted.actorName,
    };
  }

  async verifyChain(instituteId: string): Promise<AuditChainVerification> {
    const rows = await this.repo.listByInstitute(instituteId);
    let expectedPrev = GENESIS_HASH;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.prevHash !== expectedPrev) {
        return {
          valid: false,
          checkedCount: i + 1,
          brokenAtIndex: i,
          brokenEventId: row.id,
          reason: `prevHash mismatch at row ${i} (${row.action}). Expected ${expectedPrev.slice(0, 12)}..., found ${row.prevHash.slice(0, 12)}...`,
        };
      }
      const { hash, ...rest } = row;
      const recomputed = await computeAuditEventHash(rest);
      if (recomputed !== hash) {
        return {
          valid: false,
          checkedCount: i + 1,
          brokenAtIndex: i,
          brokenEventId: row.id,
          reason: `SHA-256 content digest mismatch at row ${i} (${row.action}).`,
        };
      }
      expectedPrev = row.hash;
    }

    return {
      valid: true,
      checkedCount: rows.length,
      brokenAtIndex: null,
      brokenEventId: null,
      reason: null,
    };
  }

  async search(
    actor: SessionActor,
    filter: AuditSearchFilter = {},
    options?: { limit?: number; offset?: number }
  ): Promise<{ items: AuditEvent[]; total: number; truncated: boolean }> {
    const decision = allow(actor, 'audit.view', {
      instituteId: actor.user.instituteId,
      resourceType: 'AUDIT',
    });
    if (!decision.allowed) {
      throw new AppError('FORBIDDEN', decision.reason);
    }

    const all = await this.repo.listByInstitute(actor.user.instituteId);
    const filtered = all.filter((ev) => {
      if (decision.level === 'OWN_ACTIONS' && ev.actorId !== actor.user.id) return false;
      if (
        decision.level === 'ALL_IPR' &&
        !ev.recordType.toUpperCase().includes('IPR') &&
        !ev.action.toLowerCase().includes('ipr') &&
        !ev.action.toLowerCase().includes('ip hold') &&
        !ev.action.toLowerCase().includes('grant')
      ) {
        return false;
      }
      if (decision.level === 'SCOPED') {
        const afterDept = typeof ev.after?.departmentId === 'string' ? ev.after.departmentId : undefined;
        const afterProj = typeof ev.after?.projectId === 'string' ? ev.after.projectId : undefined;
        const sc = allow(actor, 'audit.view', {
          instituteId: ev.instituteId,
          departmentId: afterDept,
          projectId: afterProj,
          resourceType: 'AUDIT',
        });
        if (!sc.allowed) return false;
      }

      if (filter.actorId && ev.actorId !== filter.actorId) return false;
      if (filter.action && !ev.action.toLowerCase().includes(filter.action.toLowerCase())) return false;
      if (filter.recordType && ev.recordType !== filter.recordType) return false;
      if (filter.recordId && ev.recordId !== filter.recordId) return false;
      if (filter.fromIso && ev.at < filter.fromIso) return false;
      if (filter.toIso && ev.at > filter.toIso) return false;
      return true;
    });

    const newestFirst = [...filtered].reverse();
    const limit = Math.min(options?.limit ?? 100, AUDIT_MAX_EXPORT_ROWS);
    const offset = Math.max(0, options?.offset ?? 0);
    const sliced = newestFirst.slice(offset, offset + limit);
    const hydrated = await this.attachDisplayNames(sliced);
    return {
      items: hydrated,
      total: newestFirst.length,
      truncated: newestFirst.length > limit,
    };
  }

  async exportCsv(actor: SessionActor, filter: AuditSearchFilter = {}): Promise<{ csv: string; rowCount: number }> {
    const result = await this.search(actor, filter, { limit: AUDIT_MAX_EXPORT_ROWS, offset: 0 });
    const header = 'id,at,actorId,actorName,actorRole,action,recordType,recordId,prevHash,hash';
    const lines = result.items.map((e) =>
      [
        e.id,
        e.at,
        e.actorId,
        JSON.stringify(e.actorName),
        e.actorRole,
        JSON.stringify(e.action),
        e.recordType,
        e.recordId,
        e.prevHash,
        e.hash,
      ].join(',')
    );
    await this.record({
      instituteId: actor.user.instituteId,
      actorId: actor.user.id,
      actorName: actor.user.name,
      actorRole: actor.roleAssignments[0]?.role ?? 'STUDENT_OWNER',
      action: 'EXPORTED_AUDIT_CSV',
      recordType: 'AUDIT',
      recordId: 'export',
      ip: actor.ip,
      after: { rowCount: result.items.length, filter },
    });
    return { csv: [header, ...lines].join('\n'), rowCount: result.items.length };
  }
}
