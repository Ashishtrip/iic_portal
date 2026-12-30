// Module B: Config-driven IPR Routing Engine (decision support ONLY, never legal advice).
// Reads IprRoutingRule rows from repository data, recommends a route at idea stage,
// and surfaces screening cross-checks for the student and IPR Coordinator.

import { RepositoryBundle } from '../../repositories/interfaces';
import {
  IdeaFormData,
  IprRoutingRule,
  IprType,
  IprWorkKind,
  ProjectCategory,
  RoutingScreeningFlag,
} from '../../types';

export interface RoutingEvaluationResult {
  category: ProjectCategory;
  recommendedRoute: IprType;
  recommendedWorkKind: IprWorkKind;
  ruleId: string | null;
  title: string;
  notesShownToStudent: string;
  considerAlso: string[];
  screeningFlags: RoutingScreeningFlag[];
  screeningMessages: string[];
  needsLegalReview: boolean;
  lastVerifiedOn: string;
  disclaimer: string;
}

export function createStarterRoutingRules(
  instituteId: string,
  nowIso: string,
  lastVerifiedOn = '2026-11-19',
  createdBy = 'system'
): IprRoutingRule[] {
  const base = {
    instituteId,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy,
    needsLegalReview: true,
    lastVerifiedOn,
    active: true,
  };

  return [
    {
      ...base,
      id: 'route-rule-software',
      category: 'SOFTWARE',
      defaultRoute: 'COPYRIGHT',
      defaultWorkKind: 'SOFTWARE_CODE',
      title: 'Software / Computer Program Default Routing',
      notesShownToStudent:
        'Patent only if the idea solves a technical problem with a technical effect; pure algorithms and computer programs "as such" are excluded under the Patents Act (s.3(k)); source-code deposit for copyright must follow the deposit rule (first and last 10 pages, or whole code if under 20 pages, no redaction as researched).',
      considerAlso: ['PATENT_IF_TECHNICAL_EFFECT', 'TRADE_SECRET'],
      sourceNote: 'Starter college rule based on secondary summaries (s.3(k), Rule 70(5)); confirm with IP counsel.',
    },
    {
      ...base,
      id: 'route-rule-hardware',
      category: 'HARDWARE',
      defaultRoute: 'PATENT',
      defaultWorkKind: 'HARDWARE_DEVICE',
      title: 'Hardware / Physical Device Default Routing',
      notesShownToStudent:
        'Screen for Patent first (needs novelty, inventive step, and industrial applicability; do prior-art search; avoid public demos, reports, papers, or competitions before filing because India has no general grace period — only narrow s.31 cases). Also consider design registration or trade secret (design and trademark are out of scope for v1, template engine supports adding them later).',
      considerAlso: ['DESIGN_FUTURE', 'TRADE_SECRET', 'COPYRIGHT_FOR_EMBEDDED_FIRMWARE'],
      sourceNote: 'Starter college rule based on secondary summaries (Patents Act s.31); confirm with IP counsel.',
    },
    {
      ...base,
      id: 'route-rule-thesis',
      category: 'THESIS_WHITE_PAPER',
      defaultRoute: 'COPYRIGHT',
      defaultWorkKind: 'LITERARY_WORK',
      title: 'Thesis / White Paper / Research Default Routing',
      notesShownToStudent:
        'Copyright protects the expression, not the idea. A patent is unlikely for business or economic analysis; business methods are excluded under s.3(k) (confirm with counsel). Mark publication timing and any journal or conference agreements that may transfer rights.',
      considerAlso: ['PUBLISHER_AGREEMENT_REVIEW'],
      sourceNote: 'Starter college rule based on secondary summaries (s.3(k), literary works); confirm with IP counsel.',
    },
  ];
}

export class RoutingEngine {
  constructor(private readonly repos: RepositoryBundle) {}

  async listRules(instituteId: string): Promise<IprRoutingRule[]> {
    const all = await this.repos.iprRoutingRules.list();
    return all.filter((r) => r.instituteId === instituteId && r.active);
  }

  async evaluateIdeaRouting(params: {
    instituteId: string;
    category: ProjectCategory;
    ideaForm?: Partial<IdeaFormData>;
    categoryMetadata?: Record<string, unknown>;
  }): Promise<RoutingEvaluationResult> {
    const rules = await this.listRules(params.instituteId);
    const rule = rules.find((r) => r.category === params.category) ?? null;

    const screeningFlags: RoutingScreeningFlag[] = [];
    const screeningMessages: string[] = [];

    const textCombined = [
      params.ideaForm?.title ?? '',
      params.ideaForm?.problem ?? '',
      params.ideaForm?.whatIsNew ?? '',
      params.ideaForm?.softwareTechnicalEffect ?? '',
    ]
      .join(' ')
      .toLowerCase();

    // Cross-check 1: Business-model or process ideas with no technical effect
    const looksLikeBusinessModel =
      params.ideaForm?.isBusinessMethodOrProcess === true ||
      /(business model|marketing strategy|pricing model|process improvement|economic analysis|supply chain policy|workflow template)/.test(
        textCombined
      );
    const hasTechnicalEffect = Boolean(params.ideaForm?.softwareTechnicalEffect?.trim());

    if (looksLikeBusinessModel && !hasTechnicalEffect) {
      screeningFlags.push('NOT_ELIGIBLE_FOR_PATENT_LIKELY');
      screeningMessages.push(
        'NOT_ELIGIBLE_FOR_PATENT_LIKELY: Business-model or process ideas without a technical effect are generally excluded from patents under s.3(k). Consider copyright for documents/templates, trade secret, or trademark (future v1.1+).'
      );
    }

    // Cross-check 2: Hardware + embedded software -> dual IPR request suggestion
    const hasEmbedded =
      params.category === 'HARDWARE' &&
      (params.ideaForm?.hasEmbeddedSoftware === true ||
        /(firmware|embedded|microcontroller|esp32|arduino|software|app|code)/.test(textCombined));
    if (hasEmbedded) {
      screeningFlags.push('CONSIDER_DUAL_PATENT_AND_COPYRIGHT');
      screeningMessages.push(
        'Hardware + embedded software detected: You may submit TWO IPR requests on this project — a PATENT request for the device (HARDWARE_DEVICE) and a COPYRIGHT request for the firmware/software (SOFTWARE_CODE). Both share the project and its IP Hold.'
      );
    }

    // Cross-check 3: Thesis / project with planned publication date & venue
    const plannedDate =
      params.ideaForm?.plannedPublicationDate ||
      (typeof params.categoryMetadata?.publicationDate === 'string'
        ? params.categoryMetadata.publicationDate
        : '');
    const plannedVenue =
      params.ideaForm?.plannedPublicationVenue ||
      (typeof params.categoryMetadata?.targetVenue === 'string'
        ? params.categoryMetadata.targetVenue
        : '');
    if (params.category === 'THESIS_WHITE_PAPER' && (plannedDate || plannedVenue)) {
      screeningFlags.push('DISCLOSURE_RISK_PLANNED_PUBLICATION');
      screeningMessages.push(
        `Publication plan detected${plannedVenue ? ` (${plannedVenue})` : ''}${plannedDate ? ` on ${plannedDate}` : ''}: treat any planned publication as a disclosure to be recorded and check rights-transfer terms.`
      );
    }

    const recommendedRoute: IprType =
      rule?.defaultRoute ?? (params.category === 'HARDWARE' ? 'PATENT' : 'COPYRIGHT');
    const recommendedWorkKind: IprWorkKind =
      rule?.defaultWorkKind ??
      (params.category === 'HARDWARE'
        ? 'HARDWARE_DEVICE'
        : params.category === 'THESIS_WHITE_PAPER'
        ? 'LITERARY_WORK'
        : 'SOFTWARE_CODE');

    return {
      category: params.category,
      recommendedRoute,
      recommendedWorkKind,
      ruleId: rule?.id ?? null,
      title: rule?.title ?? `${params.category} Routing Rule`,
      notesShownToStudent:
        rule?.notesShownToStudent ??
        'Decision support only. Confirm filing route with the IPR Coordinator and qualified IP counsel.',
      considerAlso: rule?.considerAlso ?? [],
      screeningFlags,
      screeningMessages,
      needsLegalReview: true,
      lastVerifiedOn: rule?.lastVerifiedOn ?? '2026-11-19',
      disclaimer:
        'Routing guidance is decision support only and needs legal review (not legal advice). The IPR Coordinator makes the triage decision.',
    };
  }
}
