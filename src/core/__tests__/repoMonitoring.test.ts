import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createCoreContainer } from '../container';
import { sanitiseCommitBatchEvent } from '../git/gitSanitiser';
import { SEED_INSTITUTE_ID } from '../seed/seedData';

function signWebhook(secret: string, rawBody: string): string {
  const mac = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return `sha256=${mac}`;
}

describe('Repo Monitoring (§16)', () => {
  it('1. Webhook HMAC rejects invalid signatures, dedupes deliveryId, and strips disallowed fields', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const cfg = await core.gitMonitoring.getOrDefaultConfig(SEED_INSTITUTE_ID);
    await core.secretStore.setSecret(cfg.webhookSecretRef, 'test-webhook-secret');

    const payload = JSON.stringify({
      repository: { owner: { login: 'dsmce-iic' }, name: 'vyaparpulse-app', private: false },
      sender: { login: 'aarav-mehta' },
      commits: [
        {
          id: 'abc123',
          message: 'SECRET COMMIT MESSAGE MUST BE DROPPED',
          added: ['secret.env'],
          modified: ['src/keys.ts'],
          patch: '+API_KEY=xyz',
        },
      ],
      ref: 'refs/heads/feature-secret-branch',
    });

    await expect(
      core.gitMonitoring.handleWebhook({
        rawBody: payload,
        signatureHeader: 'sha256=deadbeef',
        eventHeader: 'push',
        deliveryId: 'deliv-bad-1',
        instituteId: SEED_INSTITUTE_ID,
      })
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    const sig = signWebhook('test-webhook-secret', payload);
    const ok = await core.gitMonitoring.handleWebhook({
      rawBody: payload,
      signatureHeader: sig,
      eventHeader: 'push',
      deliveryId: 'deliv-ok-1',
      instituteId: SEED_INSTITUTE_ID,
    });
    expect(ok.accepted).toBe(true);
    expect(ok.duplicate).toBe(false);
    expect(ok.ingestedCount).toBeGreaterThanOrEqual(1);

    const dup = await core.gitMonitoring.handleWebhook({
      rawBody: payload,
      signatureHeader: sig,
      eventHeader: 'push',
      deliveryId: 'deliv-ok-1',
      instituteId: SEED_INSTITUTE_ID,
    });
    expect(dup.accepted).toBe(true);
    expect(dup.duplicate).toBe(true);
    expect(dup.ingestedCount).toBe(0);

    const events = await core.repos.activityEvents.listByProject('proj-vyaparpulse');
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('SECRET COMMIT MESSAGE');
    expect(serialized).not.toContain('secret.env');
    expect(serialized).not.toContain('feature-secret-branch');
    expect(serialized).not.toContain('API_KEY=xyz');
  });

  it('2. Allow-list sanitiser drops commit messages, diffs, filenames, contents, and branch names', () => {
    const clean = sanitiseCommitBatchEvent({
      id: 'ev-1',
      authorLogin: 'aarav-mehta',
      occurredAt: '2026-12-01T10:00:00.000Z',
      commitCount: 3,
      message: 'fix auth',
      diff: '--- a/x\n+++ b/x',
      fileNames: ['password.txt'],
      files: ['secret.env'],
      branch: 'secret-feature',
      patch: '+token=abc',
    });
    expect(clean.meta.commitCount).toBe(3);
    const serialized = JSON.stringify(clean);
    expect(serialized).not.toContain('fix auth');
    expect(serialized).not.toContain('password.txt');
    expect(serialized).not.toContain('secret.env');
    expect(serialized).not.toContain('secret-feature');
    expect(serialized).not.toContain('+token=abc');
    expect('message' in clean).toBe(false);
    expect('diff' in clean).toBe(false);
    expect('branch' in clean).toBe(false);
    expect('patch' in clean).toBe(false);
  });

  it('3. ActivityEvent stream is strictly insert-only (update/delete throw IMMUTABLE_RECORD)', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const events = await core.repos.activityEvents.listByProject('proj-vyaparpulse');
    expect(events.length).toBeGreaterThan(0);
    await expect(core.repos.activityEvents.update(events[0])).rejects.toMatchObject({
      code: 'IMMUTABLE_RECORD',
    });
    await expect(core.repos.activityEvents.delete(events[0].id)).rejects.toMatchObject({
      code: 'IMMUTABLE_RECORD',
    });
  });

  it('4. Backfill & sync use idempotency keys (no duplicate ActivityEvents)', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const link = (await core.repos.gitLinks.list()).find((l) => l.projectId === 'proj-vyaparpulse')!;
    const first = await core.gitMonitoring.syncLink(link.id, { bypassRateLimit: true });
    const countAfterFirst = (await core.repos.activityEvents.listByProject('proj-vyaparpulse')).length;
    const second = await core.gitMonitoring.syncLink(link.id, { bypassRateLimit: true });
    const countAfterSecond = (await core.repos.activityEvents.listByProject('proj-vyaparpulse')).length;
    expect(countAfterSecond).toBe(countAfterFirst);
    expect(first.syncStatus).toBe('OK');
    expect(second.syncStatus).toBe('OK');
  });

  it('5. IP Hold + PUBLIC Git repository triggers alert and AT_RISK health snapshot', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const snap = await core.health.computeProjectHealth('proj-sw-kirana', { persist: false, skipNotifications: true });
    expect(snap?.status).toBe('AT_RISK');
    expect(snap?.inputs.ipHoldPublicRepoAlert).toBe(true);
    expect(snap?.reasons.some((r) => r.code === 'IP_HOLD_PUBLIC_REPO')).toBe(true);
  });

  it('6. ContributionSummary & fairness flags include mandatory advisory disclaimer', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const aarav = await core.auth.buildActor('u-aarav', true);
    const out = await core.contributions.getProjectContributions(aarav, 'proj-vyaparpulse', 'quarter');
    expect(Array.isArray(out.members)).toBe(true);
    expect(out.disclaimer.toLowerCase()).toContain('not evidence of wrongdoing');
    const allFlags = await core.repos.fairnessFlags.list();
    expect(allFlags.length).toBeGreaterThan(0);
    for (const f of allFlags) {
      expect(f.severity).toBe('ADVISORY');
      expect(f.disclaimer.toLowerCase()).toContain('not evidence of wrongdoing');
    }
  });

  it('7. Consent withdrawal stops identity attribution and anonymises future summaries', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const aarav = await core.auth.buildActor('u-aarav', true);
    await core.gitMonitoring.withdrawGitConsent(aarav, 'u-aarav');
    const summaries = await core.contributions.computeForProject('proj-vyaparpulse', 'all');
    const hasAaravAttributed = summaries.some((s) => s.memberUserId === 'u-aarav' && !s.anonymised);
    expect(hasAaravAttributed).toBe(false);
  });

  it('8. CheckIn mentorPrivateNote is stripped for student/team/head viewers and visible to mentor', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const mentor = await core.auth.buildActor('u-meera', true);
    const student = await core.auth.buildActor('u-aarav', true);
    const mentorList = await core.checkIns.listProjectCheckIns(mentor, 'proj-vyaparpulse');
    const studentList = await core.checkIns.listProjectCheckIns(student, 'proj-vyaparpulse');
    expect(mentorList.find((c) => c.id === 'ci-vp-1')?.mentorPrivateNote).toContain('Aarav');
    expect(studentList.find((c) => c.id === 'ci-vp-1')?.mentorPrivateNote).toBeUndefined();
  });

  it('9. CheckIn completion locks record; student can acknowledge only once; edits require audited amendment', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const mentor = await core.auth.buildActor('u-meera', true);
    const owner = await core.auth.buildActor('u-ananya', true);
    const created = await core.checkIns.createCheckIn(mentor, { projectId: 'proj-vyaparpulse' });
    const completed = await core.checkIns.completeCheckIn(mentor, {
      checkInId: created.id,
      status: 'ON_TRACK',
      summary: 'Sprint completed cleanly.',
      nextSteps: ['Prepare demo'],
      mentorPrivateNote: 'Private follow-up',
    });
    expect(completed.locked).toBe(true);

    const acked = await core.checkIns.acknowledgeCheckIn(owner, { checkInId: created.id, reply: 'Thanks!' });
    expect(acked.studentReply).toBe('Thanks!');
    await expect(
      core.checkIns.acknowledgeCheckIn(owner, { checkInId: created.id, reply: 'Second reply' })
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const amended = await core.checkIns.amendCheckIn(mentor, {
      checkInId: created.id,
      field: 'summary',
      newValue: 'Sprint completed with test coverage update.',
      reason: 'Clarified QA status',
    });
    expect(amended.previousValue).toBe('Sprint completed cleanly.');
  });

  it('10. Category ActivityProfiles treat thesis portal updates as meaningful without GitHub', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    // Completed projects are skipped by health engine (returns null)
    const completedSnap = await core.health.computeProjectHealth('proj-upi-study', { persist: false, skipNotifications: true });
    expect(completedSnap).toBeNull();

    // Active thesis project with a recent portal DRAFT_SAVED event is HEALTHY with no GitHub link
    await core.activity.record({
      instituteId: SEED_INSTITUTE_ID,
      projectId: 'proj-inflation-rd',
      source: 'PORTAL',
      type: 'DRAFT_SAVED',
      actorUserId: 'u-priya',
      meta: { section: 2 },
    });
    const snap = await core.health.computeProjectHealth('proj-inflation-rd', { persist: false, skipNotifications: true });
    expect(snap?.category).toBe('THESIS_WHITE_PAPER');
    expect(snap?.score).toBeNull();
    expect(snap?.status).toBe('HEALTHY');
  });

  it('11. HealthSnapshot emits signals only (score === null) with explainable reasons[]', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const snap = await core.health.computeProjectHealth('proj-sw-bba-pos', { persist: false, skipNotifications: true });
    expect(snap?.score).toBeNull();
    expect((snap?.reasons ?? []).length).toBeGreaterThan(0);
    expect(['STALLED', 'AT_RISK']).toContain(snap?.status);
  });

  it('12. Scoped NeedsAttention returns in-scope rows (primary or co-programme) and hiddenOutOfScopeCount', async () => {
    const core = createCoreContainer({ adapterMode: 'IN_MEMORY' });
    await core.ready;
    const bbaHead = await core.auth.buildActor('u-head-bba', true);
    const res = await core.health.getNeedsAttention(bbaHead);
    const projects = new Map((await core.repos.projects.list()).map((p) => [p.id, p]));
    expect(
      res.items.every((item) => {
        const p = projects.get(item.projectId);
        return item.programmeId === 'prog-bba' || (p?.coProgrammeIds ?? []).includes('prog-bba');
      })
    ).toBe(true);
    expect(typeof res.hiddenOutOfScopeCount).toBe('number');
    expect(res.hiddenOutOfScopeCount).toBeGreaterThan(0);
  });
});
