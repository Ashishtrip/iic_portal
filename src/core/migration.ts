// Pure migration function converting legacy department/theme-scoped records
// to the new Programme / Vertical / ProjectCategory model without changing
// equivalent authorization permissions.

import {
  IprRequest,
  IprWorkKind,
  Project,
  ProjectCategory,
  RoleAssignment,
  ScopeType,
  User,
  VerticalCode,
} from './types';

export type LegacyScopeType = 'INSTITUTE' | 'DEPARTMENT' | 'THEME' | 'PROJECT';

export interface LegacyRoleAssignment {
  id: string;
  instituteId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  userId: string;
  role: RoleAssignment['role'];
  scopeType: LegacyScopeType;
  scopeId: string;
  startsOn: string;
  endsOn: string | null;
  grantedBy: string;
  reason?: string;
}

export interface LegacyProject {
  id: string;
  instituteId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  code: string;
  title: string;
  abstract: string;
  domain: string;
  themeId: string;
  sdgTags: string[];
  techTags: string[];
  departmentId: string;
  academicYear: string;
  status: Project['status'];
  visibility: Project['visibility'];
  ipHold: boolean;
  ipHoldReleasedAt: string | null;
  ipHoldReleaseNumber: string | null;
  gitUrl: string | null;
  gitVisibility: Project['gitVisibility'];
  archived: boolean;
  archivedAt: string | null;
  lastActivityAt: string;
  stalled: boolean;
  showcaseSnapshot: Project['showcaseSnapshot'];
  deletedAt: string | null;
}

export interface LegacyUser {
  id: string;
  instituteId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  email: string;
  name: string;
  initials: string;
  departmentId: string;
  status: User['status'];
  dobBand: User['dobBand'];
  isExternal: boolean;
  mfaVerified: boolean;
  deletedAt: string | null;
  authSubject: string;
}

export interface LegacyIprRequest {
  id: string;
  instituteId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  code: string;
  projectId: string;
  departmentId: string;
  themeId: string;
  type: IprRequest['type'];
  triageOutcome: IprRequest['triageOutcome'];
  stage: IprRequest['stage'];
  status: IprRequest['status'];
  applicantType: IprRequest['applicantType'];
  templateVersionId: string;
  expertId: string | null;
  officialNumber: string | null;
  filedOn: string | null;
  postFilingStatus: IprRequest['postFilingStatus'];
  holdReason: string | null;
  ideaForm: IprRequest['ideaForm'];
  disclosureFlagged: boolean;
  priorArt: IprRequest['priorArt'];
  draft2ExpertApproved: boolean;
  draft2CoordinatorApproved: boolean;
  dossierHash: string | null;
  dossierGeneratedAt: string | null;
  dossierHtml: string | null;
}

export interface MigrationMappingConfig {
  /** Explicit map from legacy departmentId -> new programmeId. */
  departmentToProgramme: Record<string, string>;
  /** Explicit map from legacy themeId -> new verticalId / code. */
  themeToVertical?: Record<string, VerticalCode>;
  /** Default programmeId when a legacy departmentId is not in the map. */
  defaultProgrammeId: string;
  /** Default project category for migrated projects. */
  defaultCategory?: ProjectCategory;
  /** Default primary vertical for migrated projects. */
  defaultVertical?: VerticalCode;
}

export interface LegacySnapshot {
  users: LegacyUser[];
  roleAssignments: LegacyRoleAssignment[];
  projects: LegacyProject[];
  iprRequests: LegacyIprRequest[];
}

export interface MigratedSnapshot {
  users: User[];
  roleAssignments: RoleAssignment[];
  projects: Project[];
  iprRequests: IprRequest[];
}

export function migrateDepartmentIdToProgrammeId(
  departmentId: string,
  config: MigrationMappingConfig
): string {
  return config.departmentToProgramme[departmentId] ?? config.defaultProgrammeId;
}

export function migrateLegacyUser(legacy: LegacyUser, config: MigrationMappingConfig): User {
  const programmeId = migrateDepartmentIdToProgrammeId(legacy.departmentId, config);
  return {
    ...legacy,
    programmeId,
    departmentId: legacy.departmentId,
  };
}

export function migrateLegacyRoleAssignment(
  legacy: LegacyRoleAssignment,
  config: MigrationMappingConfig
): RoleAssignment {
  let scopeType: ScopeType;
  let scopeId = legacy.scopeId;
  let programmeId: string | null = null;
  let verticalId: string | null = null;

  if (legacy.scopeType === 'DEPARTMENT') {
    scopeType = 'PROGRAMME';
    scopeId = migrateDepartmentIdToProgrammeId(legacy.scopeId, config);
    programmeId = scopeId;
  } else if (legacy.scopeType === 'THEME') {
    scopeType = 'VERTICAL';
    scopeId = config.themeToVertical?.[legacy.scopeId] ?? config.defaultVertical ?? 'INNOVATION';
    verticalId = scopeId;
  } else if (legacy.scopeType === 'INSTITUTE') {
    scopeType = 'INSTITUTE';
  } else {
    scopeType = 'PROJECT';
  }

  return {
    ...legacy,
    scopeType,
    scopeId,
    programmeId,
    verticalId,
  };
}

export function migrateLegacyProject(
  legacy: LegacyProject,
  config: MigrationMappingConfig
): Project {
  const programmeId = migrateDepartmentIdToProgrammeId(legacy.departmentId, config);
  const category = config.defaultCategory ?? inferCategoryFromLegacyProject(legacy);
  const primaryVertical: VerticalCode =
    config.themeToVertical?.[legacy.themeId] ?? config.defaultVertical ?? 'INNOVATION';

  return {
    ...legacy,
    programmeId,
    coProgrammeIds: [],
    departmentId: legacy.departmentId,
    category,
    categoryMetadata: buildStarterCategoryMetadata(category, legacy),
    primaryVertical,
    secondaryVerticals: legacy.ipHold ? ['IPR'] : [],
    verticalMetadata: {
      problemStatement: legacy.abstract,
      sdgTags: legacy.sdgTags,
    },
    term: 1,
  };
}

export function migrateLegacyIprRequest(
  legacy: LegacyIprRequest,
  projectCategoryById: Record<string, ProjectCategory>,
  config: MigrationMappingConfig
): IprRequest {
  const category = projectCategoryById[legacy.projectId] ?? config.defaultCategory ?? 'SOFTWARE';
  const workKind: IprWorkKind =
    category === 'HARDWARE'
      ? 'HARDWARE_DEVICE'
      : category === 'THESIS_WHITE_PAPER'
      ? 'LITERARY_WORK'
      : 'SOFTWARE_CODE';
  const programmeId = migrateDepartmentIdToProgrammeId(legacy.departmentId, config);

  return {
    ...legacy,
    programmeId,
    departmentId: legacy.departmentId,
    route: legacy.type,
    workKind,
    category,
    routingRecommendation: legacy.type,
    routingScreeningFlags: [],
    routingOverrideReason: null,
    publicationDisclosureOverrideReason: null,
    ipHoldReleasedIndividually: false,
    ipHoldReleaseNumber: legacy.officialNumber,
  };
}

export function migrateLegacySnapshot(
  snapshot: LegacySnapshot,
  config: MigrationMappingConfig
): MigratedSnapshot {
  const users = snapshot.users.map((u) => migrateLegacyUser(u, config));
  const roleAssignments = snapshot.roleAssignments.map((r) => migrateLegacyRoleAssignment(r, config));
  const projects = snapshot.projects.map((p) => migrateLegacyProject(p, config));
  const projectCategoryById: Record<string, ProjectCategory> = {};
  for (const p of projects) {
    projectCategoryById[p.id] = p.category;
  }
  const iprRequests = snapshot.iprRequests.map((r) =>
    migrateLegacyIprRequest(r, projectCategoryById, config)
  );
  return { users, roleAssignments, projects, iprRequests };
}

function inferCategoryFromLegacyProject(p: LegacyProject): ProjectCategory {
  const text = `${p.title} ${p.domain} ${p.techTags.join(' ')}`.toLowerCase();
  if (/(sensor|iot|pcb|hardware|drone|robot|esp32|arduino|battery|solar|helmet)/.test(text)) {
    return 'HARDWARE';
  }
  if (/(thesis|paper|policy|econom|study|survey|dissertation|case study)/.test(text)) {
    return 'THESIS_WHITE_PAPER';
  }
  return 'SOFTWARE';
}

function buildStarterCategoryMetadata(
  category: ProjectCategory,
  legacy: LegacyProject
): Record<string, unknown> {
  if (category === 'HARDWARE') {
    return {
      problem: legacy.abstract,
      bom: [{ item: 'Migrated prototype component', quantity: 1, source: 'College Lab', approxCost: 0 }],
      prototypeStage: 'working prototype',
    };
  }
  if (category === 'THESIS_WHITE_PAPER') {
    return {
      title: legacy.title,
      researchQuestion: legacy.abstract,
      workType: 'case study',
      methodology: 'Legacy migrated methodology pending review.',
      abstract: legacy.abstract,
      keywords: legacy.techTags,
      supervisor: 'TBD',
      publicationStatus: 'none',
    };
  }
  return {
    problem: legacy.abstract,
    targetUsers: 'Students and faculty',
    techStackTags: legacy.techTags,
    platform: 'web',
    deploymentStatus: 'demo',
    usesAiMl: false,
    personalDataHandled: false,
  };
}
