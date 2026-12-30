import { describe, expect, it } from 'vitest';
import {
  ALL_ROLES,
  Capability,
  PERMISSION_MATRIX,
} from '../policy/permissions';
import { allow, PolicyResource } from '../policy/policy';
import { createCoreContainer } from '../container';
import { Role, SessionActor } from '../types';

function makeActor(
  role: Role,
  opts?: { projectRole?: 'OWNER' | 'CONTRIBUTOR' | 'VIEWER' | 'MENTOR'; assigned?: boolean; hasGrant?: boolean; mfa?: boolean }
): SessionActor {
  const userId = `u-test-${role.toLowerCase()}`;
  const isProjectRole = role === 'STUDENT_OWNER' || role === 'TEAM_MEMBER' || role === 'FACULTY_MENTOR';
  return {
    user: {
      id: userId,
      instituteId: 'inst-1',
      createdAt: '2026-11-19T00:00:00.000Z',
      updatedAt: '2026-11-19T00:00:00.000Z',
      createdBy: 'system',
      email: `${role.toLowerCase()}@college.ac.in`,
      name: role,
      initials: role.slice(0, 2),
      programmeId: 'prog-mca',
      departmentId: 'dept-ca',
      status: 'ACTIVE',
      dobBand: '18_PLUS',
      isExternal: false,
      mfaVerified: opts?.mfa ?? true,
      deletedAt: null,
      authSubject: `sso:${userId}`,
    },
    roleAssignments: isProjectRole
      ? []
      : [
          {
            id: `ra-${role}`,
            instituteId: 'inst-1',
            createdAt: '2026-11-19T00:00:00.000Z',
            updatedAt: '2026-11-19T00:00:00.000Z',
            createdBy: 'system',
            userId,
            role,
            scopeType:
              role === 'INNOVATION_HEAD'
                ? 'PROGRAMME'
                : role === 'VERTICAL_LEAD'
                ? 'VERTICAL'
                : 'INSTITUTE',
            scopeId:
              role === 'INNOVATION_HEAD'
                ? 'prog-mca'
                : role === 'VERTICAL_LEAD'
                ? 'STARTUP'
                : 'inst-1',
            programmeId: role === 'INNOVATION_HEAD' ? 'prog-mca' : null,
            verticalId: role === 'VERTICAL_LEAD' ? 'STARTUP' : null,
            startsOn: '2026-09-01',
            endsOn: '2027-08-31',
            grantedBy: 'system',
          },
        ],
    projectRoles:
      opts?.projectRole
        ? { 'proj-1': opts.projectRole }
        : role === 'STUDENT_OWNER'
        ? { 'proj-1': 'OWNER' }
        : role === 'TEAM_MEMBER'
        ? { 'proj-1': 'CONTRIBUTOR' }
        : role === 'FACULTY_MENTOR'
        ? { 'proj-1': 'MENTOR' }
        : {},
    grants: opts?.hasGrant
      ? [
          {
            id: 'grant-1',
            instituteId: 'inst-1',
            createdAt: '2026-11-19T00:00:00.000Z',
            updatedAt: '2026-11-19T00:00:00.000Z',
            createdBy: 'system',
            granteeId: userId,
            resourceType: 'IPR_REQUEST',
            resourceId: 'ipr-1',
            permission: 'ipr.draft.read',
            expiresAt: '2027-08-31T23:59:59.000Z',
            grantedBy: 'system',
            reason: 'Explicit test grant',
            isBreakGlass: false,
          },
          {
            id: 'grant-ua-read',
            instituteId: 'inst-1',
            createdAt: '2026-11-19T00:00:00.000Z',
            updatedAt: '2026-11-19T00:00:00.000Z',
            createdBy: 'system',
            granteeId: userId,
            resourceType: 'UNDERSTANDING_RUN',
            resourceId: 'run-1',
            permission: 'understanding.read_detail',
            expiresAt: '2027-08-31T23:59:59.000Z',
            grantedBy: 'system',
            reason: 'Explicit understanding read grant',
            isBreakGlass: false,
          },
          {
            id: 'grant-ua-export',
            instituteId: 'inst-1',
            createdAt: '2026-11-19T00:00:00.000Z',
            updatedAt: '2026-11-19T00:00:00.000Z',
            createdBy: 'system',
            granteeId: userId,
            resourceType: 'UNDERSTANDING_RUN',
            resourceId: 'run-1',
            permission: 'understanding.export',
            expiresAt: '2027-08-31T23:59:59.000Z',
            grantedBy: 'system',
            reason: 'Explicit understanding export grant',
            isBreakGlass: false,
          },
        ]
      : [],
    mfaClaim: opts?.mfa ?? true,
    sessionId: 'sess-test',
    ip: '127.0.0.1',
  };
}

describe('Permission Matrix (11 roles × 25 capabilities)', () => {
  const capabilities = Object.keys(PERMISSION_MATRIX) as Capability[];

  it('covers all 11 roles across all 25 capabilities', () => {
    expect(ALL_ROLES).toHaveLength(11);
    expect(capabilities).toHaveLength(25);
    expect(ALL_ROLES).toContain('VERTICAL_LEAD');
    for (const cap of capabilities) {
      for (const role of ALL_ROLES) {
        expect(PERMISSION_MATRIX[cap][role]).toBeDefined();
      }
    }
  });

  for (const cap of capabilities) {
    for (const role of ALL_ROLES) {
      const expected = PERMISSION_MATRIX[cap][role];
      it(`${cap} × ${role} => ${expected}`, () => {
        const needsExplicitGrant =
          (role === 'IP_EXPERT' && (cap === 'ipr.draft.read' || cap === 'ipr.stage.review_approve' || cap === 'understanding.detail.view')) ||
          (role === 'IPR_COORDINATOR' && (cap === 'understanding.detail.view' || cap === 'understanding.export'));
        const actor = makeActor(role, {
          assigned: role === 'IP_EXPERT',
          hasGrant: needsExplicitGrant,
        });
        const resourceType: PolicyResource['resourceType'] =
          cap === 'understanding.config.manage'
            ? 'CONFIG'
            : cap === 'understanding.detail.view' || cap === 'understanding.export'
              ? 'UNDERSTANDING_RUN'
              : cap.startsWith('ipr.')
                ? 'IPR_REQUEST'
                : 'PROJECT';
        const resourceId =
          resourceType === 'UNDERSTANDING_RUN'
            ? 'run-1'
            : resourceType === 'IPR_REQUEST'
              ? 'ipr-1'
              : 'proj-1';
        const resource: PolicyResource = {
          instituteId: 'inst-1',
          programmeId: 'prog-mca',
          coProgrammeIds: ['prog-pgdm'],
          departmentId: 'dept-ca',
          themeId: 'theme-1',
          verticals: ['STARTUP'],
          category: cap.startsWith('understanding.') ? 'SOFTWARE' : 'HARDWARE',
          projectId: 'proj-1',
          assignedExpertId: role === 'IP_EXPERT' ? actor.user.id : 'other-expert',
          resourceType,
          resourceId,
          ipHold: false,
          iprLinked: true,
          shareCheckInSummaryWithHeads: true,
          archived: false,
          locked: false,
        };
        const decision = allow(actor, cap, resource);
        if (expected === 'NONE') {
          expect(decision.allowed).toBe(false);
        } else {
          expect(decision.allowed).toBe(true);
          expect(decision.level).toBe(expected);
        }
      });
    }
  }

  it('denies monitoring roles (incl. VERTICAL_LEAD) IPR draft read at service layer without explicit grant', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const convener = await core.auth.buildActor('u-convener', true);
    const req = await core.ipr.getRequestById(convener, 'ipr-hw-coldchain-pat');
    expect(req.ideaForm.problem).toContain('[Protected');
    expect(req.dossierHtml).toBeNull();

    const startupLead = await core.auth.buildActor('u-lead-startup', true);
    // proj-coldchain is co-programme PGDM + secondaryVertical STARTUP, so metadata is visible REDACTED only
    const startupInScope = await core.ipr.getRequestById(startupLead, 'ipr-hw-coldchain-pat');
    expect(startupInScope.ideaForm.problem).toContain('[Protected');
    expect(startupInScope.dossierHtml).toBeNull();
    // proj-hw-queue is BCA + INNOVATION (out of scope for STARTUP lead)
    await expect(core.ipr.getRequestById(startupLead, 'ipr-hw-queue-d2')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('allows SUPER_ADMIN IPR draft read ONLY after creating an audited break-glass grant', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const superAdmin = await core.auth.buildActor('u-super', true);
    const redacted = await core.ipr.getRequestById(superAdmin, 'ipr-hw-coldchain-pat');
    expect(redacted.ideaForm.problem).toContain('[Protected');

    await core.admin.createBreakGlassGrant({
      actor: superAdmin,
      resourceType: 'IPR_REQUEST',
      resourceId: 'ipr-hw-coldchain-pat',
      permission: 'ipr.draft.read',
      reason: 'Emergency integrity verification approved by Convener',
      ttlHours: 2,
    });

    const refreshed = await core.auth.buildActor('u-super', true);
    const full = await core.ipr.getRequestById(refreshed, 'ipr-hw-coldchain-pat');
    expect(full.ideaForm.problem).not.toContain('[Protected');

    const convenerNotifs = await core.notifications.listForUser('u-convener');
    expect(convenerNotifs.some((n) => n.type === 'SECURITY_BREAK_GLASS')).toBe(true);
  });
});
