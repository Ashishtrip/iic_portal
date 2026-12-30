import { describe, expect, it } from 'vitest';
import { createCoreContainer } from '../container';

describe('Scope isolation & NOT_FOUND masking', () => {
  it('BBA Innovation Head sees primary + co-programme metadata only, never MCA-only rows, and dashboard returns hidden totals only', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const headBba = await core.auth.buildActor('u-head-bba', true);
    const list = await core.projects.listProjects(headBba);

    expect(list.items.length).toBeGreaterThan(0);
    expect(
      list.items.every(
        (p) => p.programmeId === 'prog-bba' || (p.coProgrammeIds ?? []).includes('prog-bba')
      )
    ).toBe(true);

    // Out-of-scope MCA-only project must return NOT_FOUND (never leaking existence via 403)
    await expect(core.projects.getProjectById(headBba, 'proj-sw-kirana')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // Innovation Head cannot read IPR draft content even inside own programme
    const bbaVisibleIpr = await core.ipr.getRequestById(headBba, 'ipr-th-dpdp-d2');
    expect(bbaVisibleIpr.ideaForm.problem).toContain('[Protected');

    // Dashboard reports hidden counts as totals only
    const dash = await core.admin.getScopedDashboard(headBba);
    expect(dash.visibleProjectsCount).toBe(list.items.length);
    expect(dash.hiddenProjectsTotalOnly).toBe(22 - list.items.length);
  });

  it('Students cannot see other students IPR requests even within the same programme', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const aarav = await core.auth.buildActor('u-aarav', false);
    const pipeline = await core.ipr.listRequestsPipeline(aarav);
    expect(pipeline.every((r) => Boolean(aarav.projectRoles[r.projectId]))).toBe(true);

    // proj-hw-queue belongs to Rohan (BCA), invisible to Aarav
    await expect(core.ipr.getRequestById(aarav, 'ipr-hw-queue-d2')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('IP Expert only sees assigned IPR requests', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;

    const expertHw = await core.auth.buildActor('u-expert-hw', true);
    // ipr-sw-vyapar-idea has expertId: null
    await expect(core.ipr.getRequestById(expertHw, 'ipr-sw-vyapar-idea')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    // ipr-hw-coldchain-pat is assigned to u-expert-hw
    const assigned = await core.ipr.getRequestById(expertHw, 'ipr-hw-coldchain-pat');
    expect(assigned.id).toBe('ipr-hw-coldchain-pat');
  });
});
