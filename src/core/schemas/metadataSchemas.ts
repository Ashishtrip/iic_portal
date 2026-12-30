// Config-driven category and vertical metadata schemas, vertical milestone templates,
// and per-category file allow-lists. Stored as editable data records in repositories.

import {
  MetadataFieldSchema,
  MetadataSchema,
  ProjectCategory,
  VerticalCode,
} from '../types';

export const CATEGORY_FILE_ALLOWLIST_EXTENSIONS: Record<ProjectCategory, string[]> = {
  SOFTWARE: [
    'pdf', 'docx', 'pptx', 'xlsx', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg',
    'zip', 'csv', 'txt', 'md', 'json', 'yaml', 'yml', 'sql',
  ],
  HARDWARE: [
    'pdf', 'docx', 'pptx', 'xlsx', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg',
    // Design & firmware archives (still scanned by magic bytes; executables rejected)
    'zip', 'tar', 'gz', '7z', 'csv', 'txt', 'md',
    'stl', 'step', 'stp', 'iges', 'igs', 'obj', 'dxf', 'dwg', 'kicad_pcb', 'kicad_sch', 'sch', 'brd', 'gerber', 'gbr', 'bin', 'hex',
  ],
  THESIS_WHITE_PAPER: [
    'pdf', 'docx', 'pptx', 'xlsx', 'png', 'jpg', 'jpeg', 'gif', 'webp',
    'zip', 'csv', 'txt', 'md', 'bib', 'ris', 'tex',
  ],
};

export const VERTICAL_MILESTONE_TEMPLATES: Record<
  VerticalCode,
  Array<{ title: string; order: number; description: string }>
> = {
  STARTUP: [
    { title: 'Customer discovery', order: 1, description: 'Conduct user interviews and validate problem statements.' },
    { title: 'Prototype or MVP', order: 2, description: 'Build testable minimum viable product or service blueprint.' },
    { title: 'Pilot', order: 3, description: 'Run controlled pilot with target users or partner customers.' },
    { title: 'Pitch', order: 4, description: 'Prepare investor/incubation pitch deck and demo.' },
  ],
  INNOVATION: [
    { title: 'Ideation', order: 1, description: 'Define problem statement, SDG alignment, and novelty claim.' },
    { title: 'Prototype', order: 2, description: 'Build initial concept or working prototype.' },
    { title: 'User test', order: 3, description: 'Collect structured feedback from target stakeholders.' },
    { title: 'Showcase', order: 4, description: 'Submit to college innovation showcase or competition.' },
  ],
  IPR: [
    { title: 'Disclosure & routing', order: 1, description: 'Submit invention/work disclosure and confirm filing route.' },
    { title: 'Draft 1 submission', order: 2, description: 'Prepare initial draft using template guidance.' },
    { title: 'Draft 2 & confirmations', order: 3, description: 'Address reviewer notes and collect author/inventor confirmations.' },
    { title: 'Filing-ready dossier', order: 4, description: 'Generate final dossier, file externally, and record official number.' },
  ],
  RD: [
    { title: 'Literature review', order: 1, description: 'Synthesize existing research, theory, or policy context.' },
    { title: 'Data collection', order: 2, description: 'Gather primary/secondary datasets with ethics & consent notes.' },
    { title: 'Analysis', order: 3, description: 'Perform quantitative, qualitative, or economic analysis.' },
    { title: 'Draft', order: 4, description: 'Complete full manuscript, white paper, or technical report.' },
    { title: 'Review', order: 5, description: 'Supervisor review and similarity/originality check.' },
    { title: 'Submission', order: 6, description: 'Submit to target journal, conference, or repository.' },
  ],
};

export function createStarterMetadataSchemas(
  instituteId: string,
  nowIso: string,
  createdBy = 'system'
): MetadataSchema[] {
  const base = { instituteId, createdAt: nowIso, updatedAt: nowIso, createdBy, version: 1, active: true };

  return [
    {
      ...base,
      id: 'schema-cat-software-v1',
      targetType: 'CATEGORY',
      targetCode: 'SOFTWARE',
      title: 'Software Project Metadata',
      description: 'Required and advisory fields for software, mobile, API, embedded, and data/ML projects.',
      allowedFileExtensions: CATEGORY_FILE_ALLOWLIST_EXTENSIONS.SOFTWARE,
      fields: [
        { key: 'problem', label: 'Problem Statement', type: 'TEXTAREA', required: true },
        { key: 'targetUsers', label: 'Target Users', type: 'TEXT', required: true },
        { key: 'techStackTags', label: 'Tech Stack Tags', type: 'TAGS', required: true },
        {
          key: 'platform',
          label: 'Platform',
          type: 'SELECT',
          required: true,
          options: ['web', 'mobile', 'desktop', 'embedded', 'API', 'data/ML'],
        },
        { key: 'repositoryUrl', label: 'Repository URL (link only)', type: 'URL', required: false },
        { key: 'licenceIntended', label: 'Licence Intended', type: 'TEXT', required: false },
        {
          key: 'deploymentStatus',
          label: 'Deployment Status',
          type: 'SELECT',
          required: true,
          options: ['none', 'demo', 'live'],
        },
        { key: 'datasetSourcesAndLicences', label: 'Dataset Sources & Licences', type: 'TEXTAREA', required: false },
        { key: 'thirdPartyComponents', label: 'Third-party / Open-source Components', type: 'TEXTAREA', required: false },
        { key: 'usesAiMl', label: 'Uses AI / ML', type: 'BOOLEAN', required: true },
        {
          key: 'aiMlDetails',
          label: 'AI / ML Model & Data Details',
          type: 'TEXTAREA',
          required: false,
          dependsOn: { key: 'usesAiMl', equals: true },
        },
        {
          key: 'personalDataHandled',
          label: 'Personal Data Handled',
          type: 'BOOLEAN',
          required: true,
          note: 'If Yes, DPDP Act 2023 notice, consent, and minimization obligations apply.',
        },
        { key: 'demoLink', label: 'Demo Link', type: 'URL', required: false },
        { key: 'readmeFile', label: 'README File Reference', type: 'FILE_REF', required: false },
      ],
    },
    {
      ...base,
      id: 'schema-cat-hardware-v1',
      targetType: 'CATEGORY',
      targetCode: 'HARDWARE',
      title: 'Hardware Project Metadata',
      description: 'Fields for physical devices, IoT, electronics, and embedded hardware projects.',
      allowedFileExtensions: CATEGORY_FILE_ALLOWLIST_EXTENSIONS.HARDWARE,
      fields: [
        { key: 'problem', label: 'Problem Statement', type: 'TEXTAREA', required: true },
        {
          key: 'bom',
          label: 'Components & Bill of Materials (BOM)',
          type: 'TABLE',
          required: true,
          tableColumns: [
            { key: 'item', label: 'Item', type: 'TEXT' },
            { key: 'quantity', label: 'Quantity', type: 'NUMBER' },
            { key: 'source', label: 'Source', type: 'TEXT' },
            { key: 'approxCost', label: 'Approx Cost (INR)', type: 'NUMBER' },
          ],
        },
        {
          key: 'prototypeStage',
          label: 'Prototype Stage',
          type: 'SELECT',
          required: true,
          options: ['concept', 'breadboard', 'working prototype', 'tested', 'field-tested'],
        },
        { key: 'trl', label: 'Technology Readiness Level (TRL 1–9)', type: 'NUMBER', required: false, min: 1, max: 9 },
        { key: 'designFiles', label: 'Design Files (schematics, CAD, firmware archive)', type: 'FILE_REF', required: false },
        { key: 'safetyOrRegulatoryNotes', label: 'Safety or Regulatory Notes', type: 'TEXTAREA', required: false },
        { key: 'testResults', label: 'Test Results', type: 'TEXTAREA', required: false },
        { key: 'estimatedBuildCost', label: 'Estimated Build Cost (INR)', type: 'NUMBER', required: false, min: 0 },
        {
          key: 'labOrFacilityUsed',
          label: 'Lab or Facility Used',
          type: 'TEXT',
          required: false,
          note: 'Feeds the IPR ownership declaration.',
        },
      ],
    },
    {
      ...base,
      id: 'schema-cat-thesis-v1',
      targetType: 'CATEGORY',
      targetCode: 'THESIS_WHITE_PAPER',
      title: 'Thesis / White Paper Metadata',
      description: 'Fields for dissertations, capstones, white papers, case studies, market research, policy briefs, and economic analysis.',
      allowedFileExtensions: CATEGORY_FILE_ALLOWLIST_EXTENSIONS.THESIS_WHITE_PAPER,
      fields: [
        { key: 'title', label: 'Manuscript Title', type: 'TEXT', required: true },
        { key: 'researchQuestion', label: 'Research Question or Business Problem', type: 'TEXTAREA', required: true },
        {
          key: 'workType',
          label: 'Work Type',
          type: 'SELECT',
          required: true,
          options: [
            'dissertation',
            'capstone',
            'white paper',
            'case study',
            'market research',
            'policy brief',
            'economic analysis',
          ],
        },
        { key: 'methodology', label: 'Methodology', type: 'TEXTAREA', required: true },
        { key: 'abstract', label: 'Abstract', type: 'TEXTAREA', required: true, maxWords: 300 },
        { key: 'keywords', label: 'Keywords', type: 'TAGS', required: true },
        { key: 'supervisor', label: 'Supervisor / Faculty Guide', type: 'TEXT', required: true },
        { key: 'dataSourcesAndEthics', label: 'Data Sources & Ethics/Consent Notes', type: 'TEXTAREA', required: false },
        { key: 'referencesFile', label: 'References File', type: 'FILE_REF', required: false },
        {
          key: 'similarityPct',
          label: 'Similarity / Plagiarism Percentage (manual)',
          type: 'NUMBER',
          required: false,
          min: 0,
          max: 100,
          note: 'No automated checker integration in v1. Enter result from college-approved checker.',
        },
        { key: 'similarityReportFile', label: 'Similarity Report File', type: 'FILE_REF', required: false },
        { key: 'targetVenue', label: 'Target Venue (journal / conference / publisher)', type: 'TEXT', required: false },
        {
          key: 'publicationStatus',
          label: 'Publication Status',
          type: 'SELECT',
          required: true,
          options: ['none', 'submitted', 'accepted', 'published'],
        },
        { key: 'publicationDate', label: 'Publication / Planned Publication Date', type: 'DATE', required: false },
      ],
    },
    {
      ...base,
      id: 'schema-vert-startup-v1',
      targetType: 'VERTICAL',
      targetCode: 'STARTUP',
      title: 'Startup Vertical Metadata',
      description: 'Venture-stage tracking fields for student and cross-programme startups.',
      fields: [
        {
          key: 'stage',
          label: 'Venture Stage',
          type: 'SELECT',
          required: true,
          options: ['idea', 'validation', 'MVP', 'pilot customers', 'revenue'],
        },
        { key: 'businessModelSummary', label: 'Business Model Summary', type: 'TEXTAREA', required: true },
        { key: 'targetMarket', label: 'Target Market', type: 'TEXT', required: true },
        { key: 'teamRoles', label: 'Team Roles', type: 'TEXTAREA', required: false },
        { key: 'fundingSoughtOrReceived', label: 'Funding Sought / Received', type: 'TEXT', required: false },
        { key: 'incubationOrMentorSupport', label: 'Incubation or Mentor Support', type: 'TEXT', required: false },
        {
          key: 'registrationStatus',
          label: 'Registration Status (free text)',
          type: 'TEXT',
          required: false,
          note: 'Free text only; no legal assumptions.',
        },
      ],
    },
    {
      ...base,
      id: 'schema-vert-innovation-v1',
      targetType: 'VERTICAL',
      targetCode: 'INNOVATION',
      title: 'Innovation Vertical Metadata',
      description: 'Problem, SDG, novelty, and competition showcase fields.',
      fields: [
        { key: 'problemStatement', label: 'Problem Statement', type: 'TEXTAREA', required: true },
        { key: 'sdgTags', label: 'SDG Tags', type: 'TAGS', required: false },
        { key: 'noveltyClaim', label: 'Novelty Claim', type: 'TEXTAREA', required: true },
        { key: 'prototypeLink', label: 'Prototype Link', type: 'URL', required: false },
        {
          key: 'showcaseEntries',
          label: 'Showcase / Competition Entries',
          type: 'TABLE',
          required: false,
          tableColumns: [
            { key: 'name', label: 'Name', type: 'TEXT' },
            { key: 'date', label: 'Date', type: 'TEXT' },
            { key: 'result', label: 'Result', type: 'TEXT' },
          ],
        },
      ],
    },
    {
      ...base,
      id: 'schema-vert-ipr-v1',
      targetType: 'VERTICAL',
      targetCode: 'IPR',
      title: 'IPR Vertical Metadata',
      description: 'Projects whose primary aim is IP protection. Linked IPR requests are displayed automatically.',
      fields: [
        { key: 'protectionGoal', label: 'Protection Goal / Commercial Intent', type: 'TEXTAREA', required: false },
      ],
    },
    {
      ...base,
      id: 'schema-vert-rd-v1',
      targetType: 'VERTICAL',
      targetCode: 'RD',
      title: 'R&D Vertical Metadata',
      description: 'Faculty-led or student research & development metadata.',
      fields: [
        { key: 'researchArea', label: 'Research Area', type: 'TEXT', required: true },
        { key: 'principalInvestigator', label: 'Principal Investigator (Faculty)', type: 'TEXT', required: true },
        { key: 'fundingAgencyAndAmount', label: 'Funding Agency and Amount', type: 'TEXT', required: false },
        { key: 'researchOutputs', label: 'Research Outputs (papers, white papers, datasets)', type: 'TAGS', required: false },
        { key: 'ethicsNotes', label: 'Ethics Notes', type: 'TEXTAREA', required: false },
      ],
    },
  ];
}

export interface MetadataValidationIssue {
  field: string;
  message: string;
}

export function validateMetadataAgainstSchema(
  schema: MetadataSchema,
  data: Record<string, unknown>,
  options?: { enforceRequired?: boolean }
): MetadataValidationIssue[] {
  const issues: MetadataValidationIssue[] = [];
  const enforceRequired = options?.enforceRequired ?? true;

  for (const field of schema.fields) {
    if (!shouldCheckField(field, data)) continue;
    const value = data[field.key];
    const empty =
      value === undefined ||
      value === null ||
      (typeof value === 'string' && value.trim().length === 0) ||
      (Array.isArray(value) && value.length === 0);

    if (enforceRequired && field.required && empty) {
      issues.push({ field: field.key, message: `${field.label} is required for ${schema.targetCode}.` });
      continue;
    }

    if (empty) continue;

    if (field.type === 'SELECT' && field.options && field.options.length > 0) {
      if (typeof value !== 'string' || !field.options.includes(value)) {
        issues.push({
          field: field.key,
          message: `${field.label} must be one of: ${field.options.join(', ')}.`,
        });
      }
    }

    if (field.type === 'BOOLEAN' && typeof value !== 'boolean') {
      issues.push({ field: field.key, message: `${field.label} must be true or false.` });
    }

    if (field.type === 'NUMBER') {
      const num = Number(value);
      if (Number.isNaN(num)) {
        issues.push({ field: field.key, message: `${field.label} must be a valid number.` });
      } else {
        if (field.min !== undefined && num < field.min) {
          issues.push({ field: field.key, message: `${field.label} must be at least ${field.min}.` });
        }
        if (field.max !== undefined && num > field.max) {
          issues.push({ field: field.key, message: `${field.label} must be at most ${field.max}.` });
        }
      }
    }

    if (field.maxWords && typeof value === 'string') {
      const words = value.trim().split(/\s+/).filter(Boolean).length;
      if (words > field.maxWords) {
        issues.push({
          field: field.key,
          message: `${field.label} exceeds ${field.maxWords} words (${words} words).`,
        });
      }
    }

    if (field.type === 'TABLE' && field.key === 'bom') {
      if (!Array.isArray(value) || value.length === 0) {
        issues.push({ field: field.key, message: 'Bill of Materials (BOM) must contain at least one row.' });
      } else {
        for (let i = 0; i < value.length; i++) {
          const row = value[i] as Record<string, unknown>;
          if (!row || typeof row.item !== 'string' || !row.item.trim()) {
            issues.push({ field: field.key, message: `BOM row ${i + 1} is missing item name.` });
          }
        }
      }
    }

    if (field.type === 'TAGS' && !Array.isArray(value)) {
      issues.push({ field: field.key, message: `${field.label} must be an array of tags.` });
    }
  }

  return issues;
}

function shouldCheckField(field: MetadataFieldSchema, data: Record<string, unknown>): boolean {
  if (!field.dependsOn) return true;
  return data[field.dependsOn.key] === field.dependsOn.equals;
}
