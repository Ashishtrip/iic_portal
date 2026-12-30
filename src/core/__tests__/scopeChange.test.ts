import { describe, expect, it } from 'vitest';
import { createCoreContainer } from '../container';
import { VALIDATOR_REGISTRY } from '../modules/moduleB/validators';
import { migrateLegacySnapshot } from '../migration';
import { allow } from '../policy/policy';
import { TemplateSection } from '../types';

const enc = new TextEncoder();

const sec = (key: string, overrides?: Partial<TemplateSection>): TemplateSection => ({
  key,
  label: key,
  type: 'RICH_TEXT',
  required: true,
  helpText: '',
  goodExample: '',
  badExample: '',
  sourceRef: 'test',
  validators: [],
  ...overrides,
});

describe('Scope Change Requirements (Programme / Vertical / Category / Routing / Multi-IPR)', () => {
  it('1. Programme & co-programme scope: BBA head sees co-programme metadata read-only and cannot edit co-programme records', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const headBba = await core.auth.buildActor('u-head-bba', true);

    // Cannot see MCA-only project
    await expect(core.projects.getProjectById(headBba, 'proj-sw-kirana')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // Can see co-programme projects (prog-bba is in coProgrammeIds)
    const coProj = await core.projects.getProjectById(headBba, 'proj-sw-carbon');
    expect(coProj.programmeId).toBe('prog-bca');
    expect(coProj.coProgrammeIds).toContain('prog-bba');

    // Cannot edit co-programme project metadata (primary programme head owns edits; masked as NOT_FOUND)
    await expect(
      core.projects.updateProject({
        actor: headBba,
        projectId: 'proj-sw-carbon',
        patch: { title: 'Unauthorized Co-Programme Edit' },
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // Primary BBA head CAN edit own primary programme project metadata
    const ownProj = await core.projects.updateProject({
      actor: headBba,
      projectId: 'proj-sw-bba-pos',
      patch: { domain: 'Campus FoodTech' },
    });
    expect(ownProj.domain).toBe('Campus FoodTech');
  });

  it('2. Vertical scope: Startup lead sees only STARTUP-tagged projects inside assigned programmes & never IPR drafts', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const startupLead = await core.auth.buildActor('u-lead-startup', true);
    const list = await core.projects.listProjects(startupLead);

    expect(list.items.length).toBeGreaterThan(0);
    for (const p of list.items) {
      const verticals = [p.primaryVertical, ...(p.secondaryVerticals ?? [])];
      expect(verticals).toContain('STARTUP');
      const progs = [p.programmeId, ...(p.coProgrammeIds ?? [])];
      expect(progs.some((id) => id === 'prog-pgdm' || id === 'prog-bba')).toBe(true);
    }

    // Cannot view non-STARTUP R&D project in BAECO
    await expect(core.projects.getProjectById(startupLead, 'proj-inflation-rd')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // Cannot read IPR draft content even for an in-scope STARTUP project
    const vyaparIpr = await core.ipr.getRequestById(startupLead, 'ipr-sw-vyapar-idea');
    expect(vyaparIpr.ideaForm.problem).toContain('[Protected');
  });

  it('3. Category lock: blocks changing category once any file OR IPR request exists', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const owner = await core.auth.buildActor('u-aarav', false);

    // Project with an existing IPR request
    await expect(
      core.projects.updateProject({
        actor: owner,
        projectId: 'proj-coldchain',
        patch: { category: 'SOFTWARE' },
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // Fresh project: allow category change before files/IPR exist, block after file upload
    const fresh = await core.projects.createProject({
      actor: owner,
      title: 'Fresh Switchable Project',
      abstract: 'Starts as software before first upload.',
      domain: 'EdTech',
      programmeId: 'prog-mca',
      themeId: 'theme-digital',
      sdgTags: ['SDG 4'],
      category: 'SOFTWARE',
      primaryVertical: 'INNOVATION',
      categoryMetadata: {
        problem: 'Need editable category prior to files.',
        targetUsers: 'Students',
        techStackTags: ['React'],
        platform: 'web',
        deploymentStatus: 'none',
        usesAiMl: false,
        personalDataHandled: false,
      },
      academicYear: '2026-27',
      mentorUserId: 'u-kavita',
    });

    const switched = await core.projects.updateProject({
      actor: owner,
      projectId: fresh.id,
      patch: {
        category: 'HARDWARE',
        categoryMetadata: {
          problem: 'Now includes sensor pod.',
          bom: [{ item: 'ESP32', quantity: 1, source: 'Lab', approxCost: 350 }],
          prototypeStage: 'concept',
        },
      },
    });
    expect(switched.category).toBe('HARDWARE');

    await core.filePipeline.uploadFileVersion({
      actor: owner,
      projectId: fresh.id,
      fileName: 'bom.txt',
      mime: 'text/plain',
      bytes: enc.encode('ESP32 x1'),
    });

    await expect(
      core.projects.updateProject({
        actor: owner,
        projectId: fresh.id,
        patch: { category: 'SOFTWARE' },
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('4. Metadata validation per category (SOFTWARE, HARDWARE incl. BOM, THESIS) and vertical (STARTUP, RD)', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const owner = await core.auth.buildActor('u-aarav', false);

    // HARDWARE without BOM row MUST fail
    await expect(
      core.projects.createProject({
        actor: owner,
        title: 'Incomplete Hardware Rig',
        abstract: 'Missing bill of materials.',
        domain: 'IoT',
      programmeId: 'prog-mca',
      themeId: 'theme-agri',
      sdgTags: ['SDG 9'],
      category: 'HARDWARE',
        primaryVertical: 'INNOVATION',
        categoryMetadata: {
          problem: 'Missing BOM',
          bom: [],
          prototypeStage: 'concept',
        },
        academicYear: '2026-27',
        mentorUserId: 'u-kavita',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // THESIS missing researchQuestion/methodology MUST fail
    await expect(
      core.projects.createProject({
        actor: owner,
        title: 'Incomplete Thesis',
        abstract: 'Missing fields.',
        domain: 'Policy',
        programmeId: 'prog-baeco',
        themeId: 'theme-public',
        sdgTags: ['SDG 16'],
        category: 'THESIS_WHITE_PAPER',
        primaryVertical: 'RD',
        categoryMetadata: { title: 'Only Title' },
        academicYear: '2026-27',
        mentorUserId: 'u-meera',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // STARTUP missing stage/businessModelSummary MUST fail
    await expect(
      core.projects.createProject({
        actor: owner,
        title: 'Incomplete Startup',
        abstract: 'Missing vertical metadata.',
        domain: 'SaaS',
        programmeId: 'prog-pgdm',
        themeId: 'theme-digital',
        sdgTags: ['SDG 8'],
        category: 'SOFTWARE',
        primaryVertical: 'STARTUP',
        categoryMetadata: {
          problem: 'P',
          targetUsers: 'U',
          techStackTags: ['React'],
          platform: 'web',
          deploymentStatus: 'demo',
          usesAiMl: false,
          personalDataHandled: false,
        },
        verticalMetadata: {},
        academicYear: '2026-27',
        mentorUserId: 'u-meera',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('5. Routing engine defaults, screening flags, and audited coordinator route override', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const owner = await core.auth.buildActor('u-aarav', false);
    const coord = await core.auth.buildActor('u-ipr-coord', true);

    const swRoute = await core.ipr.evaluateRouting({
      actor: owner,
      category: 'SOFTWARE',
      ideaForm: { title: 'Kirana Ledger App' },
    });
    expect(swRoute.recommendedRoute).toBe('COPYRIGHT');
    expect(swRoute.needsLegalReview).toBe(true);

    const hwRoute = await core.ipr.evaluateRouting({
      actor: owner,
      category: 'HARDWARE',
      ideaForm: { title: 'Smart Valve with ESP32 Firmware', hasEmbeddedSoftware: true },
    });
    expect(hwRoute.recommendedRoute).toBe('PATENT');
    expect(hwRoute.screeningFlags).toContain('CONSIDER_DUAL_PATENT_AND_COPYRIGHT');

    const bizRoute = await core.ipr.evaluateRouting({
      actor: owner,
      category: 'THESIS_WHITE_PAPER',
      ideaForm: {
        title: 'Dynamic Pricing Model for Campus Retail',
        isBusinessMethodOrProcess: true,
        plannedPublicationDate: '2027-02-01',
        plannedPublicationVenue: 'Economics Symposium',
      },
    });
    expect(bizRoute.recommendedRoute).toBe('COPYRIGHT');
    expect(bizRoute.screeningFlags).toContain('NOT_ELIGIBLE_FOR_PATENT_LIKELY');
    expect(bizRoute.screeningFlags).toContain('DISCLOSURE_RISK_PLANNED_PUBLICATION');

    // Coordinator overriding default route on ipr-th-upi-idea (default COPYRIGHT -> PATENT) requires reason
    await expect(
      core.ipr.transition({
        actor: coord,
        requestId: 'ipr-th-upi-idea',
        transitionName: 'APPROVE_IDEA',
        payload: {
          triageOutcome: 'PATENT',
          expertId: 'u-expert-thesis',
          applicantType: 'INSTITUTE',
        },
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const overridden = await core.ipr.transition({
      actor: coord,
      requestId: 'ipr-th-upi-idea',
      transitionName: 'APPROVE_IDEA',
      payload: {
        triageOutcome: 'PATENT',
        expertId: 'u-expert-thesis',
        applicantType: 'INSTITUTE',
        routingOverrideReason: 'Includes novel hardware-linked authentication protocol per counsel note.',
      },
    });
    expect(overridden.request.routingOverrideReason).toContain('novel hardware-linked');
  });

  it('6. Multi-IPR on one project (proj-coldchain) shares IP Hold until ALL open requests are released', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const coord = await core.auth.buildActor('u-ipr-coord', true);

    // Release ONLY the patent request
    const first = await core.ipr.releaseIpHold({
      actor: coord,
      projectId: 'proj-coldchain',
      requestId: 'ipr-hw-coldchain-pat',
      officialNumber: '202621099111',
    });
    expect(first.released).toBe(false);
    expect(first.projectHoldStillActive).toBe(true);
    expect(first.openUnreleasedRequestIds).toEqual(['ipr-hw-coldchain-fw']);
    expect((await core.repos.projects.getById('proj-coldchain'))?.ipHold).toBe(true);

    // Release the second (firmware copyright) request -> NOW project.ipHold clears!
    const second = await core.ipr.releaseIpHold({
      actor: coord,
      projectId: 'proj-coldchain',
      requestId: 'ipr-hw-coldchain-fw',
      officialNumber: 'SW-2026-99222',
    });
    expect(second.released).toBe(true);
    expect(second.projectHoldStillActive).toBe(false);
    expect((await core.repos.projects.getById('proj-coldchain'))?.ipHold).toBe(false);
  });

  it('7. All 6 new pure validators (passing & failing fixtures)', () => {
    // bom_present
    expect(
      VALIDATOR_REGISTRY.bom_present({
        section: sec('bom'),
        value: '',
        contentJson: {},
        figures: [],
        categoryMetadata: { bom: [] },
      })
    ).toHaveLength(1);
    expect(
      VALIDATOR_REGISTRY.bom_present({
        section: sec('bom'),
        value: '',
        contentJson: {},
        figures: [],
        categoryMetadata: { bom: [{ item: 'ESP32', quantity: 1 }] },
      })
    ).toHaveLength(0);

    // drawings_required
    expect(
      VALIDATOR_REGISTRY.drawings_required({
        section: sec('figures', { type: 'FIGURE' }),
        value: '',
        contentJson: {},
        figures: [],
        route: 'PATENT',
      })
    ).toHaveLength(1);
    expect(
      VALIDATOR_REGISTRY.drawings_required({
        section: sec('figures', { type: 'FIGURE' }),
        value: '',
        contentJson: {},
        figures: [{ figureNo: 1, fileId: 'f1', caption: 'Top', sha256: 'abc' }],
        route: 'PATENT',
      })
    ).toHaveLength(0);

    // prototype_evidence_advisory
    const protoAdv = VALIDATOR_REGISTRY.prototype_evidence_advisory({
      section: sec('test_results'),
      value: '',
      contentJson: {},
      figures: [],
    });
    expect(protoAdv).toHaveLength(1);
    expect(protoAdv[0].severity).toBe('ADVISORY');
    expect(
      VALIDATOR_REGISTRY.prototype_evidence_advisory({
        section: sec('test_results'),
        value: 'Bench temperature drift < 0.2C over 12h.',
        contentJson: {},
        figures: [],
      })
    ).toHaveLength(0);

    // similarity_declared
    expect(
      VALIDATOR_REGISTRY.similarity_declared({
        section: sec('similarity'),
        value: 'Not calculated yet',
        contentJson: {},
        figures: [],
      }).length
    ).toBe(2);
    const simWarn = VALIDATOR_REGISTRY.similarity_declared({
      section: sec('similarity'),
      value: '18% similarity — report attached: thesis-sim.pdf',
      contentJson: {},
      figures: [],
      similarityThresholdPct: 12,
    });
    expect(simWarn).toHaveLength(1);
    expect(simWarn[0].severity).toBe('ADVISORY');

    // publication_disclosure_check
    const pubBlocked = VALIDATOR_REGISTRY.publication_disclosure_check({
      section: sec('disclosure'),
      value: '',
      contentJson: {},
      figures: [],
      route: 'PATENT',
      ideaForm: {
        type: 'PATENT',
        title: 'T',
        problem: 'P',
        existingSolutions: 'E',
        whatIsNew: 'W',
        howItWorks: 'H',
        developmentStage: 'IDEA',
        fundingOrSponsor: 'None',
        ownershipDeclaration: 'Yes',
        collegeResourcesUsed: 'None',
        facultyGuideId: 'u-kavita',
        applicantTypeRequest: 'STUDENT',
        hasPriorDisclosure: true,
        priorPublicDisclosures: [
          { channel: 'PAPER', date: '2026-10-01', venue: 'Conference', details: 'Preprint' },
        ],
        isSoftwareRelated: false,
      },
    });
    expect(pubBlocked).toHaveLength(1);
    expect(pubBlocked[0].severity).toBe('BLOCKING');

    expect(
      VALIDATOR_REGISTRY.publication_disclosure_check({
        section: sec('disclosure'),
        value: '',
        contentJson: {},
        figures: [],
        route: 'PATENT',
        publicationDisclosureOverrideReason: 'Verified s.31 exhibition exception.',
        ideaForm: {
          type: 'PATENT',
          title: 'T',
          problem: 'P',
          existingSolutions: 'E',
          whatIsNew: 'W',
          howItWorks: 'H',
          developmentStage: 'IDEA',
          fundingOrSponsor: 'None',
          ownershipDeclaration: 'Yes',
          collegeResourcesUsed: 'None',
          facultyGuideId: 'u-kavita',
          applicantTypeRequest: 'STUDENT',
          hasPriorDisclosure: true,
          priorPublicDisclosures: [
            { channel: 'PAPER', date: '2026-10-01', venue: 'Conference', details: 'Preprint' },
          ],
          isSoftwareRelated: false,
        },
      })
    ).toHaveLength(0);

    // third_party_components_declared
    expect(
      VALIDATOR_REGISTRY.third_party_components_declared({
        section: sec('third_party'),
        value: '',
        contentJson: {},
        figures: [],
      })
    ).toHaveLength(1);
    expect(
      VALIDATOR_REGISTRY.third_party_components_declared({
        section: sec('third_party'),
        value: 'None',
        contentJson: {},
        figures: [],
      })
    ).toHaveLength(0);
  });

  it('8. Expert assignment honours ExpertProfile categories and warns on mismatch; reviewer load by category matches open requests', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const coord = await core.auth.buildActor('u-ipr-coord', true);
    const load = await core.ipr.getReviewerLoadByCategory(coord);
    const hwLoad = load.find((l) => l.userId === 'u-expert-hw');
    expect(hwLoad).toBeDefined();
    expect(hwLoad?.categories).toContain('HARDWARE');
    expect(hwLoad?.activeByCategory.HARDWARE).toBeGreaterThanOrEqual(3);

    // Assigning HARDWARE expert (u-expert-hw) to THESIS_WHITE_PAPER request sets expertMatchWarning
    const approved = await core.ipr.transition({
      actor: coord,
      requestId: 'ipr-th-upi-idea',
      transitionName: 'APPROVE_IDEA',
      payload: {
        triageOutcome: 'COPYRIGHT',
        expertId: 'u-expert-hw',
        applicantType: 'INSTITUTE',
      },
    });
    expect(approved.request.expertMatchWarning).toContain('does not list category');
  });

  it('9. Dashboard programme × category × vertical matrix sums match visible list length and hidden totals stay opaque', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const headPgdm = await core.auth.buildActor('u-head-pgdm', true);
    const list = await core.projects.listProjects(headPgdm);
    const dash = await core.admin.getScopedDashboard(headPgdm);

    const matrixSum = dash.matrix.reduce((sum, cell) => sum + cell.count, 0);
    expect(matrixSum).toBe(list.items.length);
    expect(dash.visibleProjectsCount).toBe(list.items.length);
    expect(dash.hiddenProjectsTotalOnly).toBe(22 - list.items.length);
  });

  it('10. Migration from legacy department/theme snapshot preserves equivalent user permissions', () => {
    const legacy = {
      users: [
        {
          id: 'u-legacy-head',
          instituteId: 'inst-1',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          createdBy: 'system',
          email: 'head@college.ac.in',
          name: 'Legacy Head',
          initials: 'LH',
          departmentId: 'dept-mgmt',
          status: 'ACTIVE' as const,
          dobBand: '18_PLUS' as const,
          isExternal: false,
          mfaVerified: true,
          deletedAt: null,
          authSubject: 'sso:legacyhead',
        },
      ],
      roleAssignments: [
        {
          id: 'ra-legacy',
          instituteId: 'inst-1',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          createdBy: 'system',
          userId: 'u-legacy-head',
          role: 'INNOVATION_HEAD' as const,
          scopeType: 'DEPARTMENT' as const,
          scopeId: 'dept-mgmt',
          startsOn: '2026-09-01',
          endsOn: '2027-08-31',
          grantedBy: 'system',
        },
      ],
      projects: [
        {
          id: 'proj-legacy-1',
          instituteId: 'inst-1',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          createdBy: 'system',
          code: 'LEG-1',
          title: 'Campus Policy Survey Study',
          abstract: 'Empirical survey',
          domain: 'Economics',
          themeId: 'theme-public',
          sdgTags: [],
          techTags: ['survey'],
          departmentId: 'dept-mgmt',
          academicYear: '2026-27',
          status: 'BUILDING' as const,
          visibility: 'PRIVATE' as const,
          ipHold: false,
          ipHoldReleasedAt: null,
          ipHoldReleaseNumber: null,
          gitUrl: null,
          gitVisibility: 'UNKNOWN' as const,
          archived: false,
          archivedAt: null,
          lastActivityAt: '2026-01-01T00:00:00.000Z',
          stalled: false,
          showcaseSnapshot: null,
          deletedAt: null,
        },
      ],
      iprRequests: [],
    };

    const migrated = migrateLegacySnapshot(legacy, {
      departmentToProgramme: { 'dept-mgmt': 'prog-bba' },
      themeToVertical: { 'theme-public': 'RD' },
      defaultProgrammeId: 'prog-bba',
    });

    expect(migrated.roleAssignments[0].scopeType).toBe('PROGRAMME');
    expect(migrated.roleAssignments[0].programmeId).toBe('prog-bba');
    expect(migrated.projects[0].programmeId).toBe('prog-bba');
    expect(migrated.projects[0].category).toBe('THESIS_WHITE_PAPER');

    const actor = {
      user: migrated.users[0],
      roleAssignments: migrated.roleAssignments,
      projectRoles: {},
      grants: [],
      mfaClaim: true,
      sessionId: 'sess-mig',
      ip: '127.0.0.1',
    };

    // Allowed inside migrated programme
    expect(
      allow(actor, 'project.dashboard.view', {
        instituteId: 'inst-1',
        programmeId: migrated.projects[0].programmeId,
        verticals: [migrated.projects[0].primaryVertical],
        category: migrated.projects[0].category,
        projectId: migrated.projects[0].id,
        resourceType: 'PROJECT',
      }).allowed
    ).toBe(true);

    // Denied outside migrated programme
    expect(
      allow(actor, 'project.dashboard.view', {
        instituteId: 'inst-1',
        programmeId: 'prog-mca',
        verticals: ['INNOVATION'],
        category: 'SOFTWARE',
        projectId: 'proj-other',
        resourceType: 'PROJECT',
      }).allowed
    ).toBe(false);
  });
});
