// Single versioned permission table generated directly from the PRD Section 3 matrix.
// Every policy check and automated permission-matrix test reads from this single source of truth.

import { Role } from '../types';

export const PERMISSION_MATRIX_VERSION = '2026-12-21.v4';

export type Capability =
  | 'project.record.write'
  | 'project.file.upload'
  | 'project.visibility.change'
  | 'project.dashboard.view'
  | 'ipr.request.start'
  | 'ipr.draft.read'
  | 'ipr.draft.write'
  | 'ipr.stage.review_approve'
  | 'report.export'
  | 'admin.manage_users_scopes'
  | 'audit.view'
  // Repo Monitoring (§11)
  | 'activity.view'
  | 'git.link.manage'
  | 'git.activity.view'
  | 'contribution.view'
  | 'checkin.complete'
  | 'checkin.status.view'
  | 'checkin.summary.view'
  | 'needs_attention.view'
  // Project Understanding (§9)
  | 'understanding.run.manage'
  | 'understanding.overview.view'
  | 'understanding.detail.view'
  | 'understanding.export'
  | 'understanding.policy.override'
  | 'understanding.config.manage';

export type AccessLevel =
  | 'NONE'
  | 'OWN'
  | 'OWN_EDIT'
  | 'OWN_COMMENT'
  | 'OWN_UP_TO_INSTITUTE'
  | 'OWN_CO_INVENTOR'
  | 'OWN_ACTIONS'
  | 'OWN_LINK_ONLY'
  | 'APPROVE'
  | 'APPROVE_SHOWCASE'
  | 'RECOMMEND'
  | 'ASSIGNED'
  | 'SCOPED'
  | 'SCOPED_METADATA'
  | 'SCOPED_AGGREGATES'
  | 'IPR_LINKED'
  | 'IPR_LINKED_AGGREGATES'
  | 'IF_OWNER_SHARED'
  | 'ALL'
  | 'ALL_METADATA'
  | 'ALL_AGGREGATES'
  | 'ALL_IPR'
  | 'REQUEST';

export const ALL_ROLES: readonly Role[] = [
  'STUDENT_OWNER',
  'TEAM_MEMBER',
  'FACULTY_MENTOR',
  'INNOVATION_HEAD',
  'VERTICAL_LEAD',
  'IPR_COORDINATOR',
  'IP_EXPERT',
  'CONVENER',
  'VICE_PRESIDENT',
  'PRESIDENT',
  'SUPER_ADMIN',
] as const;

export const MFA_REQUIRED_ROLES: ReadonlySet<Role> = new Set<Role>([
  'SUPER_ADMIN',
  'IPR_COORDINATOR',
  'IP_EXPERT',
]);

// Matches the PRD Section 3 matrix cell-for-cell, extended with VERTICAL_LEAD,
// Repo Monitoring §11, and Project Understanding §9.
export const PERMISSION_MATRIX: Record<Capability, Record<Role, AccessLevel>> = {
  'project.record.write': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN_EDIT',
    FACULTY_MENTOR: 'OWN_COMMENT',
    INNOVATION_HEAD: 'SCOPED_METADATA',
    VERTICAL_LEAD: 'SCOPED_METADATA',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'ALL',
  },
  'project.file.upload': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'project.visibility.change': {
    STUDENT_OWNER: 'OWN_UP_TO_INSTITUTE',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'APPROVE',
    INNOVATION_HEAD: 'APPROVE_SHOWCASE',
    VERTICAL_LEAD: 'APPROVE_SHOWCASE',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'APPROVE_SHOWCASE',
    VICE_PRESIDENT: 'APPROVE_SHOWCASE',
    PRESIDENT: 'APPROVE_SHOWCASE',
    SUPER_ADMIN: 'NONE',
  },
  'project.dashboard.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'SCOPED',
    VERTICAL_LEAD: 'SCOPED',
    IPR_COORDINATOR: 'ALL',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL',
    VICE_PRESIDENT: 'ALL',
    PRESIDENT: 'ALL',
    SUPER_ADMIN: 'ALL_METADATA',
  },
  'ipr.request.start': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN_CO_INVENTOR',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'ALL',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'ipr.draft.read': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'ALL',
    IP_EXPERT: 'ASSIGNED',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'ipr.draft.write': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'NONE',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'ALL',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'ipr.stage.review_approve': {
    STUDENT_OWNER: 'NONE',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'RECOMMEND',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'ALL',
    IP_EXPERT: 'ASSIGNED',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'report.export': {
    STUDENT_OWNER: 'NONE',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'NONE',
    INNOVATION_HEAD: 'SCOPED',
    VERTICAL_LEAD: 'SCOPED',
    IPR_COORDINATOR: 'ALL',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL',
    VICE_PRESIDENT: 'ALL',
    PRESIDENT: 'ALL',
    SUPER_ADMIN: 'ALL',
  },
  'admin.manage_users_scopes': {
    STUDENT_OWNER: 'NONE',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'NONE',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'REQUEST',
    VICE_PRESIDENT: 'REQUEST',
    PRESIDENT: 'REQUEST',
    SUPER_ADMIN: 'ALL',
  },
  'audit.view': {
    STUDENT_OWNER: 'OWN_ACTIONS',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'NONE',
    INNOVATION_HEAD: 'SCOPED',
    VERTICAL_LEAD: 'SCOPED',
    IPR_COORDINATOR: 'ALL_IPR',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL',
    VICE_PRESIDENT: 'ALL',
    PRESIDENT: 'ALL',
    SUPER_ADMIN: 'ALL',
  },
  // Repo Monitoring §11
  'activity.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'SCOPED_AGGREGATES',
    VERTICAL_LEAD: 'SCOPED_AGGREGATES',
    IPR_COORDINATOR: 'IPR_LINKED_AGGREGATES',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL_AGGREGATES',
    VICE_PRESIDENT: 'ALL_AGGREGATES',
    PRESIDENT: 'ALL_AGGREGATES',
    SUPER_ADMIN: 'ALL_AGGREGATES',
  },
  'git.link.manage': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN_LINK_ONLY',
    FACULTY_MENTOR: 'NONE',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'ALL',
  },
  'git.activity.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'SCOPED_AGGREGATES',
    VERTICAL_LEAD: 'SCOPED_AGGREGATES',
    IPR_COORDINATOR: 'IPR_LINKED_AGGREGATES',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL_AGGREGATES',
    VICE_PRESIDENT: 'ALL_AGGREGATES',
    PRESIDENT: 'ALL_AGGREGATES',
    SUPER_ADMIN: 'ALL_AGGREGATES',
  },
  'contribution.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'SCOPED_AGGREGATES',
    VERTICAL_LEAD: 'SCOPED_AGGREGATES',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL_AGGREGATES',
    VICE_PRESIDENT: 'ALL_AGGREGATES',
    PRESIDENT: 'ALL_AGGREGATES',
    SUPER_ADMIN: 'NONE',
  },
  'checkin.complete': {
    STUDENT_OWNER: 'NONE',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'checkin.status.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'SCOPED',
    VERTICAL_LEAD: 'SCOPED',
    IPR_COORDINATOR: 'IPR_LINKED',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL',
    VICE_PRESIDENT: 'ALL',
    PRESIDENT: 'ALL',
    SUPER_ADMIN: 'ALL',
  },
  'checkin.summary.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'IF_OWNER_SHARED',
    VERTICAL_LEAD: 'IF_OWNER_SHARED',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'needs_attention.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'SCOPED',
    VERTICAL_LEAD: 'SCOPED',
    IPR_COORDINATOR: 'IPR_LINKED',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL',
    VICE_PRESIDENT: 'ALL',
    PRESIDENT: 'ALL',
    SUPER_ADMIN: 'ALL',
  },
  // Project Understanding §9 (SOFTWARE projects only; detail graph treated like IPR draft)
  'understanding.run.manage': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'ALL',
  },
  'understanding.overview.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'SCOPED_AGGREGATES',
    VERTICAL_LEAD: 'SCOPED_AGGREGATES',
    IPR_COORDINATOR: 'IPR_LINKED_AGGREGATES',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL_AGGREGATES',
    VICE_PRESIDENT: 'ALL_AGGREGATES',
    PRESIDENT: 'ALL_AGGREGATES',
    SUPER_ADMIN: 'ALL_AGGREGATES',
  },
  'understanding.detail.view': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'IPR_LINKED',
    IP_EXPERT: 'ASSIGNED',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'understanding.export': {
    STUDENT_OWNER: 'OWN',
    TEAM_MEMBER: 'OWN',
    FACULTY_MENTOR: 'OWN',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'IPR_LINKED',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'understanding.policy.override': {
    STUDENT_OWNER: 'NONE',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'NONE',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'ALL',
    IP_EXPERT: 'NONE',
    CONVENER: 'NONE',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'NONE',
  },
  'understanding.config.manage': {
    STUDENT_OWNER: 'NONE',
    TEAM_MEMBER: 'NONE',
    FACULTY_MENTOR: 'NONE',
    INNOVATION_HEAD: 'NONE',
    VERTICAL_LEAD: 'NONE',
    IPR_COORDINATOR: 'NONE',
    IP_EXPERT: 'NONE',
    CONVENER: 'ALL',
    VICE_PRESIDENT: 'NONE',
    PRESIDENT: 'NONE',
    SUPER_ADMIN: 'ALL',
  },
};

export const IPR_CONTENT_ACTIONS: ReadonlySet<Capability> = new Set<Capability>([
  'ipr.draft.read',
  'ipr.draft.write',
]);

export const UNDERSTANDING_DETAIL_ACTIONS: ReadonlySet<Capability> = new Set<Capability>([
  'understanding.detail.view',
  'understanding.export',
]);
