// Complete demo seed data scoped to our actual college (NO B.Tech / engineering branches):
// - 1 Institute (similarityThresholdPct left null for college configuration)
// - Optional school/department groupings (Management, Computer Applications, Economics, IIC)
// - 5 Programmes: BBA, BCA, BAECO (UG, 3 yrs, SEMESTER), MCA (PG, 2 yrs, SEMESTER), PGDM (PG, 2 yrs, TRIMESTER)
// - 4 Verticals: STARTUP, INNOVATION, IPR, RD (with starter milestone templates)
// - MetadataSchema rows for all 3 categories + 4 verticals
// - IprRoutingRule rows (all marked needsLegalReview: true with lastVerifiedOn)
// - Starter TemplateVersions (generic Patent & Copyright + COPYRIGHT/SOFTWARE, COPYRIGHT/THESIS_WHITE_PAPER, PATENT/HARDWARE)
// - Users covering ALL roles incl. VERTICAL_LEAD, programme coordinators (INNOVATION_HEAD), 3 ExpertProfiles, under-18 BBA student without guardian consent
// - 22 Projects spanning all 5 programmes, 3 categories, 4 verticals, cross-programme teams, statuses, visibilities, IP Hold, and stalled states
// - Required fixtures: Hardware+BOM with dual PATENT+COPYRIGHT requests, Thesis+similarity+planned publication warning, Startup with milestones, R&D with faculty PI, IP-held, under-18 BBA student
// - IPR requests at every stage for each category
// - Starter Fee & Deadline rules (19 Nov 2026 research, flagged UNVERIFIED / CONFLICTING / LAW_FIRM_SOURCE)
// - 1 IIC Cycle Rubric Config (1 Sep 2026 – 31 Aug 2027)
// - Expiring role assignment & sample verifiable SHA-256 audit chain

import { AuditService } from '../audit/auditService';
import { sha256String } from '../crypto';
import { MockGitProvider } from '../git/gitProviders';
import { createStarterRoutingRules } from '../modules/moduleB/routingEngine';
import { RepositoryBundle } from '../repositories/interfaces';
import {
  createStarterMetadataSchemas,
  VERTICAL_MILESTONE_TEMPLATES,
} from '../schemas/metadataSchemas';
import { UnderstandingService } from '../understanding/understandingService';
import { seedMonitoringAndUnderstanding } from './monitoringAndUnderstandingSeed';
import { addCalendarOffset, toIstCalendarDate } from '../time';
import {
  Department,
  DeadlineRule,
  ExpertProfile,
  FeeRule,
  Institute,
  IprRequest,
  IprWorkKind,
  Programme,
  Project,
  ProjectCategory,
  RubricConfig,
  StudentProfile,
  TemplateVersion,
  Theme,
  User,
  Vertical,
  VerticalCode,
} from '../types';

export const SEED_INSTITUTE_ID = 'inst-iic-demo';

export async function seedDatabase(
  repos: RepositoryBundle,
  audit: AuditService,
  clock: () => Date = () => new Date(),
  gitProvider?: MockGitProvider,
  understanding?: UnderstandingService
): Promise<void> {
  const now = clock().toISOString();
  const todayIst = toIstCalendarDate(now);
  const in10Days = addCalendarOffset(todayIst, 10, 'DAYS');
  const stalePast = '2026-03-10'; // >6 months older than Nov/Dec 2026 for testing staleness warning

  // 1. Institute
  const institute: Institute = {
    id: SEED_INSTITUTE_ID,
    instituteId: SEED_INSTITUTE_ID,
    createdAt: now,
    updatedAt: now,
    createdBy: 'system',
    name: 'Deccan School of Management, Computing & Economics',
    code: 'DSMCE-IIC',
    allowedEmailDomains: ['college.ac.in'],
    currentIicCycle: '2026-27',
    stalledThresholdDays: 30,
    signatureMethod: 'IN_APP_HASH',
    similarityThresholdPct: null, // Left blank for the college to configure
    retentionConfig: {
      activeProjectsYearsAfterEnrollment: 3,
      iprRecordsYearsAfterClose: 7,
      auditLogsMinDays: 365,
      evidenceExportsDays: 30,
      dpdpRequestResponseDays: 90,
      note: 'Placeholder schedule under DPDP Rules 2025 — confirm with college legal counsel.',
    },
  };
  await repos.institutes.insert(institute);

  // 2. Optional school/department groupings above programmes (NOT engineering branches)
  const departments: Department[] = [
    { id: 'dept-mgmt', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'School of Management', code: 'MGMT' },
    { id: 'dept-ca', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'School of Computer Applications', code: 'CA' },
    { id: 'dept-econ', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'School of Economics', code: 'ECON' },
    { id: 'dept-iic', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'Institution Innovation Council Office', code: 'IIC' },
  ];
  for (const d of departments) await repos.departments.insert(d);

  // 3. Five Programmes (admin-configurable, zero B.Tech)
  const programmes: Programme[] = [
    {
      id: 'prog-bba',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'BBA',
      name: 'Bachelor of Business Administration',
      level: 'UG',
      durationYears: 3,
      termType: 'SEMESTER',
      termsPerYear: 2,
      calendarYearEndMmDd: '05-31',
      stalledThresholdDays: null,
      active: true,
      schoolOrDepartmentId: 'dept-mgmt',
    },
    {
      id: 'prog-bca',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'BCA',
      name: 'Bachelor of Computer Applications',
      level: 'UG',
      durationYears: 3,
      termType: 'SEMESTER',
      termsPerYear: 2,
      calendarYearEndMmDd: '05-31',
      stalledThresholdDays: null,
      active: true,
      schoolOrDepartmentId: 'dept-ca',
    },
    {
      id: 'prog-baeco',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'BAECO',
      name: 'BA Economics',
      level: 'UG',
      durationYears: 3,
      termType: 'SEMESTER',
      termsPerYear: 2,
      calendarYearEndMmDd: '05-31',
      stalledThresholdDays: 45,
      active: true,
      schoolOrDepartmentId: 'dept-econ',
    },
    {
      id: 'prog-mca',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'MCA',
      name: 'Master of Computer Applications',
      level: 'PG',
      durationYears: 2,
      termType: 'SEMESTER',
      termsPerYear: 2,
      calendarYearEndMmDd: '06-30',
      stalledThresholdDays: null,
      active: true,
      schoolOrDepartmentId: 'dept-ca',
    },
    {
      id: 'prog-pgdm',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'PGDM',
      name: 'Post Graduate Diploma in Management',
      level: 'PG',
      durationYears: 2,
      termType: 'TRIMESTER',
      termsPerYear: 3,
      calendarYearEndMmDd: '04-30',
      stalledThresholdDays: 21,
      active: true,
      schoolOrDepartmentId: 'dept-mgmt',
    },
  ];
  for (const p of programmes) await repos.programmes.insert(p);

  // 4. Four Verticals (workflow & reporting lens on the same project record)
  const verticals: Vertical[] = [
    {
      id: 'vert-startup',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'STARTUP',
      name: 'Startup & Entrepreneurship',
      description: 'Venture-stage tracking, customer discovery, pilots, and incubation.',
      active: true,
      milestoneTemplate: VERTICAL_MILESTONE_TEMPLATES.STARTUP,
    },
    {
      id: 'vert-innovation',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'INNOVATION',
      name: 'Innovation & Prototyping',
      description: 'Problem solving, SDG-aligned prototypes, showcases, and competitions.',
      active: true,
      milestoneTemplate: VERTICAL_MILESTONE_TEMPLATES.INNOVATION,
    },
    {
      id: 'vert-ipr',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'IPR',
      name: 'Intellectual Property Rights',
      description: 'Projects whose primary aim is filing protection; auto-added when any IPR request starts.',
      active: true,
      milestoneTemplate: VERTICAL_MILESTONE_TEMPLATES.IPR,
    },
    {
      id: 'vert-rd',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system',
      code: 'RD',
      name: 'Research & Development',
      description: 'College vertical for faculty-guided research, policy briefs, white papers, and empirical studies.',
      active: true,
      milestoneTemplate: VERTICAL_MILESTONE_TEMPLATES.RD,
    },
  ];
  for (const v of verticals) await repos.verticals.insert(v);

  // 5. Themes kept ONLY as plain project tags (NOT scopes)
  const themes: Theme[] = [
    { id: 'theme-digital', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'Digital Commerce & FinTech', code: 'FIN', description: 'Payments, MSME analytics, and credit inclusion.' },
    { id: 'theme-agri', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'Agri & Rural Value Chains', code: 'AGR', description: 'Market linkages, post-harvest logistics, and cold chain.' },
    { id: 'theme-public', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'Public Policy & Inclusion', code: 'POL', description: 'Economic policy, accessibility, and civic services.' },
    { id: 'theme-sustain', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', name: 'Sustainability & Circular Ops', code: 'SUS', description: 'Campus energy, waste auditing, and green supply chains.' },
  ];
  for (const t of themes) await repos.themes.insert(t);

  // 6. Config-driven Category & Vertical Metadata Schemas + IPR Routing Rules
  for (const schema of createStarterMetadataSchemas(SEED_INSTITUTE_ID, now, 'system')) {
    await repos.metadataSchemas.insert(schema);
  }
  for (const rule of createStarterRoutingRules(SEED_INSTITUTE_ID, now, '2026-11-19', 'system')) {
    await repos.iprRoutingRules.insert(rule);
  }

  // 7. Users covering ALL roles (students across all 5 programmes, minor BBA student without guardian consent,
  // programme heads, vertical leads, IPR coordinator, 3 domain experts, convener, VP, president, super admin)
  const users: User[] = [
    // Students
    {
      id: 'u-aarav', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'aarav.mehta@college.ac.in', name: 'Aarav Mehta', initials: 'AM',
      programmeId: 'prog-mca', departmentId: 'dept-ca',
      studentProfile: { programmeId: 'prog-mca', batchYear: 2025, currentYear: 2, currentTerm: 3, termType: 'SEMESTER', enrolmentNo: 'MCA25012' },
      status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: false, deletedAt: null, authSubject: 'sso:aarav',
    },
    {
      id: 'u-ananya', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'ananya.sharma@college.ac.in', name: 'Ananya Sharma', initials: 'AS',
      programmeId: 'prog-pgdm', departmentId: 'dept-mgmt',
      studentProfile: { programmeId: 'prog-pgdm', batchYear: 2025, currentYear: 2, currentTerm: 4, termType: 'TRIMESTER', enrolmentNo: 'PGDM25041' },
      status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: false, deletedAt: null, authSubject: 'sso:ananya',
    },
    {
      id: 'u-rohan', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'rohan.deshmukh@college.ac.in', name: 'Rohan Deshmukh', initials: 'RD',
      programmeId: 'prog-bca', departmentId: 'dept-ca',
      studentProfile: { programmeId: 'prog-bca', batchYear: 2024, currentYear: 3, currentTerm: 5, termType: 'SEMESTER', enrolmentNo: 'BCA24019' },
      status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: false, deletedAt: null, authSubject: 'sso:rohan',
    },
    {
      id: 'u-minor', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'diya.minor@college.ac.in', name: 'Diya Kulkarni', initials: 'DK',
      programmeId: 'prog-bba', departmentId: 'dept-mgmt',
      studentProfile: { programmeId: 'prog-bba', batchYear: 2026, currentYear: 1, currentTerm: 1, termType: 'SEMESTER', enrolmentNo: 'BBA26008' },
      status: 'ACTIVE', dobBand: 'UNDER_18', isExternal: false, mfaVerified: false, deletedAt: null, authSubject: 'sso:diya',
    },
    {
      id: 'u-priya', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'priya.joshi@college.ac.in', name: 'Priya Joshi', initials: 'PJ',
      programmeId: 'prog-baeco', departmentId: 'dept-econ',
      studentProfile: { programmeId: 'prog-baeco', batchYear: 2024, currentYear: 3, currentTerm: 5, termType: 'SEMESTER', enrolmentNo: 'BAE24027' },
      status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: false, deletedAt: null, authSubject: 'sso:priya',
    },
    {
      id: 'u-kabir', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'kabir.verma@college.ac.in', name: 'Kabir Verma', initials: 'KV',
      programmeId: 'prog-bba', departmentId: 'dept-mgmt',
      studentProfile: { programmeId: 'prog-bba', batchYear: 2024, currentYear: 3, currentTerm: 5, termType: 'SEMESTER', enrolmentNo: 'BBA24031' },
      status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: false, deletedAt: null, authSubject: 'sso:kabir',
    },
    // Faculty mentors
    {
      id: 'u-kavita', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'kavita.rao@college.ac.in', name: 'Dr. Kavita Rao', initials: 'KR',
      programmeId: 'prog-mca', coProgrammeIds: ['prog-bca'], linkedVerticals: ['INNOVATION', 'IPR'],
      departmentId: 'dept-ca', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:kavita',
    },
    {
      id: 'u-meera', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'meera.iyer@college.ac.in', name: 'Dr. Meera Iyer', initials: 'MI',
      programmeId: 'prog-baeco', coProgrammeIds: ['prog-pgdm', 'prog-bba'], linkedVerticals: ['RD', 'STARTUP'],
      departmentId: 'dept-econ', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:meera',
    },
    // Programme coordinators (INNOVATION_HEAD scoped to a programme)
    {
      id: 'u-head-bba', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'head.bba@college.ac.in', name: 'Prof. Arvind Menon', initials: 'AM',
      programmeId: 'prog-bba', departmentId: 'dept-mgmt', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:headbba',
    },
    {
      id: 'u-head-mca', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'head.mca@college.ac.in', name: 'Dr. Shalini Nair', initials: 'SN',
      programmeId: 'prog-mca', departmentId: 'dept-ca', status: 'ACTIVE', dobBand: '18_PLUS', mfaVerified: true, isExternal: false, deletedAt: null, authSubject: 'sso:headmca',
    },
    {
      id: 'u-head-pgdm', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'head.pgdm@college.ac.in', name: 'Dr. Rajeshwar Rao', initials: 'RR',
      programmeId: 'prog-pgdm', departmentId: 'dept-mgmt', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:headpgdm',
    },
    {
      id: 'u-head-bca', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'head.bca@college.ac.in', name: 'Prof. Sameer Kulkarni', initials: 'SK',
      programmeId: 'prog-bca', departmentId: 'dept-ca', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:headbca',
    },
    {
      id: 'u-head-baeco', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'head.baeco@college.ac.in', name: 'Dr. Aditi Bose', initials: 'AB',
      programmeId: 'prog-baeco', departmentId: 'dept-econ', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:headbaeco',
    },
    // Vertical Leads
    {
      id: 'u-lead-startup', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'startup.lead@college.ac.in', name: 'Prof. Nikhil Kapoor', initials: 'NK',
      programmeId: 'prog-pgdm', coProgrammeIds: ['prog-bba'], linkedVerticals: ['STARTUP'],
      departmentId: 'dept-mgmt', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:leadstartup',
    },
    {
      id: 'u-lead-innov', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'innovation.lead@college.ac.in', name: 'Dr. Deepa Menon', initials: 'DM',
      programmeId: 'prog-bca', linkedVerticals: ['INNOVATION'],
      departmentId: 'dept-ca', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:leadinnov',
    },
    {
      id: 'u-lead-rd', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'rd.lead@college.ac.in', name: 'Dr. Vasudha Sen', initials: 'VS',
      programmeId: 'prog-baeco', linkedVerticals: ['RD'],
      departmentId: 'dept-econ', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:leadrd',
    },
    // IPR Coordinator & 3 Domain Experts
    {
      id: 'u-ipr-coord', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'ipr.coord@college.ac.in', name: 'Dr. Neha Verma', initials: 'NV',
      programmeId: 'prog-pgdm', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:iprcoord',
    },
    {
      id: 'u-expert-hw', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'hardware.expert@college.ac.in', name: 'Adv. Rajesh Kulkarni', initials: 'RK',
      programmeId: 'prog-mca', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: true, mfaVerified: true, deletedAt: null, authSubject: 'ext:experthw',
    },
    {
      id: 'u-expert-sw', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'software.expert@college.ac.in', name: 'Ms. Tanvi Gokhale', initials: 'TG',
      programmeId: 'prog-mca', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: true, mfaVerified: true, deletedAt: null, authSubject: 'ext:expertsw',
    },
    {
      id: 'u-expert-thesis', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'research.expert@college.ac.in', name: 'Dr. Raghuram Subramanian', initials: 'RS',
      programmeId: 'prog-baeco', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: true, mfaVerified: true, deletedAt: null, authSubject: 'ext:expertthesis',
    },
    // Office bearers & Super Admin
    {
      id: 'u-convener', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'siddharth.nair@college.ac.in', name: 'Prof. Siddharth Nair', initials: 'SN',
      programmeId: 'prog-pgdm', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:convener',
    },
    {
      id: 'u-vp', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'vp.iic@college.ac.in', name: 'Dr. Sunita Patil', initials: 'SP',
      programmeId: 'prog-bba', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:vp',
    },
    {
      id: 'u-president', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'president.iic@college.ac.in', name: 'Dr. Vikram Deshpande', initials: 'VD',
      programmeId: 'prog-pgdm', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:president',
    },
    {
      id: 'u-super', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system',
      email: 'it.admin@college.ac.in', name: 'Karan Malhotra', initials: 'KM',
      programmeId: 'prog-mca', departmentId: 'dept-iic', status: 'ACTIVE', dobBand: '18_PLUS', isExternal: false, mfaVerified: true, deletedAt: null, authSubject: 'sso:super',
    },
  ];
  for (const u of users) await repos.users.insert(u);

  // StudentProfile records for student users
  for (const u of users) {
    if (u.studentProfile) {
      const sp: StudentProfile = {
        id: `sp-${u.id}`,
        instituteId: SEED_INSTITUTE_ID,
        createdAt: now,
        updatedAt: now,
        createdBy: 'system',
        userId: u.id,
        ...u.studentProfile,
      };
      await repos.studentProfiles.insert(sp);
    }
  }

  // ExpertProfile records for Software, Hardware, and Management/Research (Thesis)
  const expertProfiles: ExpertProfile[] = [
    {
      id: 'ep-hw',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-ipr-coord',
      userId: 'u-expert-hw',
      domains: ['Embedded Systems', 'IoT Devices', 'Industrial Design', 'Hardware Patents'],
      categories: ['HARDWARE'],
      maxActiveReviews: 6,
      active: true,
      bio: 'Registered Indian Patent Agent specializing in physical devices and smart sensors.',
    },
    {
      id: 'ep-sw',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-ipr-coord',
      userId: 'u-expert-sw',
      domains: ['Software Copyright', 'SaaS & APIs', 'AI/ML Compliance', 's.3(k) Screening'],
      categories: ['SOFTWARE'],
      maxActiveReviews: 8,
      active: true,
      bio: 'Technology counsel covering software copyright deposits and CRI guidelines.',
    },
    {
      id: 'ep-thesis',
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-ipr-coord',
      userId: 'u-expert-thesis',
      domains: ['Management Research', 'Economic Policy', 'Literary Copyright', 'Publishing Agreements'],
      categories: ['THESIS_WHITE_PAPER'],
      maxActiveReviews: 6,
      active: true,
      bio: 'Professor & research IP advisor for white papers, dissertations, and policy briefs.',
    },
  ];
  for (const ep of expertProfiles) await repos.expertProfiles.insert(ep);

  // Role assignments (programme-scoped heads, vertical leads including combined programme+vertical, expiring & expired)
  const assignments = [
    { id: 'ra-kavita-mentor', userId: 'u-kavita', role: 'FACULTY_MENTOR' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-mca', programmeId: 'prog-mca', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-meera-mentor', userId: 'u-meera', role: 'FACULTY_MENTOR' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-baeco', programmeId: 'prog-baeco', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-head-bba', userId: 'u-head-bba', role: 'INNOVATION_HEAD' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-bba', programmeId: 'prog-bba', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-head-mca', userId: 'u-head-mca', role: 'INNOVATION_HEAD' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-mca', programmeId: 'prog-mca', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-head-pgdm', userId: 'u-head-pgdm', role: 'INNOVATION_HEAD' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-pgdm', programmeId: 'prog-pgdm', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-head-bca', userId: 'u-head-bca', role: 'INNOVATION_HEAD' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-bca', programmeId: 'prog-bca', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-head-baeco', userId: 'u-head-baeco', role: 'INNOVATION_HEAD' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-baeco', programmeId: 'prog-baeco', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    // Combined vertical + programme scope example: Startup lead scoped to PGDM & STARTUP
    { id: 'ra-lead-startup-pgdm', userId: 'u-lead-startup', role: 'VERTICAL_LEAD' as const, scopeType: 'VERTICAL' as const, scopeId: 'STARTUP', verticalId: 'STARTUP', programmeId: 'prog-pgdm', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-lead-startup-bba', userId: 'u-lead-startup', role: 'VERTICAL_LEAD' as const, scopeType: 'VERTICAL' as const, scopeId: 'STARTUP', verticalId: 'STARTUP', programmeId: 'prog-bba', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-lead-innov', userId: 'u-lead-innov', role: 'VERTICAL_LEAD' as const, scopeType: 'VERTICAL' as const, scopeId: 'INNOVATION', verticalId: 'INNOVATION', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-lead-rd', userId: 'u-lead-rd', role: 'VERTICAL_LEAD' as const, scopeType: 'VERTICAL' as const, scopeId: 'RD', verticalId: 'RD', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-ipr-coord', userId: 'u-ipr-coord', role: 'IPR_COORDINATOR' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-expert-hw', userId: 'u-expert-hw', role: 'IP_EXPERT' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: in10Days },
    { id: 'ra-expert-sw', userId: 'u-expert-sw', role: 'IP_EXPERT' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-expert-thesis', userId: 'u-expert-thesis', role: 'IP_EXPERT' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-convener', userId: 'u-convener', role: 'CONVENER' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-vp', userId: 'u-vp', role: 'VICE_PRESIDENT' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-president', userId: 'u-president', role: 'PRESIDENT' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: '2027-08-31' },
    { id: 'ra-super', userId: 'u-super', role: 'SUPER_ADMIN' as const, scopeType: 'INSTITUTE' as const, scopeId: SEED_INSTITUTE_ID, startsOn: '2026-09-01', endsOn: '2027-08-31' },
    // Already expired scope to verify dynamic policy exclusion
    { id: 'ra-expired', userId: 'u-priya', role: 'INNOVATION_HEAD' as const, scopeType: 'PROGRAMME' as const, scopeId: 'prog-baeco', programmeId: 'prog-baeco', startsOn: '2025-09-01', endsOn: '2026-08-31' },
  ];
  for (const a of assignments) {
    await repos.roleAssignments.insert({
      ...a,
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-super',
      grantedBy: 'u-super',
    });
  }

  // Record DPDP notice consents (u-minor has NO guardian consent)
  for (const u of users) {
    await repos.consents.insert({
      id: `cons-notice-${u.id}`,
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: u.id,
      userId: u.id,
      purpose: 'DPDP_NOTICE',
      guardianRef: null,
      givenAt: now,
      withdrawnAt: null,
      policyVersion: '2026-11.v1',
    });
  }

  // 8. Starter TemplateVersions (keep earlier generic Patent/Copyright + add 3 category-specific templates)
  const templates: TemplateVersion[] = [
    // Generic Patent D1 & D2
    {
      id: 'tpl-pat-d1-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'PATENT_DRAFT_1', filingType: 'PATENT', stage: 1, version: 1,
      title: 'Indian Patent Provisional Draft 1 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'title', label: 'Title of Invention', type: 'SHORT_TEXT', required: true, maxWords: 15, helpText: 'Concise technical title under 15 words.', goodExample: 'Solar-Powered Smart Grain Moisture Node', badExample: 'Best Agri Device Ever', sourceRef: 'IPO Rule 13(1) (starter format)', validators: ['required', 'max_words'] },
        { key: 'field', label: 'Field of Invention', type: 'RICH_TEXT', required: true, maxWords: 150, helpText: 'Specify the technical domain.', goodExample: 'Relates to post-harvest storage instrumentation.', badExample: 'Helps farmers.', sourceRef: 'Form 2 starter format', validators: ['required'] },
        { key: 'background', label: 'Background & Prior Art', type: 'RICH_TEXT', required: true, maxWords: 400, helpText: 'Summarize limitations in existing approaches.', goodExample: 'Manual probes drift after 20 cycles.', badExample: 'Old tools are bad.', sourceRef: 'Form 2 starter format', validators: ['required'] },
        { key: 'summary', label: 'Summary of Invention', type: 'RICH_TEXT', required: true, maxWords: 300, helpText: 'Highlight core technical mechanism.', goodExample: 'Dual-frequency capacitance probe with thermal drift compensation.', badExample: 'Works great.', sourceRef: 'Form 2 starter format', validators: ['required'] },
        { key: 'detailed_description', label: 'Detailed Description', type: 'RICH_TEXT', required: true, maxWords: 1200, helpText: 'Enable reproduction by a skilled person.', goodExample: 'Referring to Fig. 1, probe head (12) couples to housing (14).', badExample: 'Build a box.', sourceRef: 'Form 2 starter format', validators: ['required'] },
        { key: 'drawings_brief', label: 'Brief Description of Drawings', type: 'RICH_TEXT', required: true, maxWords: 200, helpText: 'List each uploaded figure sequentially.', goodExample: 'Fig. 1 shows cutaway diagram of node (10).', badExample: 'See photos.', sourceRef: 'IPO Drawing Guidelines (starter)', validators: ['required', 'figure_refs'] },
        { key: 'figures', label: 'Figures', type: 'FIGURE', required: true, helpText: 'Clean numbered B&W line drawings.', goodExample: 'Fig. 1 schematic', badExample: 'Marketing photo', sourceRef: 'IPO Rule 15 (starter format)', validators: ['required', 'figure_refs'] },
        { key: 'claims', label: 'Claims (Optional in Provisional)', type: 'RICH_TEXT', required: false, helpText: 'Optional in provisional.', goodExample: '1. A sensing module comprising a probe head.', badExample: 'Nobody may copy this.', sourceRef: 'IPO Form 2 (starter)', validators: [] },
      ],
    },
    {
      id: 'tpl-pat-d2-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'PATENT_DRAFT_2', filingType: 'PATENT', stage: 2, version: 1,
      title: 'Indian Patent Complete Specification Draft 2 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'title', label: 'Title of Invention', type: 'SHORT_TEXT', required: true, maxWords: 15, helpText: 'Technical title under 15 words.', goodExample: 'Solar-Powered Smart Grain Moisture Node', badExample: 'SmartBox', sourceRef: 'IPO Rule 13(1) (starter)', validators: ['required', 'max_words'] },
        { key: 'field', label: 'Field of Invention', type: 'RICH_TEXT', required: true, helpText: 'Technical domain.', goodExample: 'Agricultural storage telemetry.', badExample: 'Agri business.', sourceRef: 'IPO Form 2 (starter)', validators: ['required'] },
        { key: 'background', label: 'Background', type: 'RICH_TEXT', required: true, helpText: 'Prior art shortcomings.', goodExample: 'Single-frequency sensors shift with humidity.', badExample: 'Old probes fail.', sourceRef: 'IPO Form 2 (starter)', validators: ['required'] },
        { key: 'objects', label: 'Objects of Invention', type: 'RICH_TEXT', required: true, helpText: 'Technical objectives.', goodExample: 'Stabilize capacitance readout across ambient swings.', badExample: 'Make profit.', sourceRef: 'IPO Form 2 (starter)', validators: ['required'] },
        { key: 'summary', label: 'Summary', type: 'RICH_TEXT', required: true, helpText: 'Technical solution summary.', goodExample: 'Low-power solar probe with sealed stainless electrodes.', badExample: 'Saves cash.', sourceRef: 'IPO Form 2 (starter)', validators: ['required'] },
        { key: 'drawings_brief', label: 'Brief Description of Drawings', type: 'RICH_TEXT', required: true, helpText: 'One line per figure.', goodExample: 'Fig. 1 shows isometric view.', badExample: 'Diagram.', sourceRef: 'IPO Form 2 (starter)', validators: ['required', 'figure_refs'] },
        { key: 'detailed_description', label: 'Detailed Description', type: 'RICH_TEXT', required: true, helpText: 'Complete enablement.', goodExample: 'As shown in Fig. 1, electrode (12) connects to board (14).', badExample: 'Standard circuit.', sourceRef: 'IPO Form 2 (starter)', validators: ['required'] },
        { key: 'claims', label: 'Claims (Numbered)', type: 'RICH_TEXT', required: true, helpText: 'Numbered claims; single sentence each.', goodExample: '1. A grain probe comprising a stainless electrode.\n2. The probe of claim 1, wherein power is solar-supplied.', badExample: 'My device is awesome.', sourceRef: 'IPO s.10(4)(c) (starter)', validators: ['required', 'claims_structure', 'term_consistency'] },
        { key: 'abstract', label: 'Abstract', type: 'RICH_TEXT', required: true, maxWords: 150, helpText: 'Maximum 150 words.', goodExample: 'A solar-powered moisture node (10)... [Fig. 1]', badExample: 'Best product...', sourceRef: 'IPO Rule 13(7) (starter)', validators: ['required', 'abstract_limits'] },
        { key: 'figures', label: 'Drawings Numbered', type: 'FIGURE', required: true, helpText: 'Sequential numbered drawings.', goodExample: 'Fig. 1, Fig. 2', badExample: 'Sketch', sourceRef: 'IPO Rule 15 (starter)', validators: ['required', 'figure_refs'] },
      ],
    },
    // Generic Copyright D1 & D2
    {
      id: 'tpl-cop-d1-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'COPYRIGHT_DRAFT_1', filingType: 'COPYRIGHT', stage: 1, version: 1,
      title: 'Copyright Form XIV Draft 1 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'applicant_details', label: 'Applicant & Work Details', type: 'RICH_TEXT', required: true, helpText: 'Form XIV applicant name and work title.', goodExample: 'Applicant: DSMCE; Work: MSME Ledger Toolkit', badExample: 'Our app', sourceRef: 'Copyright Form XIV (starter)', validators: ['required'] },
        { key: 'statement_particulars', label: 'Statement of Particulars Draft', type: 'RICH_TEXT', required: true, helpText: 'Nature of interest and class of work.', goodExample: 'Literary / Computer program v1.0.', badExample: 'App', sourceRef: 'Form XIV SoP (starter)', validators: ['required'] },
        { key: 'work_category', label: 'Work Category', type: 'CHOICE', required: true, choices: ['Literary / Software', 'Literary / Thesis', 'Artistic', 'Musical', 'Dramatic'], helpText: 'Select Copyright Office work class.', goodExample: 'Literary / Software', badExample: 'General', sourceRef: 'Copyright Rules 2013 (starter)', validators: ['required'] },
        { key: 'language', label: 'Language', type: 'SHORT_TEXT', required: true, helpText: 'Natural or programming language(s).', goodExample: 'English / TypeScript', badExample: 'Code', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'publication_status', label: 'Published / Unpublished', type: 'CHOICE', required: true, choices: ['Unpublished', 'Published'], helpText: 'Include year and venue if published.', goodExample: 'Unpublished', badExample: 'Maybe', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'author_details', label: 'Author Details', type: 'RICH_TEXT', required: true, helpText: 'List every author and contribution.', goodExample: 'Aarav Mehta (60%), Ananya Sharma (40%).', badExample: 'Team', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'ownership', label: 'Ownership Declaration', type: 'RICH_TEXT', required: true, helpText: 'Address s.17 default author ownership vs institute/sponsor policy.', goodExample: 'Authors consent to institutional filing under college policy.', badExample: 'College owns maybe', sourceRef: 'Copyright Act s.17 (starter)', validators: ['required', 'owner_declared'] },
        { key: 'deposit_description', label: 'Work Deposit Description', type: 'RICH_TEXT', required: true, helpText: 'For software: first 10 + last 10 pages, or full code if under 20 pages. No redaction.', goodExample: 'total_pages: 48, included_pages: 20 (unredacted).', badExample: '[REDACTED] keys', sourceRef: 'Copyright Rule 70(5) (starter)', validators: ['required', 'deposit_pages'] },
      ],
    },
    {
      id: 'tpl-cop-d2-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'COPYRIGHT_DRAFT_2', filingType: 'COPYRIGHT', stage: 2, version: 1,
      title: 'Copyright Final Deposit Draft 2 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'final_deposit', label: 'Final Work Deposit', type: 'RICH_TEXT', required: true, helpText: 'Confirm complete unredacted deposit.', goodExample: 'total_pages: 16, included_pages: 16 (complete source).', badExample: 'total_pages: 40, included_pages: 5', sourceRef: 'Copyright Rule 70(5) (starter)', validators: ['required', 'deposit_pages'] },
        { key: 'further_particulars', label: 'Statement of Further Particulars', type: 'RICH_TEXT', required: true, helpText: 'Originality statement.', goodExample: 'Original work authored independently.', badExample: 'Copied from repo', sourceRef: 'Form XIV SoFP (starter)', validators: ['required'] },
        { key: 'author_noc', label: 'Author No-Objection Certificate (NOC)', type: 'RICH_TEXT', required: false, helpText: 'Required when applicant is not solely the author.', goodExample: 'Signed NOC PDF reference attached.', badExample: 'Later', sourceRef: 'Copyright Office practice (starter)', validators: ['owner_declared'] },
      ],
    },
    // Category-specific: COPYRIGHT / SOFTWARE (Draft 1 & 2)
    {
      id: 'tpl-cop-sw-d1-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'COPYRIGHT_SOFTWARE_DRAFT_1', filingType: 'COPYRIGHT', category: 'SOFTWARE', stage: 1, version: 1,
      title: 'Copyright — Software / Computer Program Draft 1 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'applicant_author_details', label: 'Applicant and Author Details', type: 'RICH_TEXT', required: true, helpText: 'Separate applicant from authors; list contribution %.', goodExample: 'Applicant: DSMCE; Authors: Aarav Mehta (60%), Ananya Sharma (40%).', badExample: 'MCA Team', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'title', label: 'Work Title', type: 'SHORT_TEXT', required: true, maxWords: 20, helpText: 'Exact title of the computer program.', goodExample: 'VyaparPulse GST & Cashflow Reconciliation Engine v1.0', badExample: 'Cool App', sourceRef: 'Form XIV (starter)', validators: ['required', 'max_words'] },
        { key: 'work_category', label: 'Category (Computer Program)', type: 'CHOICE', required: true, choices: ['Computer Program / Software'], helpText: 'Standard class under Copyright Act.', goodExample: 'Computer Program / Software', badExample: 'Algorithm', sourceRef: 'Copyright Act (starter)', validators: ['required'] },
        { key: 'language_stack', label: 'Language / Stack', type: 'SHORT_TEXT', required: true, helpText: 'Languages and primary runtime.', goodExample: 'TypeScript, Node.js, PostgreSQL', badExample: 'Web', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'publication_status', label: 'Published or Unpublished', type: 'CHOICE', required: true, choices: ['Unpublished', 'Published'], helpText: 'Include first publication date/country if published.', goodExample: 'Unpublished', badExample: 'TBD', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'ownership', label: 'Ownership & Policy Declaration', type: 'RICH_TEXT', required: true, helpText: 'Declare s.17 author rights and college ownership policy.', goodExample: 'Created during capstone; institutional filing consent recorded.', badExample: 'College owns it', sourceRef: 'Copyright Act s.17 (starter)', validators: ['required', 'owner_declared'] },
        { key: 'third_party_components', label: 'Third-party / Open-source Components Declaration', type: 'RICH_TEXT', required: true, helpText: 'List third-party packages and licences, or state "None".', goodExample: 'Express (MIT), Recharts (MIT). No GPL copyleft code bundled.', badExample: 'Some GitHub code', sourceRef: 'Originality / Licence check (starter)', validators: ['required', 'third_party_components_declared'] },
        { key: 'deposit_description', label: 'Source-code Deposit Description & Page Count', type: 'RICH_TEXT', required: true, helpText: 'First 10 and last 10 pages, or entire code if under 20 pages. No redaction.', goodExample: 'total_pages: 42, included_pages: 20 (first 10 + last 10, unredacted).', badExample: '[REDACTED] token logic', sourceRef: 'Copyright Rule 70(5) (starter)', validators: ['required', 'deposit_pages'] },
        { key: 'no_redaction_confirm', label: 'No-Redaction Confirmation', type: 'CHOICE', required: true, choices: ['Confirmed — no redactions applied'], helpText: 'Rule 70(5) prohibits blocking out code as researched.', goodExample: 'Confirmed — no redactions applied', badExample: 'Partial redaction', sourceRef: 'Copyright Rule 70(5) (starter)', validators: ['required'] },
      ],
    },
    {
      id: 'tpl-cop-sw-d2-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'COPYRIGHT_SOFTWARE_DRAFT_2', filingType: 'COPYRIGHT', category: 'SOFTWARE', stage: 2, version: 1,
      title: 'Copyright — Software / Computer Program Draft 2 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'final_deposit', label: 'Final Source-code Deposit File & Page Count', type: 'RICH_TEXT', required: true, helpText: 'Unredacted deposit file reference with total_pages and included_pages.', goodExample: 'deposit.pdf sha256:... total_pages: 18, included_pages: 18', badExample: 'missing pages', sourceRef: 'Copyright Rule 70(5) (starter)', validators: ['required', 'deposit_pages'] },
        { key: 'third_party_components', label: 'Third-party / Open-source Confirmation', type: 'RICH_TEXT', required: true, helpText: 'Confirm no unlicensed code is inside the deposit.', goodExample: 'All dependencies MIT/Apache-2.0; none pasted into deposit.', badExample: 'Unknown', sourceRef: 'Starter format', validators: ['required', 'third_party_components_declared'] },
        { key: 'no_redaction_confirm', label: 'No-Redaction Confirmation', type: 'CHOICE', required: true, choices: ['Confirmed — no redactions applied'], helpText: 'Mandatory unredacted source confirmation.', goodExample: 'Confirmed — no redactions applied', badExample: '', sourceRef: 'Copyright Rule 70(5) (starter)', validators: ['required'] },
        { key: 'author_noc', label: 'Author No-Objection Certificate (NOC)', type: 'RICH_TEXT', required: false, helpText: 'Required if applicant is not solely the author.', goodExample: 'Signed Author NOC attached (ref: noc-sw.pdf).', badExample: 'N/A', sourceRef: 'Copyright Office practice (starter)', validators: ['owner_declared'] },
      ],
    },
    // Category-specific: COPYRIGHT / THESIS_WHITE_PAPER (Draft 1 & 2)
    {
      id: 'tpl-cop-thesis-d1-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'COPYRIGHT_THESIS_DRAFT_1', filingType: 'COPYRIGHT', category: 'THESIS_WHITE_PAPER', stage: 1, version: 1,
      title: 'Copyright — Thesis / White Paper Draft 1 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'work_type', label: 'Work Type (Literary Work)', type: 'CHOICE', required: true, choices: ['Literary Work — Dissertation', 'Literary Work — Capstone', 'Literary Work — White Paper', 'Literary Work — Case Study', 'Literary Work — Policy Brief', 'Literary Work — Economic Analysis'], helpText: 'Select literary work sub-type.', goodExample: 'Literary Work — White Paper', badExample: 'Idea', sourceRef: 'Copyright Act (starter)', validators: ['required'] },
        { key: 'title', label: 'Title', type: 'SHORT_TEXT', required: true, maxWords: 25, helpText: 'Full manuscript title.', goodExample: 'UPI Micro-Credit Adoption Among Tier-3 Women Retailers', badExample: 'Paper 1', sourceRef: 'Form XIV (starter)', validators: ['required', 'max_words'] },
        { key: 'abstract', label: 'Abstract', type: 'RICH_TEXT', required: true, maxWords: 300, helpText: 'Summary of research question, methodology, and findings.', goodExample: 'Panel survey of 420 retailers across Maharashtra...', badExample: 'Interesting study', sourceRef: 'College starter format', validators: ['required', 'max_words'] },
        { key: 'authors_supervisor', label: 'Authors and Supervisor', type: 'RICH_TEXT', required: true, helpText: 'List every student author and faculty supervisor.', goodExample: 'Priya Joshi (Author); Dr. Meera Iyer (Supervisor).', badExample: 'Econ Dept', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'language', label: 'Language', type: 'SHORT_TEXT', required: true, helpText: 'Language of the manuscript.', goodExample: 'English', badExample: 'NA', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'publication_details', label: 'Published or Unpublished (and Where)', type: 'RICH_TEXT', required: true, helpText: 'Record venue and date if submitted or published.', goodExample: 'Submitted to Indian Journal of Economics, 2027-01-15.', badExample: 'Maybe publishing', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'originality_declaration', label: 'Originality Declaration', type: 'RICH_TEXT', required: true, helpText: 'Confirm citations and no copyright infringement.', goodExample: 'All primary tables and prose authored originally; secondary sources cited.', badExample: 'Copied paragraphs', sourceRef: 'Starter format', validators: ['required'] },
        { key: 'similarity_check', label: 'Similarity Percentage & Report File', type: 'RICH_TEXT', required: true, helpText: 'Enter manual checker similarity % and attached report reference.', goodExample: 'similarity_pct: 8%, report_file: similarity-report-2026.pdf', badExample: 'Looks clean', sourceRef: 'College originality rule (starter)', validators: ['required', 'similarity_declared'] },
        { key: 'ownership', label: 'Ownership & Publisher / Sponsor Agreement', type: 'RICH_TEXT', required: true, helpText: 'Note any journal rights-transfer or sponsor agreement.', goodExample: 'Author retains rights; no exclusive transfer signed yet.', badExample: 'Unsure', sourceRef: 'Copyright Act s.17 (starter)', validators: ['required', 'owner_declared'] },
      ],
    },
    {
      id: 'tpl-cop-thesis-d2-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'COPYRIGHT_THESIS_DRAFT_2', filingType: 'COPYRIGHT', category: 'THESIS_WHITE_PAPER', stage: 2, version: 1,
      title: 'Copyright — Thesis / White Paper Draft 2 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'manuscript_deposit', label: 'Final Manuscript Deposit', type: 'RICH_TEXT', required: true, helpText: 'Final PDF manuscript reference and hash.', goodExample: 'manuscript-final.pdf (82 pages, sha256:...)', badExample: 'draft.doc', sourceRef: 'Form XIV (starter)', validators: ['required'] },
        { key: 'similarity_check', label: 'Final Similarity Check Report', type: 'RICH_TEXT', required: true, helpText: 'Final similarity percentage and report file.', goodExample: 'similarity_pct: 7%, report_file: sim-final.pdf', badExample: '', sourceRef: 'College starter format', validators: ['required', 'similarity_declared'] },
        { key: 'author_noc', label: 'Author NOC & Publisher Agreement Status', type: 'RICH_TEXT', required: false, helpText: 'Attach NOC if applicant is not solely the author.', goodExample: 'Signed Author NOC attached.', badExample: '', sourceRef: 'Starter format', validators: ['owner_declared'] },
      ],
    },
    // Category-specific: PATENT / HARDWARE (Draft 1 & 2)
    {
      id: 'tpl-pat-hw-d1-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'PATENT_HARDWARE_DRAFT_1', filingType: 'PATENT', category: 'HARDWARE', stage: 1, version: 1,
      title: 'Patent — Hardware Device Draft 1 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'title', label: 'Title (max 15 words)', type: 'SHORT_TEXT', required: true, maxWords: 15, helpText: 'Concise technical device title.', goodExample: 'Solar Cold-Chain Crate Sensor With Dual-Threshold Valve', badExample: 'Super Crate Gadget', sourceRef: 'IPO Rule 13(1) (starter)', validators: ['required', 'max_words'] },
        { key: 'field', label: 'Field of Invention', type: 'RICH_TEXT', required: true, helpText: 'Technical hardware domain.', goodExample: 'Agricultural cold-chain monitoring and IoT sensor enclosures.', badExample: 'Logistics', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'background', label: 'Background', type: 'RICH_TEXT', required: true, helpText: 'Limitations in current hardware devices.', goodExample: 'Existing loggers drain coin cells under 14 days at 4°C.', badExample: 'Too expensive', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'objects', label: 'Objects of Invention', type: 'RICH_TEXT', required: true, helpText: 'Measurable engineering objectives.', goodExample: 'Extend unattended cold-chain telemetry beyond 90 days.', badExample: 'Good business', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'summary', label: 'Summary', type: 'RICH_TEXT', required: true, helpText: 'Core physical architecture.', goodExample: 'Insulated ABS pod with phase-change buffer and BLE beacon.', badExample: 'Cool box', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'drawings_brief', label: 'Brief Description of Drawings', type: 'RICH_TEXT', required: true, helpText: 'Reference every numbered figure sequentially.', goodExample: 'Fig. 1 shows exploded view of pod (10).', badExample: 'See pic', sourceRef: 'IPO Rule 15 (starter)', validators: ['required', 'figure_refs'] },
        { key: 'detailed_description', label: 'Detailed Description with BOM and Operation', type: 'RICH_TEXT', required: true, helpText: 'Detail physical assembly, BOM components, and operating cycle.', goodExample: 'Referring to Fig. 1, sensor board (12) mounts inside gasket (14).', badExample: 'Connect parts.', sourceRef: 'Form 2 (starter)', validators: ['required', 'bom_present', 'publication_disclosure_check'] },
        { key: 'figures', label: 'Numbered Drawings', type: 'FIGURE', required: true, helpText: 'Upload numbered schematic/CAD drawings.', goodExample: 'Fig. 1 exploded enclosure', badExample: 'Unnumbered sketch', sourceRef: 'IPO Rule 15 (starter)', validators: ['required', 'drawings_required', 'figure_refs'] },
        { key: 'prototype_evidence', label: 'Prototype Test Evidence (Advisory)', type: 'RICH_TEXT', required: false, helpText: 'Bench or field test metrics supporting enablement.', goodExample: '96-hour thermal chamber test log attached.', badExample: '', sourceRef: 'Starter hardware guidance', validators: ['prototype_evidence_advisory'] },
        { key: 'ownership', label: 'Ownership & Lab Resource Declaration', type: 'RICH_TEXT', required: true, helpText: 'Declare lab/facility used and applicant policy.', goodExample: 'Built in campus Maker Bench; ownership policy reviewed.', badExample: 'NA', sourceRef: 'Starter format', validators: ['required', 'owner_declared'] },
      ],
    },
    {
      id: 'tpl-pat-hw-d2-v1', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'u-ipr-coord',
      templateKey: 'PATENT_HARDWARE_DRAFT_2', filingType: 'PATENT', category: 'HARDWARE', stage: 2, version: 1,
      title: 'Patent — Hardware Device Draft 2 (Starter)',
      notice: 'Starter format, replace with college formats.',
      effectiveFrom: '2026-11-19', effectiveTo: null, published: true, publishedAt: now,
      sections: [
        { key: 'title', label: 'Title (max 15 words)', type: 'SHORT_TEXT', required: true, maxWords: 15, helpText: 'Technical title.', goodExample: 'Solar Cold-Chain Crate Sensor With Dual-Threshold Valve', badExample: 'Smart Box', sourceRef: 'IPO Rule 13(1) (starter)', validators: ['required', 'max_words'] },
        { key: 'field', label: 'Field', type: 'RICH_TEXT', required: true, helpText: 'Technical field.', goodExample: 'Cold-chain sensor hardware.', badExample: 'Food.', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'background', label: 'Background', type: 'RICH_TEXT', required: true, helpText: 'Prior art.', goodExample: 'Conventional loggers require daily charging.', badExample: 'Bad tech.', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'objects', label: 'Objects', type: 'RICH_TEXT', required: true, helpText: 'Objectives.', goodExample: 'Autonomous low-temperature sensing.', badExample: 'Profit.', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'summary', label: 'Summary', type: 'RICH_TEXT', required: true, helpText: 'Summary.', goodExample: 'Dual-threshold thermal chamber pod.', badExample: 'Box.', sourceRef: 'Form 2 (starter)', validators: ['required'] },
        { key: 'drawings_brief', label: 'Brief Description of Drawings', type: 'RICH_TEXT', required: true, helpText: 'One line per figure.', goodExample: 'Fig. 1 shows cutaway.', badExample: 'Pic.', sourceRef: 'Form 2 (starter)', validators: ['required', 'figure_refs'] },
        { key: 'detailed_description', label: 'Detailed Description with BOM and Operation', type: 'RICH_TEXT', required: true, helpText: 'Full enablement referencing BOM.', goodExample: 'As shown in Fig. 1, pod (10) houses sensor (12).', badExample: 'Standard kit.', sourceRef: 'Form 2 (starter)', validators: ['required', 'bom_present', 'publication_disclosure_check'] },
        { key: 'claims', label: 'Claims (Numbered)', type: 'RICH_TEXT', required: true, helpText: 'Numbered claims; single sentence each.', goodExample: '1. A cold-chain pod comprising an insulated shell.\n2. The pod of claim 1, wherein the valve actuates at 8C.', badExample: 'Protect my box.', sourceRef: 'IPO s.10(4)(c) (starter)', validators: ['required', 'claims_structure', 'term_consistency'] },
        { key: 'abstract', label: 'Abstract (max 150 words)', type: 'RICH_TEXT', required: true, maxWords: 150, helpText: 'Max 150 words.', goodExample: 'A cold-chain sensor pod (10)... [Fig. 1]', badExample: 'Revolutionary...', sourceRef: 'IPO Rule 13(7) (starter)', validators: ['required', 'abstract_limits'] },
        { key: 'figures', label: 'Numbered Drawings', type: 'FIGURE', required: true, helpText: 'Sequential numbered drawings.', goodExample: 'Fig. 1, Fig. 2', badExample: 'None', sourceRef: 'IPO Rule 15 (starter)', validators: ['required', 'drawings_required', 'figure_refs'] },
        { key: 'prototype_evidence', label: 'Prototype Test Evidence (Advisory)', type: 'RICH_TEXT', required: false, helpText: 'Bench/field test evidence.', goodExample: 'Chamber run log verified.', badExample: '', sourceRef: 'Starter format', validators: ['prototype_evidence_advisory'] },
        { key: 'ownership', label: 'Ownership Declaration', type: 'RICH_TEXT', required: true, helpText: 'Applicant & lab policy declaration.', goodExample: 'Campus lab usage declared; NOC attached.', badExample: '', sourceRef: 'Starter format', validators: ['required', 'owner_declared'] },
      ],
    },
  ];
  for (const tpl of templates) await repos.templateVersions.insert(tpl);

  // 9. Deadline & Fee Rules (researched 19 Nov 2026 — explicitly flagged as unverified/conflicting!)
  const deadlineRules: DeadlineRule[] = [
    { id: 'dl-pat-complete', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', triggerEvent: 'PROVISIONAL_FILED', offsetValue: 12, offsetUnit: 'MONTHS', label: 'Complete specification due (12 mo after provisional)', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'CONFLICTING', notes: 'Conflicting sources on 3-month extension under s.9(3); confirm with counsel.' },
    { id: 'dl-pat-rfe', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', triggerEvent: 'APPLICATION_FILED', offsetValue: 31, offsetUnit: 'MONTHS', label: 'Request for Examination (Form 18) — 31 months', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'LAW_FIRM_SOURCE', notes: '2024 amendments shortened RFE window to 31 months.' },
    { id: 'dl-pat-form3', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', triggerEvent: 'FIRST_EXAMINATION_REPORT', offsetValue: 3, offsetUnit: 'MONTHS', label: 'Form 3 statement (3 mo from FER)', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'LAW_FIRM_SOURCE', notes: 'Foreign filing status update.' },
    { id: 'dl-pat-form27', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', triggerEvent: 'APPLICATION_FILED', offsetValue: 3, offsetUnit: 'YEARS', label: 'Form 27 working statement (every 3 yrs)', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: stalePast, verificationStatus: 'UNVERIFIED', notes: 'Stale example (>6 months) demonstrating coordinator warning.' },
    { id: 'dl-cop-obj', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'COPYRIGHT', triggerEvent: 'DIARY_NUMBER_ISSUED', offsetValue: 30, offsetUnit: 'DAYS', label: '30-day statutory objection window', sourceUrl: 'https://copyright.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'OFFICIAL_FAQ', notes: 'About 2–3 months overall per official FAQ.' },
  ];
  for (const r of deadlineRules) await repos.deadlineRules.insert(r);

  const feeRules: FeeRule[] = [
    { id: 'fee-cop-500', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'COPYRIGHT', formCode: 'Form XIV', applicantTier: 'NATURAL_PERSON_OR_EDU', amountInr: 500, label: 'Literary, dramatic, musical, artistic, or software work (1 work/app)', sourceUrl: 'https://copyright.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'LAW_FIRM_SOURCE', notes: 'Confirm on Copyright Office portal before payment.' },
    { id: 'fee-cop-2000', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'COPYRIGHT', formCode: 'Form XIV (Goods)', applicantTier: 'GOODS_ARTISTIC', amountInr: 2000, label: 'Artistic work used with goods/services', sourceUrl: 'https://copyright.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'LAW_FIRM_SOURCE', notes: 'Confirm on Copyright Office portal.' },
    { id: 'fee-pat-f1-edu', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', formCode: 'Form 1', applicantTier: 'NATURAL_PERSON_OR_EDU', amountInr: 1600, label: 'Application for grant (e-filed, natural person/startup/small entity/edu)', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'UNVERIFIED', notes: 'IP India lists First Schedule dated 31 Jul 2026 not opened.' },
    { id: 'fee-pat-f1-other', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', formCode: 'Form 1', applicantTier: 'OTHER', amountInr: 8000, label: 'Application for grant (e-filed, others)', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'UNVERIFIED', notes: 'Verify against latest First Schedule.' },
    { id: 'fee-pat-f18-edu', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', formCode: 'Form 18', applicantTier: 'NATURAL_PERSON_OR_EDU', amountInr: 4000, label: 'Request for examination (e-filed, concession group)', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'UNVERIFIED', notes: 'Verify against latest First Schedule.' },
    { id: 'fee-pat-f18-other', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', formCode: 'Form 18', applicantTier: 'OTHER', amountInr: 20000, label: 'Request for examination (e-filed, others)', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'UNVERIFIED', notes: 'Verify against latest First Schedule.' },
    { id: 'fee-pat-nofee', instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: 'system', filingType: 'PATENT', formCode: 'Forms 2, 3, 5, 26, 28', applicantTier: 'NO_FEE', amountInr: 0, label: 'Specification, statement, inventorship, authorization, small-entity/edu', sourceUrl: 'https://ipindia.gov.in', lastVerifiedOn: '2026-11-19', verificationStatus: 'UNVERIFIED', notes: 'Verify against latest First Schedule.' },
  ];
  for (const f of feeRules) await repos.feeRules.insert(f);

  // 10. Rubric Config (1 Sep – 31 Aug, 4 quarters, 4 categories)
  const rubric: RubricConfig = {
    id: 'rubric-2026-27',
    instituteId: SEED_INSTITUTE_ID,
    createdAt: now,
    updatedAt: now,
    createdBy: 'u-convener',
    cycle: '2026-27',
    active: true,
    yearStart: '2026-09-01',
    yearEnd: '2027-08-31',
    quarters: [
      { name: 'Q1', start: '2026-09-01', end: '2026-11-30' },
      { name: 'Q2', start: '2026-12-01', end: '2027-02-28' },
      { name: 'Q3', start: '2027-03-01', end: '2027-05-31' },
      { name: 'Q4', start: '2027-06-01', end: '2027-08-31' },
    ],
    categories: [
      { code: 'IIC_CALENDAR', label: 'IIC Calendar Activities', weightPct: 40 },
      { code: 'MIC_DRIVEN', label: 'MIC-Driven Activities', weightPct: 25 },
      { code: 'CELEBRATION', label: 'Celebration Activities', weightPct: 15 },
      { code: 'SELF_DRIVEN', label: 'Self-Driven Activities', weightPct: 20 },
    ],
    notes: 'Weights are editable configuration; official IIC 9.0 rubric unverified as of 19 Nov 2026.',
  };
  await repos.rubricConfigs.insert(rubric);

  // 11. Seed 22 Projects across all 5 programmes, 3 categories, 4 verticals, cross-programme teams
  const oldIso = new Date(clock().getTime() - 45 * 86_400_000).toISOString();

  interface SeedProjectDef {
    id: string;
    code: string;
    title: string;
    abstract: string;
    programmeId: string;
    coProgrammeIds?: string[];
    departmentId: string;
    themeId: string;
    category: ProjectCategory;
    primaryVertical: VerticalCode;
    secondaryVerticals?: string[];
    status: Project['status'];
    visibility: Project['visibility'];
    ipHold: boolean;
    owner: string;
    mentor: string;
    members?: string[];
    term?: number;
    stalled?: boolean;
    sdgs: string[];
    tags: string[];
    categoryMetadata: Record<string, unknown>;
    verticalMetadata: Record<string, unknown>;
  }

  const projectDefs: SeedProjectDef[] = [
    // KEY FIXTURE 1: Hardware project with BOM + BOTH a PATENT (device) AND a COPYRIGHT (firmware) request sharing IP Hold
    {
      id: 'proj-coldchain', code: 'IIC-2026-HW-001',
      title: 'Cold-Chain Crate Sensor & Firmware',
      abstract: 'Low-power insulated crate telemetry pod with embedded dual-threshold alert firmware for perishable agri-logistics.',
      programmeId: 'prog-mca', coProgrammeIds: ['prog-pgdm'], departmentId: 'dept-ca', themeId: 'theme-agri',
      category: 'HARDWARE', primaryVertical: 'INNOVATION', secondaryVerticals: ['IPR', 'STARTUP'],
      status: 'PROTOTYPE', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-aarav', mentor: 'u-kavita', members: ['u-ananya'], term: 3,
      sdgs: ['SDG 2', 'SDG 12'], tags: ['IoT', 'ColdChain', 'BLE'],
      categoryMetadata: {
        problem: 'High spoilage of produce in regional transit crates due to unnoticed thermal excursions.',
        bom: [
          { item: 'ESP32-C3 Low-Power MCU', quantity: 1, source: 'Campus Maker Lab', approxCost: 350 },
          { item: 'SHT40 Precision Temp/Humidity Sensor', quantity: 2, source: 'Authorized Vendor', approxCost: 480 },
          { item: 'LiFePO4 18650 Battery & Holder', quantity: 1, source: 'Campus Maker Lab', approxCost: 420 },
          { item: 'Food-Grade ABS Enclosure', quantity: 1, source: 'Local 3D Print Vendor', approxCost: 600 },
        ],
        prototypeStage: 'working prototype',
        trl: 5,
        labOrFacilityUsed: 'School of Computer Applications IoT Lab',
        estimatedBuildCost: 1850,
      },
      verticalMetadata: {
        problemStatement: 'Preventing cold-chain spoilage during 12-hour regional trucking.',
        noveltyClaim: 'Dual-threshold optical valve and ultra-low standby firmware.',
        sdgTags: ['SDG 2', 'SDG 12'],
      },
    },
    // KEY FIXTURE 2: Thesis / White Paper with similarity report + publicationDate triggering disclosure warning + IPR request
    {
      id: 'proj-upi-study', code: 'IIC-2026-TH-002',
      title: 'UPI Micro-Credit Adoption Among Tier-3 Retailers',
      abstract: 'Empirical economic analysis of working-capital velocity after UPI credit-line onboarding across 420 women-led kirana stores.',
      programmeId: 'prog-baeco', coProgrammeIds: ['prog-pgdm'], departmentId: 'dept-econ', themeId: 'theme-digital',
      category: 'THESIS_WHITE_PAPER', primaryVertical: 'RD', secondaryVerticals: ['IPR'],
      status: 'COMPLETED', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-priya', mentor: 'u-meera', members: ['u-ananya'], term: 5,
      sdgs: ['SDG 8', 'SDG 5'], tags: ['FinTech', 'Econometrics', 'Policy'],
      categoryMetadata: {
        title: 'UPI Micro-Credit Adoption Among Tier-3 Retailers',
        researchQuestion: 'Does instant UPI credit reduce informal borrowing costs for tier-3 women retailers?',
        workType: 'economic analysis',
        methodology: 'Difference-in-differences panel regression over 420 surveyed retailers.',
        abstract: 'Empirical study showing 18% reduction in short-term credit cost within 6 months.',
        keywords: ['UPI', 'micro-credit', 'inclusion'],
        supervisor: 'Dr. Meera Iyer',
        similarityPct: 8,
        similarityReportFile: 'sim-upi-microcredit-2026.pdf',
        targetVenue: 'Indian Journal of Applied Economics',
        publicationStatus: 'submitted',
        publicationDate: addCalendarOffset(todayIst, 20, 'DAYS'),
      },
      verticalMetadata: {
        researchArea: 'Financial Inclusion & Digital Payments',
        principalInvestigator: 'Dr. Meera Iyer',
        researchOutputs: ['Working Paper', 'Dataset Codebook'],
      },
    },
    // KEY FIXTURE 3: Cross-programme STARTUP (PGDM founder + MCA developer) with milestones applied
    {
      id: 'proj-vyaparpulse', code: 'IIC-2026-SW-003',
      title: 'VyaparPulse MSME Cashflow Platform',
      abstract: 'Automated invoice matching, GST reconciliation, and working-capital alerts for independent retail distributors.',
      programmeId: 'prog-pgdm', coProgrammeIds: ['prog-mca'], departmentId: 'dept-mgmt', themeId: 'theme-digital',
      category: 'SOFTWARE', primaryVertical: 'STARTUP', secondaryVerticals: ['IPR'],
      status: 'PROTOTYPE', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-ananya', mentor: 'u-meera', members: ['u-aarav'], term: 4,
      sdgs: ['SDG 8', 'SDG 9'], tags: ['SaaS', 'MSME', 'GST'],
      categoryMetadata: {
        problem: 'Distributors spend 12+ hours weekly reconciling handwritten ledgers and GST mismatches.',
        targetUsers: 'Tier-2 & Tier-3 FMCG distributors',
        techStackTags: ['React', 'Node.js', 'PostgreSQL'],
        platform: 'web',
        deploymentStatus: 'demo',
        thirdPartyComponents: 'React (MIT), Express (MIT), Zod (MIT)',
        usesAiMl: true,
        aiMlDetails: 'OCR line-item parser for invoice scans',
        personalDataHandled: true,
      },
      verticalMetadata: {
        stage: 'MVP',
        businessModelSummary: 'Monthly SaaS subscription per distributor branch (INR 799/mo).',
        targetMarket: 'Western India FMCG micro-distributors',
        teamRoles: 'PGDM Founder (Product/GTM), MCA Co-founder (Engineering)',
        fundingSoughtOrReceived: 'IIC Seed Grant INR 75,000',
        registrationStatus: 'Pre-incorporation student venture',
      },
    },
    // KEY FIXTURE 4: R&D project with faculty PI
    {
      id: 'proj-inflation-rd', code: 'IIC-2026-RD-004',
      title: 'District Food Inflation Nowcasting Model',
      abstract: 'High-frequency wholesale mandi price index aggregating public agricultural portal feeds for regional policy briefs.',
      programmeId: 'prog-baeco', departmentId: 'dept-econ', themeId: 'theme-public',
      category: 'THESIS_WHITE_PAPER', primaryVertical: 'RD', secondaryVerticals: ['INNOVATION'],
      status: 'BUILDING', visibility: 'INSTITUTE', ipHold: false,
      owner: 'u-meera', mentor: 'u-meera', members: ['u-priya'], term: 5,
      sdgs: ['SDG 2', 'SDG 16'], tags: ['PolicyBrief', 'Macroeconomics'],
      categoryMetadata: {
        title: 'District Food Inflation Nowcasting Model',
        researchQuestion: 'Can weekly wholesale mandi spreads predict CPI food shocks 3 weeks early?',
        workType: 'policy brief',
        methodology: 'Dynamic factor model over Agmarknet district price series.',
        abstract: 'Constructs district-level perishable food nowcasts across 14 districts.',
        keywords: ['inflation', 'mandi', 'policy'],
        supervisor: 'Dr. Meera Iyer',
        publicationStatus: 'none',
      },
      verticalMetadata: {
        researchArea: 'Agricultural Price Econometrics',
        principalInvestigator: 'Dr. Meera Iyer',
        fundingAgencyAndAmount: 'Internal Faculty Research Grant — INR 1,50,000',
        researchOutputs: ['Policy Brief Q2', 'Open CPI Indicator'],
        ethicsNotes: 'Uses public aggregate mandi data only; no personal data.',
      },
    },
    // KEY FIXTURE 5: Under-18 BBA student project WITHOUT guardian consent (showcase redaction test)
    {
      id: 'proj-bba-campusthrift', code: 'IIC-2026-SW-005',
      title: 'CampusThrift Textbook Exchange',
      abstract: 'Student-run circular marketplace matching outgoing seniors with incoming UG students for textbooks and calculators.',
      programmeId: 'prog-bba', departmentId: 'dept-mgmt', themeId: 'theme-sustain',
      category: 'SOFTWARE', primaryVertical: 'STARTUP', secondaryVerticals: ['INNOVATION'],
      status: 'COMPLETED', visibility: 'PUBLIC_SHOWCASE', ipHold: false,
      owner: 'u-kabir', mentor: 'u-meera', members: ['u-minor'], term: 1,
      sdgs: ['SDG 12', 'SDG 4'], tags: ['Marketplace', 'Circular'],
      categoryMetadata: {
        problem: 'First-year students overspend on new textbooks reused only for one semester.',
        targetUsers: 'UG students across BBA, BCA, BAECO',
        techStackTags: ['Next.js', 'Tailwind'],
        platform: 'web',
        deploymentStatus: 'live',
        usesAiMl: false,
        personalDataHandled: true,
      },
      verticalMetadata: {
        stage: 'pilot customers',
        businessModelSummary: 'Zero-fee campus pilot; nominal INR 20 verification fee planned.',
        targetMarket: 'Single-campus UG student body',
      },
    },
    // Additional Software, Hardware, and Thesis projects across all 5 programmes & 4 verticals
    {
      id: 'proj-sw-kirana', code: 'IIC-2026-SW-006',
      title: 'Local Kirana Demand Forecaster',
      abstract: 'Festival-aware reorder recommendation app built for neighbourhood grocery stores.',
      programmeId: 'prog-mca', departmentId: 'dept-ca', themeId: 'theme-digital',
      category: 'SOFTWARE', primaryVertical: 'IPR', secondaryVerticals: ['STARTUP'],
      status: 'PROTOTYPE', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-aarav', mentor: 'u-kavita', term: 3,
      sdgs: ['SDG 8'], tags: ['Forecasting', 'Retail'],
      categoryMetadata: { problem: 'Stockouts during regional festivals.', targetUsers: 'Kirana owners', techStackTags: ['Python', 'FastAPI'], platform: 'data/ML', deploymentStatus: 'demo', usesAiMl: true, personalDataHandled: false },
      verticalMetadata: { protectionGoal: 'Copyright registration for forecasting codebase.' },
    },
    {
      id: 'proj-sw-attendance', code: 'IIC-2026-SW-007',
      title: 'QuietRoom Library Seat Booker',
      abstract: 'Lightweight web scheduler allowing students to reserve discussion pods and study desks.',
      programmeId: 'prog-bca', departmentId: 'dept-ca', themeId: 'theme-public',
      category: 'SOFTWARE', primaryVertical: 'INNOVATION',
      status: 'COMPLETED', visibility: 'PUBLIC_SHOWCASE', ipHold: false,
      owner: 'u-rohan', mentor: 'u-kavita', term: 5,
      sdgs: ['SDG 4'], tags: ['Campus', 'Web'],
      categoryMetadata: { problem: 'Overcrowding in exam weeks.', targetUsers: 'Students', techStackTags: ['React', 'SQLite'], platform: 'web', deploymentStatus: 'live', usesAiMl: false, personalDataHandled: false },
      verticalMetadata: { problemStatement: 'Seat conflicts in reading hall.', noveltyClaim: 'No-show auto-release timer.' },
    },
    {
      id: 'proj-sw-carbon', code: 'IIC-2026-SW-008',
      title: 'Campus Event Carbon Estimator',
      abstract: 'Calculator for student clubs to estimate travel, catering, and print emissions per event.',
      programmeId: 'prog-bca', coProgrammeIds: ['prog-bba'], departmentId: 'dept-ca', themeId: 'theme-sustain',
      category: 'SOFTWARE', primaryVertical: 'INNOVATION',
      status: 'BUILDING', visibility: 'INSTITUTE', ipHold: false,
      owner: 'u-rohan', mentor: 'u-kavita', members: ['u-kabir'], term: 5,
      sdgs: ['SDG 13'], tags: ['ESG', 'Calculator'],
      categoryMetadata: { problem: 'No sustainability metric for student fests.', targetUsers: 'Student clubs', techStackTags: ['TypeScript', 'Vite'], platform: 'web', deploymentStatus: 'demo', usesAiMl: false, personalDataHandled: false },
      verticalMetadata: { problemStatement: 'Opaque event carbon footprint.', noveltyClaim: 'Campus-calibrated emission factors.' },
    },
    {
      id: 'proj-sw-pgdm-crm', code: 'IIC-2026-SW-009',
      title: 'PlacementPrep Mock Interview Tracker',
      abstract: 'Peer-feedback portal logging rubric scores from alumni mock interviews.',
      programmeId: 'prog-pgdm', departmentId: 'dept-mgmt', themeId: 'theme-public',
      category: 'SOFTWARE', primaryVertical: 'INNOVATION',
      status: 'COMPLETED', visibility: 'INSTITUTE', ipHold: false,
      owner: 'u-ananya', mentor: 'u-meera', term: 4,
      sdgs: ['SDG 8'], tags: ['EdTech', 'Placement'],
      categoryMetadata: { problem: 'Feedback scattered over chat.', targetUsers: 'PGDM placement cell', techStackTags: ['React', 'Firebase'], platform: 'web', deploymentStatus: 'live', usesAiMl: false, personalDataHandled: true },
      verticalMetadata: { problemStatement: 'Lack of structured interview feedback.', noveltyClaim: 'Alumni rubric calibration.' },
    },
    {
      id: 'proj-sw-bba-pos', code: 'IIC-2026-SW-010',
      title: 'Hostel Canteen Pre-Order App',
      abstract: 'Break-time queue reduction app for campus cafeteria orders.',
      programmeId: 'prog-bba', coProgrammeIds: ['prog-bca'], departmentId: 'dept-mgmt', themeId: 'theme-digital',
      category: 'SOFTWARE', primaryVertical: 'STARTUP',
      status: 'IDEA', visibility: 'PRIVATE', ipHold: false, stalled: true,
      owner: 'u-kabir', mentor: 'u-meera', members: ['u-rohan'], term: 5,
      sdgs: ['SDG 9'], tags: ['Mobile', 'Campus'],
      categoryMetadata: { problem: 'Long canteen queues between lectures.', targetUsers: 'Hostel students', techStackTags: ['Flutter'], platform: 'mobile', deploymentStatus: 'none', usesAiMl: false, personalDataHandled: true },
      verticalMetadata: { stage: 'idea', businessModelSummary: 'INR 2 convenience fee per order.', targetMarket: 'Campus cafeterias' },
    },
    {
      id: 'proj-sw-policy-viz', code: 'IIC-2026-SW-011',
      title: 'Municipal Budget Explorer Dashboard',
      abstract: 'Interactive visual explorer translating municipal ward budget PDFs into citizen-friendly charts.',
      programmeId: 'prog-baeco', coProgrammeIds: ['prog-mca'], departmentId: 'dept-econ', themeId: 'theme-public',
      category: 'SOFTWARE', primaryVertical: 'RD',
      status: 'COMPLETED', visibility: 'PUBLIC_SHOWCASE', ipHold: false,
      owner: 'u-priya', mentor: 'u-meera', members: ['u-aarav'], term: 5,
      sdgs: ['SDG 11', 'SDG 16'], tags: ['CivicTech', 'OpenData'],
      categoryMetadata: { problem: 'Ward budgets locked inside scanned PDFs.', targetUsers: 'Citizens & researchers', techStackTags: ['TypeScript', 'Recharts'], platform: 'web', deploymentStatus: 'live', usesAiMl: false, personalDataHandled: false },
      verticalMetadata: { researchArea: 'Local Public Finance Transparency', principalInvestigator: 'Dr. Meera Iyer' },
    },
    {
      id: 'proj-sw-ipr-closed', code: 'IIC-2026-SW-012',
      title: 'LedgerVerify Audit Trail Utility',
      abstract: 'Tamper-evident CSV hash utility released under registered copyright.',
      programmeId: 'prog-mca', departmentId: 'dept-ca', themeId: 'theme-digital',
      category: 'SOFTWARE', primaryVertical: 'IPR',
      status: 'COMPLETED', visibility: 'PUBLIC_SHOWCASE', ipHold: false,
      owner: 'u-aarav', mentor: 'u-kavita', term: 3,
      sdgs: ['SDG 9'], tags: ['Security', 'Audit'],
      categoryMetadata: { problem: 'Manual spreadsheet tampering in audits.', targetUsers: 'Small finance teams', techStackTags: ['TypeScript', 'Crypto'], platform: 'desktop', deploymentStatus: 'live', usesAiMl: false, personalDataHandled: false },
      verticalMetadata: { protectionGoal: 'Copyright registered software utility.' },
    },
    {
      id: 'proj-hw-queue', code: 'IIC-2026-HW-013',
      title: 'Low-Cost E-Ink Counter Queue Token',
      abstract: 'Solar-assisted e-ink desk display and NFC token buzzer for small clinic reception desks.',
      programmeId: 'prog-bca', departmentId: 'dept-ca', themeId: 'theme-public',
      category: 'HARDWARE', primaryVertical: 'INNOVATION', secondaryVerticals: ['IPR'],
      status: 'PROTOTYPE', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-rohan', mentor: 'u-kavita', term: 5,
      sdgs: ['SDG 3', 'SDG 9'], tags: ['E-Ink', 'NFC'],
      categoryMetadata: {
        problem: 'Paper tokens create waste and confusion in clinics.',
        bom: [{ item: '2.9in E-Ink Display', quantity: 1, source: 'Vendor', approxCost: 900 }],
        prototypeStage: 'working prototype',
      },
      verticalMetadata: { problemStatement: 'Paper token waste in clinics.', noveltyClaim: 'Zero-wiring magnetic dock.' },
    },
    {
      id: 'proj-hw-solar-stall', code: 'IIC-2026-HW-014',
      title: 'Solar-Lit Street Vendor Cart Beacon',
      abstract: 'Compact detachable solar canopy lamp and UPI soundbox holder for evening hawkers.',
      programmeId: 'prog-pgdm', coProgrammeIds: ['prog-bca'], departmentId: 'dept-mgmt', themeId: 'theme-sustain',
      category: 'HARDWARE', primaryVertical: 'STARTUP', secondaryVerticals: ['IPR'],
      status: 'PROTOTYPE', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-ananya', mentor: 'u-meera', members: ['u-rohan'], term: 4,
      sdgs: ['SDG 7', 'SDG 8'], tags: ['Solar', 'Retail'],
      categoryMetadata: {
        problem: 'Evening vendors rely on noisy kerosene or rented lead batteries.',
        bom: [{ item: '6W Flexible Solar Panel', quantity: 1, source: 'Local Supplier', approxCost: 650 }],
        prototypeStage: 'tested',
      },
      verticalMetadata: { stage: 'validation', businessModelSummary: 'Rent-to-own weekly INR 60 plan.', targetMarket: 'Urban street vendors' },
    },
    {
      id: 'proj-hw-waste-bin', code: 'IIC-2026-HW-015',
      title: 'Smart Hostel Wet-Waste Weighing Bin',
      abstract: 'Load-cell enabled mess bin logging daily plate waste per meal slot.',
      programmeId: 'prog-bba', departmentId: 'dept-mgmt', themeId: 'theme-sustain',
      category: 'HARDWARE', primaryVertical: 'INNOVATION',
      status: 'BUILDING', visibility: 'INSTITUTE', ipHold: false,
      owner: 'u-kabir', mentor: 'u-meera', term: 5,
      sdgs: ['SDG 12'], tags: ['LoadCell', 'Hostel'],
      categoryMetadata: {
        problem: 'Unmeasured food waste in student hostels.',
        bom: [{ item: 'HX711 Load Cell Kit', quantity: 1, source: 'Lab', approxCost: 400 }],
        prototypeStage: 'breadboard',
      },
      verticalMetadata: { problemStatement: 'High daily food waste.', noveltyClaim: 'Visual nudge screen beside bin.' },
    },
    {
      id: 'proj-hw-air-badge', code: 'IIC-2026-HW-016',
      title: 'Wearable Classroom CO2 Alert Badge',
      abstract: 'Clip-on indicator reminding faculty to open ventilation when classroom CO2 exceeds 1000 ppm.',
      programmeId: 'prog-mca', departmentId: 'dept-ca', themeId: 'theme-sustain',
      category: 'HARDWARE', primaryVertical: 'IPR',
      status: 'PROTOTYPE', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-aarav', mentor: 'u-kavita', term: 3,
      sdgs: ['SDG 3', 'SDG 4'], tags: ['AirQuality', 'Sensor'],
      categoryMetadata: {
        problem: 'Stale indoor air drops afternoon lecture focus.',
        bom: [{ item: 'SCD41 CO2 Sensor', quantity: 1, source: 'Vendor', approxCost: 2200 }],
        prototypeStage: 'field-tested',
      },
      verticalMetadata: { protectionGoal: 'Pending patent filing for calibrated diffuser housing.' },
    },
    {
      id: 'proj-th-ev-adoption', code: 'IIC-2026-TH-017',
      title: 'Last-Mile EV Fleet Unit Economics Case Study',
      abstract: 'Comparative total-cost-of-ownership case study across 3 regional parcel operators.',
      programmeId: 'prog-pgdm', departmentId: 'dept-mgmt', themeId: 'theme-sustain',
      category: 'THESIS_WHITE_PAPER', primaryVertical: 'STARTUP',
      status: 'COMPLETED', visibility: 'PUBLIC_SHOWCASE', ipHold: false,
      owner: 'u-ananya', mentor: 'u-meera', term: 4,
      sdgs: ['SDG 11', 'SDG 13'], tags: ['CaseStudy', 'EV'],
      categoryMetadata: {
        title: 'Last-Mile EV Fleet Unit Economics Case Study',
        researchQuestion: 'At what daily utilization do electric 3-wheelers beat CNG on TCO?',
        workType: 'case study',
        methodology: 'Operator interviews and cashflow modeling.',
        abstract: 'Breaks even at 68 km/day under commercial charging tariffs.',
        keywords: ['EV', 'logistics', 'TCO'],
        supervisor: 'Dr. Meera Iyer',
        publicationStatus: 'none',
      },
      verticalMetadata: { stage: 'validation', businessModelSummary: 'Advisory playbook for fleet operators.', targetMarket: 'Regional parcel carriers' },
    },
    {
      id: 'proj-th-d2c-bba', code: 'IIC-2026-TH-018',
      title: 'Tier-2 D2C Packaging Trust Market Research',
      abstract: 'Survey of 600 shoppers examining regional-language labelling and trust cues.',
      programmeId: 'prog-bba', departmentId: 'dept-mgmt', themeId: 'theme-digital',
      category: 'THESIS_WHITE_PAPER', primaryVertical: 'INNOVATION',
      status: 'COMPLETED', visibility: 'INSTITUTE', ipHold: false,
      owner: 'u-kabir', mentor: 'u-meera', term: 5,
      sdgs: ['SDG 8'], tags: ['Marketing', 'Survey'],
      categoryMetadata: {
        title: 'Tier-2 D2C Packaging Trust Market Research',
        researchQuestion: 'Which vernacular packaging cues raise first-time purchase conversion?',
        workType: 'market research',
        methodology: 'A/B survey of 600 shoppers.',
        abstract: 'QR origin trace + vernacular ingredient list lifts trust score by 24%.',
        keywords: ['D2C', 'branding', 'tier-2'],
        supervisor: 'Dr. Meera Iyer',
        publicationStatus: 'none',
      },
      verticalMetadata: { problemStatement: 'Low trust in new D2C brands.', noveltyClaim: 'Vernacular packaging framework.' },
    },
    {
      id: 'proj-th-gig-baeco', code: 'IIC-2026-TH-019',
      title: 'Gig Worker Income Volatility Dissertation',
      abstract: 'Longitudinal earnings diary of app-based delivery partners in Pune.',
      programmeId: 'prog-baeco', departmentId: 'dept-econ', themeId: 'theme-public',
      category: 'THESIS_WHITE_PAPER', primaryVertical: 'RD',
      status: 'BUILDING', visibility: 'PRIVATE', ipHold: false, stalled: true,
      owner: 'u-priya', mentor: 'u-meera', term: 5,
      sdgs: ['SDG 8', 'SDG 10'], tags: ['Labour', 'Dissertation'],
      categoryMetadata: {
        title: 'Gig Worker Income Volatility Dissertation',
        researchQuestion: 'How do monsoon disruptions affect weekly disposable income of delivery workers?',
        workType: 'dissertation',
        methodology: '12-week earnings diary survey.',
        abstract: 'Quantifies rainfall income variance.',
        keywords: ['gig economy', 'volatility'],
        supervisor: 'Dr. Meera Iyer',
        publicationStatus: 'none',
      },
      verticalMetadata: { researchArea: 'Labour Economics', principalInvestigator: 'Dr. Meera Iyer' },
    },
    {
      id: 'proj-th-ai-mca', code: 'IIC-2026-TH-020',
      title: 'DPDP Readiness Playbook for Indian Colleges',
      abstract: 'Practical white paper mapping campus student-data workflows to DPDP Act 2023 obligations.',
      programmeId: 'prog-mca', coProgrammeIds: ['prog-bba'], departmentId: 'dept-ca', themeId: 'theme-public',
      category: 'THESIS_WHITE_PAPER', primaryVertical: 'IPR', secondaryVerticals: ['RD'],
      status: 'COMPLETED', visibility: 'PRIVATE', ipHold: true,
      owner: 'u-aarav', mentor: 'u-kavita', members: ['u-kabir'], term: 3,
      sdgs: ['SDG 16'], tags: ['Privacy', 'DPDP'],
      categoryMetadata: {
        title: 'DPDP Readiness Playbook for Indian Colleges',
        researchQuestion: 'How can small colleges operationalize verifiable guardian consent?',
        workType: 'white paper',
        methodology: 'Qualitative compliance audit across 4 campus offices.',
        abstract: 'Reference checklist for consent notices and retention schedules.',
        keywords: ['DPDP', 'privacy', 'education'],
        supervisor: 'Dr. Kavita Rao',
        similarityPct: 6,
        similarityReportFile: 'sim-dpdp-playbook.pdf',
        publicationStatus: 'none',
      },
      verticalMetadata: { protectionGoal: 'Copyright literary work registration for white paper.' },
    },
    {
      id: 'proj-th-capstone-bba', code: 'IIC-2026-TH-021',
      title: 'Handloom Cooperative Export Pricing Capstone',
      abstract: 'Export margin model and trade-fair positioning brief for cluster weavers.',
      programmeId: 'prog-bba', departmentId: 'dept-mgmt', themeId: 'theme-agri',
      category: 'THESIS_WHITE_PAPER', primaryVertical: 'STARTUP',
      status: 'IDEA', visibility: 'PRIVATE', ipHold: false,
      owner: 'u-minor', mentor: 'u-meera', term: 1,
      sdgs: ['SDG 8', 'SDG 5'], tags: ['Exports', 'Handloom'],
      categoryMetadata: {
        title: 'Handloom Cooperative Export Pricing Capstone',
        researchQuestion: 'Can direct cooperative pricing lift weaver take-home share?',
        workType: 'capstone',
        methodology: 'Value-chain margin decomposition.',
        abstract: 'Evaluates direct-to-boutique export pricing.',
        keywords: ['handloom', 'exports'],
        supervisor: 'Dr. Meera Iyer',
        publicationStatus: 'none',
      },
      verticalMetadata: { stage: 'idea', businessModelSummary: 'Export facilitation commission.', targetMarket: 'Boutique apparel buyers' },
    },
    {
      id: 'proj-sw-agri-price', code: 'IIC-2026-SW-022',
      title: 'Farmer Mandi Price SMS Alert Bot',
      abstract: 'Daily low-bandwidth price alert digest for onion and tomato growers.',
      programmeId: 'prog-bca', departmentId: 'dept-ca', themeId: 'theme-agri',
      category: 'SOFTWARE', primaryVertical: 'STARTUP', secondaryVerticals: ['INNOVATION'],
      status: 'PROTOTYPE', visibility: 'INSTITUTE', ipHold: false,
      owner: 'u-rohan', mentor: 'u-kavita', term: 5,
      sdgs: ['SDG 2'], tags: ['AgriTech', 'SMS'],
      categoryMetadata: { problem: 'Farmers sell blind to morning mandi rates.', targetUsers: 'Smallholder growers', techStackTags: ['Node.js', 'SQLite'], platform: 'API', deploymentStatus: 'demo', usesAiMl: false, personalDataHandled: false },
      verticalMetadata: { stage: 'validation', businessModelSummary: 'Cooperative annual license.', targetMarket: 'District FPOs' },
    },
  ];

  for (const def of projectDefs) {
    const project: Project = {
      id: def.id,
      instituteId: SEED_INSTITUTE_ID,
      createdAt: def.stalled ? oldIso : now,
      updatedAt: def.stalled ? oldIso : now,
      createdBy: def.owner,
      code: def.code,
      title: def.title,
      abstract: def.abstract,
      domain: def.tags[0] ?? def.category,
      themeId: def.themeId,
      sdgTags: def.sdgs,
      techTags: def.tags,
      programmeId: def.programmeId,
      coProgrammeIds: def.coProgrammeIds ?? [],
      departmentId: def.departmentId,
      category: def.category,
      categoryMetadata: def.categoryMetadata,
      primaryVertical: def.primaryVertical,
      secondaryVerticals: def.secondaryVerticals ?? [],
      verticalMetadata: def.verticalMetadata,
      academicYear: '2026-27',
      term: def.term ?? 1,
      status: def.status,
      visibility: def.ipHold ? 'PRIVATE' : def.visibility,
      ipHold: def.ipHold,
      ipHoldReleasedAt: def.id === 'proj-sw-ipr-closed' ? now : null,
      ipHoldReleaseNumber: def.id === 'proj-sw-ipr-closed' ? 'SW-2026-99104' : null,
      gitUrl: def.id === 'proj-vyaparpulse' ? 'https://github.com/campus-lab/vyaparpulse-private' : null,
      gitVisibility: def.id === 'proj-vyaparpulse' ? 'PRIVATE' : 'UNKNOWN',
      archived: false,
      archivedAt: null,
      lastActivityAt: def.stalled ? oldIso : now,
      stalled: Boolean(def.stalled),
      showcaseSnapshot:
        def.visibility === 'PUBLIC_SHOWCASE' && !def.ipHold
          ? {
              approvedAt: now,
              approvedBy: 'u-convener',
              title: def.title,
              abstract: def.abstract,
              themeId: def.themeId,
              themeName: themes.find((t) => t.id === def.themeId)?.name ?? 'Innovation',
              programmeId: def.programmeId,
              programmeName: programmes.find((p) => p.id === def.programmeId)?.name ?? def.programmeId,
              departmentName: departments.find((d) => d.id === def.departmentId)?.name ?? def.departmentId,
              category: def.category,
              primaryVertical: def.primaryVertical,
              verticals: [def.primaryVertical, ...(def.secondaryVerticals ?? [])],
              tags: [...def.sdgs, ...def.tags],
              approvedImages: [],
              teamDisplay: [
                {
                  userId: def.owner,
                  name: users.find((u) => u.id === def.owner)?.name ?? def.owner,
                  role: 'OWNER',
                  redactedMinor: users.find((u) => u.id === def.owner)?.dobBand === 'UNDER_18',
                  photoAllowed: users.find((u) => u.id === def.owner)?.dobBand !== 'UNDER_18',
                },
                ...(def.members ?? []).map((mid) => {
                  const u = users.find((x) => x.id === mid);
                  const isMinor = u?.dobBand === 'UNDER_18';
                  return {
                    userId: mid,
                    name: isMinor ? 'Team Member (Under 18)' : u?.name ?? mid,
                    role: 'CONTRIBUTOR' as const,
                    redactedMinor: Boolean(isMinor),
                    photoAllowed: !isMinor,
                  };
                }),
              ],
            }
          : null,
      deletedAt: null,
    };
    await repos.projects.insert(project);

    await repos.projectMembers.insert({
      id: `pm-${def.id}-owner`, instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: def.owner,
      projectId: def.id, userId: def.owner, projectRole: 'OWNER', isExternal: false, ownerApproved: true, mentorApproved: true, active: true, removedAt: null,
    });
    await repos.projectMembers.insert({
      id: `pm-${def.id}-mentor`, instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: def.owner,
      projectId: def.id, userId: def.mentor, projectRole: 'MENTOR', isExternal: false, ownerApproved: true, mentorApproved: true, active: true, removedAt: null,
    });
    for (const mid of def.members ?? []) {
      await repos.projectMembers.insert({
        id: `pm-${def.id}-${mid}`, instituteId: SEED_INSTITUTE_ID, createdAt: now, updatedAt: now, createdBy: def.owner,
        projectId: def.id, userId: mid, projectRole: 'CONTRIBUTOR', isExternal: false, ownerApproved: true, mentorApproved: true, active: true, removedAt: null,
      });
    }
  }

  // Seed startup milestones on VyaparPulse
  const startupTemplates = VERTICAL_MILESTONE_TEMPLATES.STARTUP;
  for (let i = 0; i < startupTemplates.length; i++) {
    const mt = startupTemplates[i];
    await repos.milestones.insert({
      id: `ms-vyaparpulse-${i + 1}`,
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: 'u-ananya',
      projectId: 'proj-vyaparpulse',
      title: mt.title,
      ownerId: i % 2 === 0 ? 'u-ananya' : 'u-aarav',
      dueDate: addCalendarOffset(todayIst, (i + 1) * 14, 'DAYS'),
      status: i === 0 ? 'COMPLETED' : i === 1 ? 'IN_PROGRESS' : 'PENDING',
      mentorReviewed: i === 0,
      reviewedBy: i === 0 ? 'u-meera' : null,
      reviewedAt: i === 0 ? now : null,
    });
  }

  // 12. IPR Requests spanning EVERY stage across all 3 categories
  // Includes BOTH PATENT (device) & COPYRIGHT (firmware) on proj-coldchain sharing IP Hold!
  const baseIdea = (type: IprRequest['type'], workKind: IprWorkKind, title: string, opts?: { isSw?: boolean; plannedDate?: string; plannedVenue?: string; hasEmbedded?: boolean }) => ({
    type,
    workKind,
    title,
    problem: 'Operational gap documented during campus pilot and stakeholder interviews.',
    existingSolutions: 'Manual logs or costly commercial units lacking regional calibration.',
    whatIsNew: 'Novel architecture tailored for regional institutional and SME workflows.',
    howItWorks: 'Validated prototype / manuscript documented with reproducible records.',
    developmentStage: 'PROTOTYPE' as const,
    fundingOrSponsor: 'College IIC Seed Support',
    ownershipDeclaration: 'Created under college programme; ownership policy reviewed.',
    collegeResourcesUsed: 'College Innovation Cell workspace and lab facilities',
    facultyGuideId: 'u-kavita',
    applicantTypeRequest: 'INSTITUTE' as const,
    priorPublicDisclosures: [],
    hasPriorDisclosure: Boolean(opts?.plannedDate),
    isSoftwareRelated: Boolean(opts?.isSw),
    softwareTechnicalProblem: opts?.isSw ? 'Latency and reconciliation drift on intermittent connectivity.' : undefined,
    softwareTechnicalEffect: opts?.isSw ? 'Cuts sync payload and latency under constrained bandwidth.' : undefined,
    hasEmbeddedSoftware: opts?.hasEmbedded,
    plannedPublicationDate: opts?.plannedDate,
    plannedPublicationVenue: opts?.plannedVenue,
  });

  const iprDefs: Array<{
    id: string; code: string; projectId: string; type: IprRequest['type']; workKind: IprWorkKind;
    stage: IprRequest['stage']; expertId: string | null; officialNumber?: string; filedOn?: string;
    templateId: string; disclosureFlagged?: boolean; flags?: IprRequest['routingScreeningFlags'];
    opts?: { isSw?: boolean; plannedDate?: string; plannedVenue?: string; hasEmbedded?: boolean };
  }> = [
    // DUAL IPR on proj-coldchain (HARDWARE): Patent for device + Copyright for firmware
    {
      id: 'ipr-hw-coldchain-pat', code: 'IIC-2026-PAT-201', projectId: 'proj-coldchain',
      type: 'PATENT', workKind: 'HARDWARE_DEVICE', stage: 'DRAFT1_SUBMITTED', expertId: 'u-expert-hw',
      templateId: 'tpl-pat-hw-d1-v1', flags: ['CONSIDER_DUAL_PATENT_AND_COPYRIGHT'],
      opts: { hasEmbedded: true },
    },
    {
      id: 'ipr-hw-coldchain-fw', code: 'IIC-2026-COP-202', projectId: 'proj-coldchain',
      type: 'COPYRIGHT', workKind: 'SOFTWARE_CODE', stage: 'IDEA_APPROVED', expertId: 'u-expert-sw',
      templateId: 'tpl-cop-sw-d1-v1',
      opts: { isSw: true },
    },
    // HARDWARE across remaining stages
    {
      id: 'ipr-hw-queue-d2', code: 'IIC-2026-PAT-203', projectId: 'proj-hw-queue',
      type: 'PATENT', workKind: 'HARDWARE_DEVICE', stage: 'DRAFT2_SUBMITTED', expertId: 'u-expert-hw',
      templateId: 'tpl-pat-hw-d2-v1',
    },
    {
      id: 'ipr-hw-solar-ready', code: 'IIC-2026-PAT-204', projectId: 'proj-hw-solar-stall',
      type: 'PATENT', workKind: 'HARDWARE_DEVICE', stage: 'FILING_READY', expertId: 'u-expert-hw',
      templateId: 'tpl-pat-hw-d2-v1',
    },
    {
      id: 'ipr-hw-air-filed', code: 'IIC-2026-PAT-205', projectId: 'proj-hw-air-badge',
      type: 'PATENT', workKind: 'HARDWARE_DEVICE', stage: 'FILED', expertId: 'u-expert-hw',
      officialNumber: '202621055110', filedOn: '2026-10-18', templateId: 'tpl-pat-hw-d2-v1',
    },
    // SOFTWARE across stages
    {
      id: 'ipr-sw-vyapar-idea', code: 'IIC-2026-COP-206', projectId: 'proj-vyaparpulse',
      type: 'COPYRIGHT', workKind: 'SOFTWARE_CODE', stage: 'DRAFT_IDEA', expertId: null,
      templateId: 'tpl-cop-sw-d1-v1', opts: { isSw: true },
    },
    {
      id: 'ipr-sw-kirana-d1', code: 'IIC-2026-COP-207', projectId: 'proj-sw-kirana',
      type: 'COPYRIGHT', workKind: 'SOFTWARE_CODE', stage: 'DRAFT1_SUBMITTED', expertId: 'u-expert-sw',
      templateId: 'tpl-cop-sw-d1-v1', opts: { isSw: true },
    },
    {
      id: 'ipr-sw-ledger-closed', code: 'IIC-2026-COP-208', projectId: 'proj-sw-ipr-closed',
      type: 'COPYRIGHT', workKind: 'SOFTWARE_CODE', stage: 'CLOSED', expertId: 'u-expert-sw',
      officialNumber: 'SW-2026-99104', filedOn: '2026-09-10', templateId: 'tpl-cop-sw-d2-v1', opts: { isSw: true },
    },
    // THESIS_WHITE_PAPER across stages (including planned publication disclosure warning!)
    {
      id: 'ipr-th-upi-idea', code: 'IIC-2026-COP-209', projectId: 'proj-upi-study',
      type: 'COPYRIGHT', workKind: 'LITERARY_WORK', stage: 'IDEA_SUBMITTED', expertId: null,
      templateId: 'tpl-cop-thesis-d1-v1', disclosureFlagged: true,
      flags: ['DISCLOSURE_RISK_PLANNED_PUBLICATION', 'NOT_ELIGIBLE_FOR_PATENT_LIKELY'],
      opts: { plannedDate: addCalendarOffset(todayIst, 20, 'DAYS'), plannedVenue: 'Indian Journal of Applied Economics' },
    },
    {
      id: 'ipr-th-dpdp-d2', code: 'IIC-2026-COP-210', projectId: 'proj-th-ai-mca',
      type: 'COPYRIGHT', workKind: 'LITERARY_WORK', stage: 'DRAFT2_SUBMITTED', expertId: 'u-expert-thesis',
      templateId: 'tpl-cop-thesis-d2-v1',
    },
  ];

  for (const d of iprDefs) {
    const project = await repos.projects.getById(d.projectId);
    if (!project) continue;
    const req: IprRequest = {
      id: d.id,
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: project.createdBy,
      code: d.code,
      projectId: d.projectId,
      programmeId: project.programmeId,
      departmentId: project.departmentId,
      themeId: project.themeId,
      category: project.category,
      type: d.type,
      route: d.type,
      workKind: d.workKind,
      routingRecommendation: project.category === 'HARDWARE' ? 'PATENT' : 'COPYRIGHT',
      routingScreeningFlags: d.flags ?? [],
      routingOverrideReason:
        d.id === 'ipr-hw-coldchain-fw'
          ? 'Dual filing: separate copyright request specifically for embedded firmware source code.'
          : null,
      publicationDisclosureOverrideReason: null,
      triageOutcome: d.stage === 'DRAFT_IDEA' || d.stage === 'IDEA_SUBMITTED' ? null : d.type,
      stage: d.stage,
      status: d.stage === 'CLOSED' ? 'CLOSED' : 'OPEN',
      applicantType: 'INSTITUTE',
      templateVersionId: d.templateId,
      expertId: d.expertId,
      expertMatchWarning: null,
      officialNumber: d.officialNumber ?? null,
      filedOn: d.filedOn ?? null,
      postFilingStatus: d.stage === 'CLOSED' ? 'REGISTERED' : d.stage === 'FILED' ? 'FILED' : null,
      holdReason: null,
      ipHoldReleasedIndividually: d.stage === 'CLOSED',
      ipHoldReleaseNumber: d.officialNumber ?? null,
      ideaForm: baseIdea(d.type, d.workKind, project.title, d.opts),
      disclosureFlagged: Boolean(d.disclosureFlagged),
      priorArt:
        d.stage === 'DRAFT2_SUBMITTED' || d.stage === 'FILING_READY' || d.stage === 'FILED'
          ? {
              queries: ['cold chain sensor valve', 'solar beacon street vendor'],
              sourcesSearched: ['InPASS', 'Google Patents', 'Espacenet'],
              searchedOn: '2026-11-15',
              findings: 'No identical prior art found matching the combined dual-threshold enclosure design.',
              externalLinks: ['https://iprsearch.ipindia.gov.in'],
            }
          : null,
      draft2ExpertApproved: d.stage === 'FILING_READY' || d.stage === 'FILED' || d.stage === 'CLOSED',
      draft2CoordinatorApproved: d.stage === 'FILING_READY' || d.stage === 'FILED' || d.stage === 'CLOSED',
      dossierHash: d.stage === 'FILING_READY' ? await sha256String(`dossier:${d.code}`) : null,
      dossierGeneratedAt: d.stage === 'FILING_READY' ? now : null,
      dossierHtml: null,
    };
    await repos.iprRequests.insert(req);

    if (d.expertId) {
      await repos.grants.insert({
        id: `grant-${d.id}-expert`,
        instituteId: SEED_INSTITUTE_ID,
        createdAt: now,
        updatedAt: now,
        createdBy: 'u-ipr-coord',
        granteeId: d.expertId,
        resourceType: 'IPR_REQUEST',
        resourceId: d.id,
        permission: 'ipr.review',
        expiresAt: addCalendarOffset(todayIst, 60, 'DAYS') + 'T23:59:59.000Z',
        grantedBy: 'u-ipr-coord',
        reason: `Assigned category-matched IP expert for ${d.code}`,
        isBreakGlass: false,
      });
    }

    await repos.iprInventors.insert({
      id: `inv-${d.id}-owner`,
      instituteId: SEED_INSTITUTE_ID,
      createdAt: now,
      updatedAt: now,
      createdBy: project.createdBy,
      requestId: d.id,
      userId: project.createdBy,
      externalName: null,
      externalEmail: null,
      contribution: 'Lead inventor / author (60%)',
      confirmedAt: d.stage === 'FILING_READY' || d.stage === 'FILED' || d.stage === 'CLOSED' ? now : null,
      confirmedHash: d.stage === 'FILING_READY' || d.stage === 'FILED' || d.stage === 'CLOSED' ? await sha256String(`conf:${d.id}`) : null,
      signatureMethod: 'IN_APP_HASH',
    });

    if (d.id === 'ipr-hw-coldchain-pat') {
      const content1 = {
        title: 'Cold-Chain Crate Sensor With Dual-Threshold Valve',
        field: 'Agricultural cold-chain monitoring hardware.',
        background: 'Conventional coin-cell loggers drain quickly under refrigeration.',
        objects: 'Extend unattended transit logging beyond 90 days.',
        summary: 'Insulated ABS pod with precision humidity/temp sensors and low-power BLE.',
        drawings_brief: 'Fig. 1 shows exploded view of sensor pod (10).',
        detailed_description: 'Referring to Fig. 1, sensor board (12) mounts inside gasket (14).',
        figures: 'Fig. 1 uploaded',
        ownership: 'Campus IoT Lab used; institutional policy reviewed.',
      };
      await repos.iprDrafts.insert({
        id: 'draft-coldchain-d1-v1',
        instituteId: SEED_INSTITUTE_ID,
        createdAt: now,
        updatedAt: now,
        createdBy: 'u-aarav',
        requestId: d.id,
        projectId: d.projectId,
        draftNo: 1,
        versionNo: 1,
        templateVersionId: 'tpl-pat-hw-d1-v1',
        contentJson: content1,
        figures: [{ figureNo: 1, fileId: 'fig-cc-1', caption: 'Exploded pod view', sha256: await sha256String('fig-cc-1') }],
        contentHash: await sha256String(JSON.stringify(content1)),
        submittedAt: now,
        locked: true,
        optimisticVersion: 1,
        lastValidation: null,
      });
    }
  }

  // 13. Pending Approvals Queue (includes Thesis showcase warning sample)
  await repos.approvals.insert({
    id: 'app-showcase-thesis-warn',
    instituteId: SEED_INSTITUTE_ID,
    createdAt: now,
    updatedAt: now,
    createdBy: 'u-priya',
    type: 'SHOWCASE',
    subjectId: 'proj-upi-study',
    projectId: 'proj-upi-study',
    programmeId: 'prog-baeco',
    verticalId: 'RD',
    category: 'THESIS_WHITE_PAPER',
    departmentId: 'dept-econ',
    themeId: 'theme-digital',
    title: 'Public showcase request: UPI Micro-Credit Adoption Study',
    description: 'Publish allow-listed thesis abstract and findings.',
    warning:
      'Thesis disclosure warning: publicationStatus is "submitted" while an IPR request exists. Confirm publication timing and novelty before approving public showcase.',
    requestedBy: 'u-priya',
    approverRole: 'INNOVATION_HEAD',
    status: 'PENDING',
    comment: null,
    decidedBy: null,
    decidedAt: null,
    payload: { projectId: 'proj-upi-study', targetVisibility: 'PUBLIC_SHOWCASE' },
  });
  await repos.approvals.insert({
    id: 'app-ip-release-1',
    instituteId: SEED_INSTITUTE_ID,
    createdAt: now,
    updatedAt: now,
    createdBy: 'u-aarav',
    type: 'IP_RELEASE',
    subjectId: 'proj-hw-air-badge',
    projectId: 'proj-hw-air-badge',
    programmeId: 'prog-mca',
    verticalId: 'IPR',
    category: 'HARDWARE',
    departmentId: 'dept-ca',
    themeId: 'theme-sustain',
    title: 'IP Hold release: Wearable Classroom CO2 Alert Badge',
    description: 'Official provisional number 202621055110 filed; request hold release.',
    requestedBy: 'u-aarav',
    approverRole: 'IPR_COORDINATOR',
    status: 'PENDING',
    comment: null,
    decidedBy: null,
    decidedAt: null,
    payload: { projectId: 'proj-hw-air-badge', officialNumber: '202621055110' },
  });

  // 14. Sample verifiable SHA-256 audit chain
  await audit.record({
    instituteId: SEED_INSTITUTE_ID,
    actorId: 'u-super',
    actorName: 'Karan Malhotra',
    actorRole: 'SUPER_ADMIN',
    action: 'INITIALIZED_INSTITUTE_SEED',
    recordType: 'INSTITUTE',
    recordId: SEED_INSTITUTE_ID,
    ip: '127.0.0.1',
    after: { programmes: 5, verticals: 4, projects: projectDefs.length },
  });
  await audit.record({
    instituteId: SEED_INSTITUTE_ID,
    actorId: 'u-aarav',
    actorName: 'Aarav Mehta',
    actorRole: 'STUDENT_OWNER',
    action: 'STARTED_IPR_REQUEST_AND_IP_HOLD',
    recordType: 'IPR_REQUEST',
    recordId: 'ipr-hw-coldchain-pat',
    ip: '10.14.2.19',
    after: { projectId: 'proj-coldchain', programmeId: 'prog-mca', category: 'HARDWARE', route: 'PATENT', ipHold: true, visibility: 'PRIVATE' },
  });
  await audit.record({
    instituteId: SEED_INSTITUTE_ID,
    actorId: 'u-ipr-coord',
    actorName: 'Dr. Neha Verma',
    actorRole: 'IPR_COORDINATOR',
    action: 'ASSIGNED_EXPERT_GRANT',
    recordType: 'GRANT',
    recordId: 'grant-ipr-hw-coldchain-pat-expert',
    ip: '10.14.1.8',
    after: { granteeId: 'u-expert-hw', requestId: 'ipr-hw-coldchain-pat', permission: 'ipr.review' },
  });

  // 15. Repo Monitoring (§15) & Project Understanding demo seed
  await seedMonitoringAndUnderstanding(SEED_INSTITUTE_ID, repos, clock, gitProvider, understanding);
}
