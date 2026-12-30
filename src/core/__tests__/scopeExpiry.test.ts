import { describe, expect, it } from 'vitest';
import { createCoreContainer } from '../container';
import { allow } from '../policy/policy';

describe('Dynamic scope expiry without relying on cron jobs', () => {
  it('excludes expired role assignments immediately in allow() and listProjects()', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    // Create a prog-baeco project owned by u-meera (u-priya is NOT a member/owner)
    const meera = await core.auth.buildActor('u-meera', false);
    const otherBaeco = await core.projects.createProject({
      actor: meera,
      title: 'Regional Fiscal Multiplier Study',
      abstract: 'Independent faculty study not shared with u-priya.',
      domain: 'Public Economics',
      programmeId: 'prog-baeco',
      themeId: 'theme-public',
      sdgTags: ['SDG 8'],
      category: 'THESIS_WHITE_PAPER',
      primaryVertical: 'RD',
      categoryMetadata: {
        title: 'Regional Fiscal Multiplier Study',
        researchQuestion: 'What is the state capital expenditure multiplier?',
        workType: 'policy brief',
        methodology: 'Panel SVAR',
        abstract: 'Estimated multiplier of 1.6x.',
        keywords: ['fiscal'],
        supervisor: 'Dr. Meera Iyer',
        publicationStatus: 'none',
      },
      verticalMetadata: {
        researchArea: 'Macroeconomics',
        principalInvestigator: 'Dr. Meera Iyer',
      },
      academicYear: '2026-27',
      mentorUserId: 'u-meera',
    });

    // Seeded user u-priya has INNOVATION_HEAD on prog-baeco that expired on 2026-08-31.
    // We DO NOT run any background scope_expiry job here!
    const priya = await core.auth.buildActor('u-priya', true);
    expect(priya.roleAssignments.some((a) => a.id === 'ra-expired')).toBe(false);

    // Direct policy check against a prog-baeco project she is NOT a member of must fail.
    const decision = allow(priya, 'project.dashboard.view', {
      instituteId: priya.user.instituteId,
      programmeId: 'prog-baeco',
      departmentId: 'dept-econ',
      themeId: 'theme-public',
      verticals: ['RD'],
      category: 'THESIS_WHITE_PAPER',
      projectId: otherBaeco.id,
      resourceType: 'PROJECT',
      resourceId: otherBaeco.id,
    });
    expect(decision.allowed).toBe(false);

    // listProjects must not return prog-baeco projects she doesn't own/join.
    const list = await core.projects.listProjects(priya);
    expect(list.items.some((p) => p.id === otherBaeco.id)).toBe(false);
  });
});
