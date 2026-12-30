// Single DI container wiring all repositories, adapters, engines, and services.
// Selects IN_MEMORY (default) or FIREBASE via one config flag (`adapterMode`).

import { ActivityService } from './activity/activityService';
import { AuditService } from './audit/auditService';
import { CheckInService } from './checkins/checkInService';
import { ContributionService } from './contributions/contributionService';
import { DomainEventBus } from './events';
import { AuthService } from './foundation/authService';
import { JobScheduler } from './foundation/jobs';
import { NotificationService } from './foundation/notificationService';
import { GitMonitoringService } from './git/gitMonitoringService';
import { GitHubProvider, GitProvider, MockGitProvider } from './git/gitProviders';
import { InMemorySecretStore, SecretStore } from './git/secretStore';
import { HealthService } from './health/healthService';
import { FilePipelineService } from './modules/moduleA/filePipeline';
import { ProjectService } from './modules/moduleA/projectService';
import { IprService } from './modules/moduleB/iprService';
import { RoutingEngine } from './modules/moduleB/routingEngine';
import { TemplateEngine } from './modules/moduleB/templateEngine';
import { AdminService } from './modules/moduleC/adminService';
import { createFirebaseAdminAdapter } from './repositories/firebaseAdminAdapter';
import { FirebaseAdapterConfig } from './repositories/firebaseAdapter';
import {
  ConsoleEmailProvider,
  createInMemoryRepositories,
  InMemoryStorageAdapter,
  MockGitVisibilityChecker,
  MockVirusScanner,
} from './repositories/inMemoryAdapter';
import { loadSmtpConfigFromEnv, SmtpEmailProvider } from './foundation/smtpEmailProvider';
import {
  EmailProvider,
  GitVisibilityChecker,
  RepositoryBundle,
  ScannerAdapter,
  StorageAdapter,
} from './repositories/interfaces';
import { seedDatabase } from './seed/seedData';
import { UnitOfWork } from './tx/unitOfWork';
import {
  ImportUnderstandingProvider,
  MockUnderstandingProvider,
  NativeUnderstandingProvider,
  ToolRunnerStubProvider,
} from './understanding/providers';
import {
  GeminiSummaryProvider,
  LocalSummaryProvider,
  MockSummaryProvider,
  SummaryProvider,
} from './understanding/summaryProviders';
import { UnderstandingService } from './understanding/understandingService';
import { SummaryProviderMode } from './types';

export type AdapterMode = 'IN_MEMORY' | 'FIREBASE';

export interface CoreConfig {
  adapterMode: AdapterMode;
  firebase?: FirebaseAdapterConfig;
  clock?: () => Date;
  skipSeed?: boolean;
  gitMode?: 'MOCK' | 'GITHUB';
  enableGeminiCloudSummaries?: boolean;
  mockCloudSummariesForTest?: boolean;
}

export interface CoreContainer {
  adapterMode: AdapterMode;
  repos: RepositoryBundle;
  storage: StorageAdapter;
  scanner: ScannerAdapter;
  email: EmailProvider;
  gitChecker: GitVisibilityChecker;
  secretStore: SecretStore;
  gitProvider: GitProvider;
  mockGitProvider?: MockGitProvider;
  events: DomainEventBus;
  audit: AuditService;
  uow: UnitOfWork;
  auth: AuthService;
  notifications: NotificationService;
  activity: ActivityService;
  gitMonitoring: GitMonitoringService;
  checkIns: CheckInService;
  contributions: ContributionService;
  health: HealthService;
  understanding: UnderstandingService;
  mockUnderstandingProvider: MockUnderstandingProvider;
  filePipeline: FilePipelineService;
  projects: ProjectService;
  templates: TemplateEngine;
  routing: RoutingEngine;
  ipr: IprService;
  admin: AdminService;
  jobs: JobScheduler;
  ready: Promise<void>;
  __inMemoryAuditTamper?: (id: string, mutate: (row: import('./types').AuditEvent) => void) => boolean;
}

export function createCoreContainer(config: CoreConfig = { adapterMode: 'IN_MEMORY' }): CoreContainer {
  const clock = config.clock ?? (() => new Date());
  let repos: RepositoryBundle;
  let storage: StorageAdapter;
  let inMemoryAuditTamper: CoreContainer['__inMemoryAuditTamper'];

  if (config.adapterMode === 'FIREBASE' && config.firebase) {
    const fb = createFirebaseAdminAdapter({
      firestoreDatabaseId: config.firebase.firestoreDatabaseId,
      storageBucket: config.firebase.storageBucket,
    });
    repos = fb.repositories;
    storage = fb.storage;
  } else {
    const mem = createInMemoryRepositories();
    repos = mem;
    storage = new InMemoryStorageAdapter();
    inMemoryAuditTamper = (id, mutate) => mem.__auditRepo.tamperRowForTest(id, mutate);
  }

  const scanner = new MockVirusScanner();
  const smtpConfig = loadSmtpConfigFromEnv();
  const email: EmailProvider = smtpConfig ? new SmtpEmailProvider(smtpConfig) : new ConsoleEmailProvider();
  const gitChecker = new MockGitVisibilityChecker();
  const secretStore = new InMemorySecretStore();
  const envWantsGitHub =
    typeof process !== 'undefined' &&
    Boolean(
      process.env?.GITHUB_MODE === 'GITHUB' ||
        process.env?.GITHUB_MODE === 'PAT' ||
        process.env?.GITHUB_MODE === 'ORG_APP' ||
        process.env?.GITHUB_PAT?.trim()
    );
  const useGitHubProvider = config.gitMode === 'GITHUB' || (!config.gitMode && envWantsGitHub);
  const mockGitProvider = useGitHubProvider ? undefined : new MockGitProvider();
  const gitProvider: GitProvider = useGitHubProvider
    ? new GitHubProvider(secretStore)
    : mockGitProvider!;
  const events = new DomainEventBus();
  const audit = new AuditService(repos.auditEvents, clock, repos.userProfiles);
  const uow = new UnitOfWork(repos, audit, clock);
  const auth = new AuthService(repos, audit, clock);
  const notifications = new NotificationService(repos, email, clock);

  // Unified activity stream & monitoring services
  const activity = new ActivityService(repos, events, clock);
  const gitMonitoring = new GitMonitoringService(
    repos,
    gitProvider,
    secretStore,
    activity,
    notifications,
    uow,
    events,
    clock
  );
  const checkIns = new CheckInService(repos, activity, notifications, uow, events, clock);
  const contributions = new ContributionService(repos, notifications, undefined, clock);
  const health = new HealthService(repos, notifications, events, clock);

  // Project Understanding providers (IMPORT default, NATIVE w/ optional summaries, TOOL_RUNNER stub OFF by default)
  const resolveSummaryProvider = (mode: SummaryProviderMode): SummaryProvider => {
    if (mode === 'LOCAL') return new LocalSummaryProvider();
    if (mode === 'COLLEGE_APPROVED_CLOUD') {
      if (config.mockCloudSummariesForTest) return new MockSummaryProvider();
      // Strictly use real GeminiSummaryProvider (throws transparently if GEMINI_API_KEY is missing).
      return new GeminiSummaryProvider();
    }
    return {
      mode: 'NONE',
      modelName: 'none',
      async summariseNodes() {
        return { summaries: {}, tokensIn: 0, tokensOut: 0, estimatedCostInr: 0, model: 'none' };
      },
    };
  };
  const importProvider = new ImportUnderstandingProvider();
  const nativeProvider = new NativeUnderstandingProvider(resolveSummaryProvider);
  const mockUnderstandingProvider = new MockUnderstandingProvider();
  const toolRunnerStub = new ToolRunnerStubProvider();

  const understanding = new UnderstandingService(
    repos,
    activity,
    notifications,
    uow,
    events,
    [importProvider, nativeProvider, toolRunnerStub],
    clock
  );

  // Connect Check-In diffs & opt-in GitHub graph file sync hooks
  checkIns.setUnderstandingProvider(understanding);
  gitMonitoring.setUnderstandingSyncHook(async (projectId, graphFile) => {
    const project = await repos.projects.getById(projectId);
    if (!project || project.category !== 'SOFTWARE') return;
    const consented = await understanding.hasOwnerConsent(projectId);
    if (!consented) return;
    const members = (await repos.projectMembers.list()).filter(
      (m) => m.projectId === projectId && m.projectRole === 'OWNER' && m.active
    );
    const owner = members[0] ? await repos.users.getById(members[0].userId) : null;
    if (!owner) return;
    const actor = {
      user: owner,
      roleAssignments: [],
      projectRoles: { [projectId]: 'OWNER' as const },
      grants: [],
      mfaClaim: false,
      sessionId: 'git-sync-hook',
      ip: '127.0.0.1',
    };
    await understanding.startRun(actor, {
      projectId,
      mode: 'IMPORT',
      summaryProvider: 'NONE',
      rawGraphJson: graphFile.content,
      sourcePath: graphFile.path,
      commitSha: graphFile.commitSha ?? null,
    });
  });

  const filePipeline = new FilePipelineService(repos, storage, scanner, notifications, uow, events, clock);
  filePipeline.setActivityService(activity);
  const projects = new ProjectService(repos, notifications, uow, events, gitChecker, clock);
  projects.setActivityService(activity);
  const templates = new TemplateEngine(repos, clock);
  const routing = new RoutingEngine(repos);
  const ipr = new IprService(repos, templates, notifications, uow, events, clock, routing);
  ipr.setActivityService(activity);
  const admin = new AdminService(repos, projects, ipr, notifications, uow, clock);
  admin.setMonitoringServices({ health, checkIns, gitMonitoring, contributions, understanding });
  const jobs = new JobScheduler(repos, audit, notifications, events, gitChecker, clock, {
    activity,
    gitMonitoring,
    checkIns,
    contributions,
    health,
    understanding,
  });

  const ready =
    config.adapterMode === 'IN_MEMORY' && !config.skipSeed
      ? seedDatabase(repos, audit, clock, mockGitProvider, understanding)
      : Promise.resolve();

  return {
    adapterMode: config.adapterMode,
    repos,
    storage,
    scanner,
    email,
    gitChecker,
    secretStore,
    gitProvider,
    mockGitProvider,
    events,
    audit,
    uow,
    auth,
    notifications,
    activity,
    gitMonitoring,
    checkIns,
    contributions,
    health,
    understanding,
    mockUnderstandingProvider,
    filePipeline,
    projects,
    templates,
    routing,
    ipr,
    admin,
    jobs,
    ready,
    __inMemoryAuditTamper: inMemoryAuditTamper,
  };
}
