import { describe, expect, it } from 'vitest';
import { createCoreContainer } from '../container';

describe('IP Hold enforcement & public Git link warning', () => {
  it('starting an IPR request atomically sets ipHold=true & forces PRIVATE visibility', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const owner = await core.auth.buildActor('u-aarav', false);
    const createdProj = await core.projects.createProject({
      actor: owner,
      title: 'Shuttle Demand Router',
      abstract: 'Occupancy-aware dispatch headway scheduler for campus shuttles.',
      domain: 'Smart Mobility',
      programmeId: 'prog-mca',
      themeId: 'theme-digital',
      sdgTags: ['SDG 11'],
      category: 'SOFTWARE',
      primaryVertical: 'INNOVATION',
      categoryMetadata: {
        problem: 'Unbalanced campus shuttle wait times.',
        targetUsers: 'Daily student commuters',
        techStackTags: ['TypeScript', 'Node.js'],
        platform: 'web',
        deploymentStatus: 'demo',
        usesAiMl: false,
        personalDataHandled: false,
      },
      academicYear: '2026-27',
      mentorUserId: 'u-kavita',
    });

    await core.projects.changeVisibility({
      actor: owner,
      projectId: createdProj.id,
      targetVisibility: 'INSTITUTE',
    });

    const before = await core.repos.projects.getById(createdProj.id);
    expect(before?.visibility).toBe('INSTITUTE');
    expect(before?.ipHold).toBe(false);

    await core.ipr.createIprRequest({
      actor: owner,
      projectId: createdProj.id,
      type: 'PATENT',
      ideaForm: {
        type: 'PATENT',
        title: 'Shuttle Router',
        problem: 'Wait times',
        existingSolutions: 'Fixed schedule',
        whatIsNew: 'Dynamic headway',
        howItWorks: 'Occupancy sensing',
        developmentStage: 'PROTOTYPE',
        fundingOrSponsor: 'IIC',
        ownershipDeclaration: 'Student authored',
        collegeResourcesUsed: 'Lab',
        facultyGuideId: 'u-kavita',
        applicantTypeRequest: 'INSTITUTE',
        priorPublicDisclosures: [],
        hasPriorDisclosure: false,
        isSoftwareRelated: false,
      },
    });

    const after = await core.repos.projects.getById(createdProj.id);
    expect(after?.ipHold).toBe(true);
    expect(after?.visibility).toBe('PRIVATE');
    expect(after?.secondaryVerticals).toContain('IPR');

    // Visibility changes beyond PRIVATE must be blocked
    await expect(
      core.projects.changeVisibility({
        actor: owner,
        projectId: createdProj.id,
        targetVisibility: 'INSTITUTE',
      })
    ).rejects.toMatchObject({ code: 'IP_HOLD_ACTIVE' });
  });

  it('linking a PUBLIC Git repo on an IP-held project returns a warning and notifies the IPR Coordinator', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const owner = await core.auth.buildActor('u-aarav', false);
    const linked = await core.projects.linkGitRepository({
      actor: owner,
      projectId: 'proj-coldchain',
      gitUrl: 'https://github.com/student/coldchain-public-demo',
    });

    expect(linked.project.gitVisibility).toBe('PUBLIC');
    expect(linked.warning).toContain('IP Hold');

    const coordNotifs = await core.notifications.listForUser('u-ipr-coord');
    expect(coordNotifs.some((n) => n.type === 'GIT_PUBLIC_WARNING')).toBe(true);
  });

  it('releasing IP Hold requires IPR_COORDINATOR role AND a non-empty official number', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const owner = await core.auth.buildActor('u-aarav', false);
    const coord = await core.auth.buildActor('u-ipr-coord', true);

    await expect(
      core.ipr.releaseIpHold({
        actor: owner,
        projectId: 'proj-sw-kirana',
        officialNumber: 'SW-2026-99999',
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      core.ipr.releaseIpHold({
        actor: coord,
        projectId: 'proj-sw-kirana',
        officialNumber: '   ',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const released = await core.ipr.releaseIpHold({
      actor: coord,
      projectId: 'proj-sw-kirana',
      officialNumber: 'SW-2026-99999',
    });
    expect(released.released).toBe(true);
    const project = await core.repos.projects.getById('proj-sw-kirana');
    expect(project?.ipHold).toBe(false);
  });
});
