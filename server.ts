// Express API server mounting /api/v1 over the framework-free core services,
// plus Vite dev middleware in development and static dist/ serving in production.

import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import firebaseConfig from './firebase-applet-config.json';
import { createCoreContainer, CoreContainer } from './src/core/container';
import { AppError, generateRequestId, toErrorResponse } from './src/core/errors';
import { JobName } from './src/core/foundation/jobs';
import { buildOpenApiSpec } from './src/core/openapi';
import { createStructuredLogger, sanitizeLogPayload } from './src/core/sanitize';
import { SEED_INSTITUTE_ID, seedDatabase } from './src/core/seed/seedData';
import { IprTransitionName } from './src/core/modules/moduleB/stateMachine';
import {
  configuredDatabaseId,
  getBootstrapAdminEmail,
  isEmailPermitted,
  verifyBearerIdToken,
} from './src/lib/firebase-admin';
import {
  ConsentPurpose,
  ContributionPeriod,
  ErasureRequestType,
  GraphAggregationLevel,
  GraphEdgeKind,
  GraphNodeKind,
  HealthStatus,
  IicCategory,
  IprType,
  IprWorkKind,
  ProjectCategory,
  ProjectRole,
  Role,
  ScopeType,
  SessionActor,
  SummaryProviderMode,
  UnderstandingMode,
  Visibility,
} from './src/core/types';
import { GraphExportFormat } from './src/core/understanding/analytics';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      actor?: SessionActor;
      sessionToken?: string;
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ADAPTER_MODE = process.env.ADAPTER_MODE === 'FIREBASE' ? 'FIREBASE' : 'IN_MEMORY';
const logger = createStructuredLogger((line) => console.log(line));

// Simple in-memory sliding-window rate limiter per IP + bucket.
interface RateBucket {
  count: number;
  resetAt: number;
}
const rateBuckets = new Map<string, RateBucket>();

function rateLimit(bucket: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucket}:${ip}:${req.actor?.user.id ?? 'anon'}`;
    const now = Date.now();
    let entry = rateBuckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      const err = new AppError('RATE_LIMITED', 'Too many requests. Please wait before retrying.');
      return res.status(429).json(toErrorResponse(err, req.requestId));
    }
    return next();
  };
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function extractBearer(req: Request): string | null {
  const header = req.header('authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim() || null;
  }
  return null;
}

function getIdempotencyKey(req: Request): string | undefined {
  const raw = req.header('idempotency-key');
  return raw && raw.trim().length > 0 ? raw.trim().slice(0, 128) : undefined;
}

export interface CreateAppOptions {
  mountFrontend?: boolean;
}

export async function createApp(
  options: CreateAppOptions = {}
): Promise<{ app: express.Express; core: CoreContainer }> {
  const mountFrontend = options.mountFrontend ?? !process.env.VERCEL;
  const core = createCoreContainer({
    adapterMode: ADAPTER_MODE,
    firebase:
      ADAPTER_MODE === 'FIREBASE'
        ? {
            apiKey: process.env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey || '',
            authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfig.authDomain || '',
            projectId: process.env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId || '',
            firestoreDatabaseId:
              process.env.FIREBASE_DATABASE_ID ||
              process.env.VITE_FIREBASE_DATABASE_ID ||
              firebaseConfig.firestoreDatabaseId ||
              undefined,
            storageBucket:
              process.env.FIREBASE_STORAGE_BUCKET ||
              process.env.VITE_FIREBASE_STORAGE_BUCKET ||
              firebaseConfig.storageBucket ||
              '',
            messagingSenderId:
              process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseConfig.messagingSenderId || '',
            appId: process.env.VITE_FIREBASE_APP_ID || firebaseConfig.appId || '',
            allowedEmailDomains: (process.env.ALLOWED_EMAIL_DOMAINS || '')
              .split(',')
              .map((d) => d.trim())
              .filter(Boolean),
          }
        : undefined,
  });
  await core.ready;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (CSP compatible with Vite + Google Fonts)
  app.use((req, res, next) => {
    req.requestId = generateRequestId();
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (IS_PROD) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: blob: https://*.googleusercontent.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' https://apis.google.com; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com; frame-ancestors 'self';"
      );
    }
    next();
  });

  // Raw-body GitHub webhook endpoint MUST be mounted before express.json() so HMAC SHA-256
  // is verified against the exact raw bytes received from GitHub.
  app.post(
    '/api/v1/webhooks/github',
    express.raw({ type: 'application/json', limit: '5mb' }),
    rateLimit('gh-webhook', 120, 60_000),
    asyncHandler(async (req, res) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body ?? '');
      const signatureHeader = req.header('x-hub-signature-256') ?? '';
      const eventHeader = req.header('x-github-event') ?? '';
      const deliveryId = req.header('x-github-delivery') ?? '';
      const instituteId = (req.header('x-iic-institute-id') ?? SEED_INSTITUTE_ID).slice(0, 128);
      const result = await core.gitMonitoring.handleWebhook({
        rawBody,
        signatureHeader,
        eventHeader,
        deliveryId,
        instituteId,
      });
      res.status(result.accepted ? 200 : 401).json(result);
    })
  );

  app.use(express.json({ limit: '15mb' }));

  // Redacted structured request logging for /api/v1
  app.use('/api/v1', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      logger.info(
        'api_request',
        sanitizeLogPayload({
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - start,
          actorId: req.actor?.user.id ?? null,
        })
      );
    });
    next();
  });

  // CSRF defense on mutating API calls: require X-Requested-With or same-origin Origin header
  // (server-to-server GitHub webhook is verified via HMAC SHA-256 instead).
  app.use('/api/v1', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.path === '/webhooks/github') return next();
    const xrw = req.header('x-requested-with');
    const origin = req.header('origin');
    const host = req.header('x-forwarded-host')?.split(',')[0].trim() || req.header('host');
    if (xrw === 'fetch' || xrw === 'XMLHttpRequest') return next();
    if (origin && host) {
      try {
        const parsed = new URL(origin);
        if (parsed.host === host) return next();
      } catch {
        // Fall through to 403
      }
    }
    if (!origin) return next(); // Non-browser CLI/curl/test clients without Origin header
    return res.status(403).json(
      toErrorResponse(
        new AppError('FORBIDDEN', 'Cross-origin mutating request rejected.'),
        req.requestId
      )
    );
  });

  // Helper: map a verified Firebase ID token to an active SessionActor, auto-bootstrapping
  // BOOTSTRAP_ADMIN_EMAIL (default ashish.deo.tripathi@gmail.com) as SUPER_ADMIN.
  const ensureVerifiedActorFromToken = async (
    idToken: string,
    ip: string
  ): Promise<SessionActor> => {
    let decoded;
    try {
      decoded = await verifyBearerIdToken(idToken);
    } catch {
      throw new AppError('UNAUTHORIZED', 'Invalid or expired authentication token.');
    }
    if (!decoded.emailVerified || !decoded.email) {
      throw new AppError('FORBIDDEN', 'A verified Google email address is required.');
    }
    if (!isEmailPermitted(decoded.email)) {
      throw new AppError(
        'FORBIDDEN',
        `Access restricted: ${decoded.email} is not on the authorized allow-list.`
      );
    }

    const bootstrapEmail = getBootstrapAdminEmail();
    const isBootstrapAdmin = decoded.email === bootstrapEmail;
    let user = await core.repos.users.getByEmail(SEED_INSTITUTE_ID, decoded.email);
    const nowIso = new Date().toISOString();
    const todayIst = nowIso.slice(0, 10);

    if (!user) {
      const initials =
        decoded.name
          .split(/\s+/)
          .slice(0, 2)
          .map((p) => p[0]?.toUpperCase() ?? '')
          .join('') || 'U';
      const newUserId = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
      user = await core.repos.users.insert({
        id: newUserId,
        instituteId: SEED_INSTITUTE_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: newUserId,
        email: decoded.email,
        name: decoded.name,
        initials,
        programmeId: 'prog-pgdm',
        departmentId: 'dept-iic',
        status: 'ACTIVE',
        dobBand: '18_PLUS',
        isExternal: false,
        mfaVerified: true,
        deletedAt: null,
        authSubject: `firebase:${decoded.uid}`,
      });
      await core.repos.userProfiles.insert({
        id: newUserId,
        userId: newUserId,
        instituteId: SEED_INSTITUTE_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: newUserId,
        email: decoded.email,
        name: decoded.name,
        initials,
        erased: false,
        erasedAt: null,
      });
      if (isBootstrapAdmin) {
        await core.repos.roleAssignments.insert({
          id: `role-bootstrap-${newUserId}`,
          instituteId: SEED_INSTITUTE_ID,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: newUserId,
          userId: newUserId,
          role: 'SUPER_ADMIN',
          scopeType: 'INSTITUTE',
          scopeId: SEED_INSTITUTE_ID,
          startsOn: todayIst,
          endsOn: null,
          grantedBy: newUserId,
          reason: 'Bootstrapped Super Admin account',
        });
      }
      await core.audit.record({
        instituteId: SEED_INSTITUTE_ID,
        actorId: newUserId,
        actorName: decoded.name,
        actorRole: isBootstrapAdmin ? 'SUPER_ADMIN' : 'STUDENT_OWNER',
        action: isBootstrapAdmin ? 'BOOTSTRAP_ADMIN_PROVISIONED' : 'GOOGLE_SSO_PROVISIONED',
        recordType: 'USER',
        recordId: newUserId,
        ip,
      });
    } else if (isBootstrapAdmin) {
      const assignments = await core.repos.roleAssignments.list();
      const hasSuper = assignments.some(
        (a) => a.userId === user!.id && a.role === 'SUPER_ADMIN' && !a.endsOn
      );
      if (!hasSuper) {
        await core.repos.roleAssignments.insert({
          id: `role-bootstrap-${user.id}`,
          instituteId: SEED_INSTITUTE_ID,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: user.id,
          userId: user.id,
          role: 'SUPER_ADMIN',
          scopeType: 'INSTITUTE',
          scopeId: SEED_INSTITUTE_ID,
          startsOn: todayIst,
          endsOn: null,
          grantedBy: user.id,
          reason: 'Bootstrapped Super Admin account',
        });
      }
    }

    return core.auth.buildActor(user.id, true, ip, `fb_${decoded.uid.slice(0, 12)}`);
  };

  // Helper middleware: require valid Firebase ID token (verified via firebase-admin verifyIdToken)
  const requireAuth = asyncHandler(async (req, _res, next) => {
    const token = extractBearer(req);
    if (!token) {
      throw new AppError('UNAUTHORIZED', 'Authentication required. Please sign in with Google.');
    }
    const actor = await ensureVerifiedActorFromToken(token, req.ip || '127.0.0.1');
    req.actor = actor;
    req.sessionToken = token;
    next();
  });

  const api = express.Router();

  // --- Health & OpenAPI ---
  const healthHandler = (_req: Request, res: Response) => {
    const integrations = {
      smtpConfigured: Boolean(process.env.SMTP_HOST?.trim()),
      githubPatConfigured: Boolean(process.env.GITHUB_PAT?.trim()),
      githubWebhookConfigured: Boolean(process.env.GITHUB_WEBHOOK_SECRET?.trim()),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    };
    const stubbed: string[] = ['file_clamav_manual_quarantine'];
    if (!integrations.smtpConfigured) stubbed.push('smtp_not_configured');
    if (!integrations.githubPatConfigured && !process.env.GITHUB_APP_ID) stubbed.push('github_credentials_not_configured');
    if (!integrations.geminiConfigured) stubbed.push('gemini_key_not_configured');
    res.json({
      status: 'ok',
      adapterMode: core.adapterMode,
      firestoreDatabaseId: core.adapterMode === 'FIREBASE' ? configuredDatabaseId || '(default)' : null,
      instituteId: SEED_INSTITUTE_ID,
      timestamp: new Date().toISOString(),
      integrations,
      stubbedIntegrations: stubbed,
    });
  };
  api.get('/health', healthHandler);
  api.get('/healthz', healthHandler);
  api.get('/readyz', healthHandler);
  api.get('/openapi.json', (_req, res) => {
    res.json(buildOpenApiSpec());
  });

  // --- Reference / Directory (requires verified auth because Admin SDK bypasses firestore.rules) ---
  api.get(
    '/reference',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const [departments, programmes, verticals, themes, users, institute] = await Promise.all([
        core.repos.departments.list(),
        core.repos.programmes.list(),
        core.repos.verticals.list(),
        core.repos.themes.list(),
        core.repos.users.list(),
        core.repos.institutes.getById(SEED_INSTITUTE_ID),
      ]);
      const assignments = await core.repos.roleAssignments.list();
      res.json({
        institute: institute
          ? {
              id: institute.id,
              name: institute.name,
              code: institute.code,
              allowedEmailDomains: institute.allowedEmailDomains,
              currentIicCycle: institute.currentIicCycle,
              stalledThresholdDays: institute.stalledThresholdDays,
              similarityThresholdPct: institute.similarityThresholdPct ?? null,
            }
          : null,
        departments,
        programmes,
        verticals,
        themes,
        // Safe demo directory for sign-in / dev role switcher (no secrets or drafts)
        demoAccounts: users
          .filter((u) => !u.deletedAt)
          .map((u) => ({
            id: u.id,
            name: u.name,
            initials: u.initials,
            email: u.email,
            programmeId: u.programmeId,
            departmentId: u.departmentId,
            dobBand: u.dobBand,
            isExternal: u.isExternal,
            mfaVerified: u.mfaVerified,
            roles: assignments.filter((a) => a.userId === u.id).map((a) => a.role),
          })),
      });
    })
  );

  // --- Configurable Reference Data: Programmes, Verticals, Schemas, Routing Rules, Experts ---
  api.get(
    '/programmes',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const items = await core.repos.programmes.list();
      res.json({ items });
    })
  );
  api.post(
    '/programmes',
    requireAuth,
    asyncHandler(async (req, res) => {
      const saved = await core.admin.saveProgramme(req.actor!, req.body ?? {});
      res.status(201).json(saved);
    })
  );

  api.get(
    '/verticals',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const items = await core.repos.verticals.list();
      res.json({ items });
    })
  );
  api.post(
    '/verticals',
    requireAuth,
    asyncHandler(async (req, res) => {
      const saved = await core.admin.saveVertical(req.actor!, req.body ?? {});
      res.status(201).json(saved);
    })
  );

  api.get(
    '/metadata-schemas',
    requireAuth,
    asyncHandler(async (req, res) => {
      let items = await core.repos.metadataSchemas.list();
      if (typeof req.query.targetType === 'string') {
        items = items.filter((s) => s.targetType === req.query.targetType);
      }
      if (typeof req.query.targetCode === 'string') {
        items = items.filter((s) => s.targetCode === req.query.targetCode);
      }
      res.json({ items });
    })
  );
  api.post(
    '/metadata-schemas',
    requireAuth,
    asyncHandler(async (req, res) => {
      const saved = await core.admin.saveMetadataSchema(req.actor!, req.body ?? {});
      res.status(201).json(saved);
    })
  );

  api.get(
    '/routing-rules',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const items = await core.repos.iprRoutingRules.list();
      res.json({ items });
    })
  );
  api.post(
    '/routing-rules',
    requireAuth,
    asyncHandler(async (req, res) => {
      const saved = await core.admin.saveRoutingRule(req.actor!, req.body ?? {});
      res.status(201).json(saved);
    })
  );
  api.post(
    '/routing/evaluate',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const evaluation = await core.ipr.evaluateRouting({
        actor: req.actor!,
        category: (b.category as ProjectCategory) || 'SOFTWARE',
        ideaForm: b.ideaForm,
        categoryMetadata: b.categoryMetadata,
      });
      res.json(evaluation);
    })
  );

  api.get(
    '/experts',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const [profiles, users] = await Promise.all([
        core.repos.expertProfiles.list(),
        core.repos.users.list(),
      ]);
      const userMap = new Map(users.map((u) => [u.id, u]));
      res.json({
        items: profiles.map((p) => ({
          ...p,
          name: userMap.get(p.userId)?.name ?? p.userId,
          email: userMap.get(p.userId)?.email ?? '',
        })),
      });
    })
  );
  api.post(
    '/experts',
    requireAuth,
    asyncHandler(async (req, res) => {
      const saved = await core.admin.saveExpertProfile(req.actor!, req.body ?? {});
      res.status(201).json(saved);
    })
  );
  api.get(
    '/experts/load-by-category',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await core.ipr.getReviewerLoadByCategory(req.actor!);
      res.json({ items });
    })
  );

  // --- Public Showcase (no auth, allow-listed snapshots only!) ---
  api.get(
    '/showcase',
    asyncHandler(async (_req, res) => {
      const items = await core.projects.listPublicShowcases(SEED_INSTITUTE_ID);
      res.json({ items });
    })
  );

  api.get(
    '/showcase/:projectId',
    asyncHandler(async (req, res) => {
      const snapshot = await core.projects.getPublicShowcaseProject(req.params.projectId);
      res.json(snapshot);
    })
  );

  // --- Auth (Verified Google Sign-In via Firebase ID token; dev role switching removed) ---
  api.get('/auth/callback', (_req, res) => {
    res.json({ status: 'ok', message: 'Google Sign-In is verified via Firebase ID tokens.' });
  });

  api.post(
    '/auth/login',
    rateLimit('auth', 60, 60_000),
    asyncHandler(async (req, res) => {
      const token = extractBearer(req) ?? (typeof req.body?.idToken === 'string' ? req.body.idToken : null);
      if (!token) {
        throw new AppError(
          'UNAUTHORIZED',
          'Dev role switching is disabled. Please sign in with a verified Google account.'
        );
      }
      const actor = await ensureVerifiedActorFromToken(token, req.ip || '127.0.0.1');
      const consents = await core.repos.consents.list();
      const requiresConsent = !consents.some(
        (c) => c.userId === actor.user.id && c.purpose === 'DPDP_NOTICE' && !c.withdrawnAt
      );
      await core.audit.record({
        instituteId: actor.user.instituteId,
        actorId: actor.user.id,
        actorName: actor.user.name,
        actorRole: actor.roleAssignments[0]?.role ?? 'STUDENT_OWNER',
        action: 'GOOGLE_SSO_LOGIN',
        recordType: 'SESSION',
        recordId: actor.sessionId,
        ip: actor.ip,
      });
      res.json({
        token,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        requiresConsent,
        actor,
      });
    })
  );

  api.post(
    '/auth/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      await core.audit.record({
        instituteId: req.actor!.user.instituteId,
        actorId: req.actor!.user.id,
        actorName: req.actor!.user.name,
        actorRole: req.actor!.roleAssignments[0]?.role ?? 'STUDENT_OWNER',
        action: 'SESSION_LOGOUT',
        recordType: 'SESSION',
        recordId: req.actor!.sessionId,
        ip: req.actor!.ip,
      });
      res.json({ ok: true });
    })
  );

  api.get(
    '/auth/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const notifications = (await core.notifications.listForUser(req.actor!.user.id)).slice(0, 50);
      res.json({ actor: req.actor, notifications });
    })
  );

  api.post(
    '/notifications/:id/read',
    requireAuth,
    asyncHandler(async (req, res) => {
      const n = await core.notifications.markRead(req.actor!.user.id, req.params.id);
      res.json(n);
    })
  );

  // --- Module A: Projects ---
  api.get(
    '/projects',
    requireAuth,
    asyncHandler(async (req, res) => {
      const result = await core.projects.listProjects(req.actor!, {
        query: typeof req.query.q === 'string' ? req.query.q : undefined,
        programmeId: typeof req.query.programmeId === 'string' ? req.query.programmeId : undefined,
        verticalId: typeof req.query.verticalId === 'string' ? req.query.verticalId : undefined,
        category: typeof req.query.category === 'string' ? (req.query.category as ProjectCategory) : undefined,
        departmentId: typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
        themeId: typeof req.query.themeId === 'string' ? req.query.themeId : undefined,
        academicYear: typeof req.query.academicYear === 'string' ? req.query.academicYear : undefined,
        status: typeof req.query.status === 'string' ? (req.query.status as any) : undefined,
        techTag: typeof req.query.techTag === 'string' ? req.query.techTag : undefined,
        mentorId: typeof req.query.mentorId === 'string' ? req.query.mentorId : undefined,
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json(result);
    })
  );

  api.post(
    '/projects',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const project = await core.projects.createProject({
        actor: req.actor!,
        title: String(body.title ?? ''),
        abstract: String(body.abstract ?? ''),
        domain: String(body.domain ?? 'General'),
        themeId: String(body.themeId ?? 'theme-digital'),
        sdgTags: Array.isArray(body.sdgTags) ? body.sdgTags : [],
        techTags: Array.isArray(body.techTags) ? body.techTags : [],
        programmeId: String(body.programmeId ?? req.actor!.user.programmeId),
        coProgrammeIds: Array.isArray(body.coProgrammeIds) ? body.coProgrammeIds : [],
        departmentId: typeof body.departmentId === 'string' ? body.departmentId : req.actor!.user.departmentId,
        category: (body.category as ProjectCategory) || 'SOFTWARE',
        categoryMetadata: body.categoryMetadata && typeof body.categoryMetadata === 'object' ? body.categoryMetadata : undefined,
        primaryVertical: String(body.primaryVertical ?? 'INNOVATION'),
        secondaryVerticals: Array.isArray(body.secondaryVerticals) ? body.secondaryVerticals : [],
        verticalMetadata: body.verticalMetadata && typeof body.verticalMetadata === 'object' ? body.verticalMetadata : undefined,
        applyMilestoneTemplate: Boolean(body.applyMilestoneTemplate),
        academicYear: String(body.academicYear ?? '2026-27'),
        term: body.term ? Number(body.term) : undefined,
        status: body.status,
        mentorUserId: body.mentorUserId,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(project);
    })
  );

  api.get(
    '/projects/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const project = await core.projects.getProjectById(req.actor!, req.params.id);
      const [members, files, fileVersions, milestones, comments, iprAll] = await Promise.all([
        core.repos.projectMembers.list(),
        core.repos.files.list(),
        core.repos.fileVersions.list(),
        core.repos.milestones.list(),
        core.repos.comments.list(),
        core.ipr.listRequestsPipeline(req.actor!),
      ]);
      res.json({
        project,
        members: members.filter((m) => m.projectId === project.id),
        files: files
          .filter((f) => f.projectId === project.id)
          .map((f) => ({
            ...f,
            versions: fileVersions.filter((v) => v.fileId === f.id),
          })),
        milestones: milestones.filter((m) => m.projectId === project.id),
        comments: comments.filter((c) => c.projectId === project.id),
        iprRequests: iprAll.filter((r) => r.projectId === project.id),
      });
    })
  );

  api.patch(
    '/projects/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const project = await core.projects.updateProject({
        actor: req.actor!,
        projectId: req.params.id,
        patch: req.body ?? {},
        idempotencyKey: getIdempotencyKey(req),
      });
      res.json(project);
    })
  );

  api.post(
    '/projects/:id/archive',
    requireAuth,
    asyncHandler(async (req, res) => {
      const project = await core.projects.archiveProject(req.actor!, req.params.id);
      res.json(project);
    })
  );

  api.post(
    '/projects/:id/members',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const out = await core.projects.addMember({
        actor: req.actor!,
        projectId: req.params.id,
        email: String(body.email ?? ''),
        projectRole: (body.projectRole as ProjectRole) || 'CONTRIBUTOR',
        isExternal: Boolean(body.isExternal),
      });
      res.status(201).json(out);
    })
  );

  api.delete(
    '/projects/:id/members/:userId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const member = await core.projects.removeMember(req.actor!, req.params.id, req.params.userId);
      res.json(member);
    })
  );

  api.post(
    '/projects/:id/visibility-requests',
    requireAuth,
    asyncHandler(async (req, res) => {
      const targetVisibility = String(req.body?.targetVisibility ?? 'PRIVATE') as Visibility;
      const out = await core.projects.changeVisibility({
        actor: req.actor!,
        projectId: req.params.id,
        targetVisibility,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.json(out);
    })
  );

  api.post(
    '/projects/:id/git-link',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.projects.linkGitRepository({
        actor: req.actor!,
        projectId: req.params.id,
        gitUrl: String(req.body?.gitUrl ?? ''),
      });
      res.json(out);
    })
  );

  api.get(
    '/projects/:id/yukti-export',
    requireAuth,
    rateLimit('export', 30, 60_000),
    asyncHandler(async (req, res) => {
      const out = await core.projects.exportProjectForYukti(req.actor!, req.params.id);
      res.json(out);
    })
  );

  api.post(
    '/projects/:id/milestones',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const ms = await core.projects.addMilestone({
        actor: req.actor!,
        projectId: req.params.id,
        title: String(body.title ?? ''),
        ownerId: String(body.ownerId ?? req.actor!.user.id),
        dueDate: String(body.dueDate ?? '2027-01-31'),
      });
      res.status(201).json(ms);
    })
  );

  api.post(
    '/milestones/:id/review',
    requireAuth,
    asyncHandler(async (req, res) => {
      const ms = await core.projects.reviewMilestone(req.actor!, req.params.id);
      res.json(ms);
    })
  );

  // --- Files ---
  api.post(
    '/files/upload',
    requireAuth,
    rateLimit('upload', 40, 60_000),
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : '';
      const bytes = Buffer.from(contentBase64, 'base64');
      const out = await core.filePipeline.uploadFileVersion({
        actor: req.actor!,
        projectId: String(body.projectId ?? ''),
        fileId: typeof body.fileId === 'string' ? body.fileId : undefined,
        fileName: String(body.fileName ?? 'document.txt'),
        mime: String(body.mime ?? 'text/plain'),
        bytes: new Uint8Array(bytes),
        expectedSha256: typeof body.expectedSha256 === 'string' ? body.expectedSha256 : undefined,
        ownerType: body.ownerType,
        ownerId: body.ownerId,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(out);
    })
  );

  api.post(
    '/files/:fileId/restore',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.filePipeline.restoreVersion({
        actor: req.actor!,
        fileId: req.params.fileId,
        sourceVersionId: String(req.body?.sourceVersionId ?? ''),
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(out);
    })
  );

  api.post(
    '/files/:fileId/flag-confidential',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.filePipeline.flagConfidentialQuarantine({
        actor: req.actor!,
        fileId: req.params.fileId,
        reason: String(req.body?.reason ?? ''),
      });
      res.json(out);
    })
  );

  api.get(
    '/files/versions/:versionId/download',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.filePipeline.getSignedDownloadUrl({
        actor: req.actor!,
        versionId: req.params.versionId,
      });
      res.json(out);
    })
  );

  // --- Comments ---
  api.post(
    '/comments',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const out = await core.projects.addComment({
        actor: req.actor!,
        projectId: String(body.projectId ?? ''),
        refType: body.refType || 'PROJECT',
        refId: String(body.refId ?? body.projectId ?? ''),
        body: String(body.body ?? ''),
        mentions: Array.isArray(body.mentions) ? body.mentions : [],
      });
      res.status(201).json(out);
    })
  );

  // --- Module B: IPR Requests ---
  api.get(
    '/ipr-requests',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await core.ipr.listRequestsPipeline(req.actor!);
      res.json({ items });
    })
  );

  api.post(
    '/ipr-requests',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const created = await core.ipr.createIprRequest({
        actor: req.actor!,
        projectId: String(body.projectId ?? ''),
        type: (body.type as IprType) || 'COPYRIGHT',
        workKind: body.workKind as IprWorkKind | undefined,
        ideaForm: body.ideaForm,
        inventors: Array.isArray(body.inventors) ? body.inventors : undefined,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(created);
    })
  );

  api.get(
    '/ipr-requests/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const request = await core.ipr.getRequestById(req.actor!, req.params.id);
      const [drafts, inventors, reviews] = await Promise.all([
        core.repos.iprDrafts.listByRequest(request.id),
        core.repos.iprInventors.list(),
        core.repos.iprReviews.list(),
      ]);
      res.json({
        request,
        drafts: request.dossierHtml === null && request.ideaForm.problem.startsWith('[Protected') ? [] : drafts,
        inventors: inventors.filter((i) => i.requestId === request.id),
        reviews: reviews.filter((r) => r.requestId === request.id),
      });
    })
  );

  api.put(
    '/ipr-requests/:id/idea',
    requireAuth,
    asyncHandler(async (req, res) => {
      const updated = await core.ipr.saveIdeaForm(req.actor!, req.params.id, req.body?.ideaForm);
      res.json(updated);
    })
  );

  api.put(
    '/ipr-requests/:id/prior-art',
    requireAuth,
    asyncHandler(async (req, res) => {
      const updated = await core.ipr.setPriorArtRecord(req.actor!, req.params.id, req.body?.priorArt);
      res.json(updated);
    })
  );

  api.get(
    '/ipr-requests/:id/drafts/compare',
    requireAuth,
    asyncHandler(async (req, res) => {
      const diffs = await core.ipr.compareDrafts(
        req.actor!,
        req.params.id,
        typeof req.query.a === 'string' ? req.query.a : undefined,
        typeof req.query.b === 'string' ? req.query.b : undefined
      );
      res.json({ diffs });
    })
  );

  api.get(
    '/ipr-requests/:id/drafts/:draftNo',
    requireAuth,
    asyncHandler(async (req, res) => {
      const num = Number(req.params.draftNo) === 2 ? 2 : 1;
      const draft = await core.ipr.getOrCreateWorkingDraft(req.actor!, req.params.id, num);
      const template = await core.repos.templateVersions.getById(draft.templateVersionId);
      res.json({ draft, template });
    })
  );

  api.put(
    '/ipr-requests/:id/drafts/:draftId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const updated = await core.ipr.saveDraftContent({
        actor: req.actor!,
        draftId: req.params.draftId,
        contentJson: body.contentJson ?? {},
        figures: body.figures,
        expectedOptimisticVersion: Number(body.expectedOptimisticVersion ?? 1),
      });
      res.json(updated);
    })
  );

  api.post(
    '/ipr-requests/:id/drafts/:draftId/validate',
    requireAuth,
    asyncHandler(async (req, res) => {
      const validation = await core.ipr.validateDraft(req.actor!, req.params.draftId);
      res.json(validation);
    })
  );

  api.post(
    '/ipr-requests/:id/transitions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const out = await core.ipr.transition({
        actor: req.actor!,
        requestId: req.params.id,
        transitionName: String(body.transition ?? '') as IprTransitionName,
        payload: body.payload ?? {},
        idempotencyKey: getIdempotencyKey(req) || body.idempotencyKey,
      });
      res.json(out);
    })
  );

  api.post(
    '/ipr-requests/:id/inventors/:inventorId/confirm',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.ipr.confirmInventor({
        actor: req.actor!,
        requestId: req.params.id,
        inventorId: req.params.inventorId,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.json(out);
    })
  );

  api.get(
    '/ipr-requests/:id/deadlines',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.ipr.getDeadlinesAndFees(req.actor!, req.params.id);
      res.json(out);
    })
  );

  api.post(
    '/ipr-requests/:id/release-hold',
    requireAuth,
    asyncHandler(async (req, res) => {
      const iprReq = await core.repos.iprRequests.getById(req.params.id);
      if (!iprReq) throw new AppError('NOT_FOUND', 'IPR request not found.');
      const out = await core.ipr.releaseIpHold({
        actor: req.actor!,
        projectId: iprReq.projectId,
        requestId: req.body?.requestId ?? iprReq.id,
        officialNumber: String(req.body?.officialNumber ?? ''),
        idempotencyKey: getIdempotencyKey(req),
      });
      res.json(out);
    })
  );

  // --- Rules & Templates ---
  api.get(
    '/templates',
    requireAuth,
    asyncHandler(async (req, res) => {
      const category = typeof req.query.category === 'string' ? (req.query.category as ProjectCategory) : undefined;
      const items = await core.templates.listTemplates(undefined, category);
      res.json({ items });
    })
  );

  api.post(
    '/templates',
    requireAuth,
    asyncHandler(async (req, res) => {
      const isAllowed = req.actor!.roleAssignments.some(
        (a) => a.role === 'IPR_COORDINATOR' || a.role === 'SUPER_ADMIN'
      );
      if (!isAllowed) throw new AppError('FORBIDDEN', 'Only IPR Coordinator or Super Admin can create templates.');
      const body = req.body ?? {};
      const tpl = await core.templates.createDraftTemplateVersion({
        actor: req.actor!,
        templateKey: String(body.templateKey ?? 'PATENT_DRAFT_1'),
        filingType: (body.filingType as IprType) || 'PATENT',
        category: typeof body.category === 'string' ? (body.category as ProjectCategory) : undefined,
        stage: body.stage === 2 ? 2 : 1,
        title: String(body.title ?? 'New Draft Template'),
        sections: Array.isArray(body.sections) ? body.sections : [],
      });
      res.status(201).json(tpl);
    })
  );

  api.post(
    '/templates/:id/publish',
    requireAuth,
    asyncHandler(async (req, res) => {
      const isAllowed = req.actor!.roleAssignments.some(
        (a) => a.role === 'IPR_COORDINATOR' || a.role === 'SUPER_ADMIN'
      );
      if (!isAllowed) throw new AppError('FORBIDDEN', 'Only IPR Coordinator or Super Admin can publish templates.');
      const tpl = await core.templates.publishTemplateVersion(req.actor!, req.params.id);
      res.json(tpl);
    })
  );

  api.get(
    '/rules',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const [feeRules, deadlineRules] = await Promise.all([
        core.repos.feeRules.list(),
        core.repos.deadlineRules.list(),
      ]);
      res.json({ feeRules, deadlineRules });
    })
  );

  // --- Module C: Admin, Dashboards, Approvals, Exports, Jobs ---
  api.get(
    '/approvals',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await core.admin.listApprovals(req.actor!);
      res.json({ items });
    })
  );

  api.post(
    '/approvals/:id/decision',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.admin.decideApproval({
        actor: req.actor!,
        approvalId: req.params.id,
        decision: req.body?.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED',
        comment: req.body?.comment,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.json(out);
    })
  );

  api.get(
    '/dashboards',
    requireAuth,
    asyncHandler(async (req, res) => {
      const data = await core.admin.getScopedDashboard(req.actor!);
      res.json(data);
    })
  );
  api.get(
    '/dashboards/projects',
    requireAuth,
    asyncHandler(async (req, res) => {
      const data = await core.admin.getScopedDashboard(req.actor!);
      res.json(data);
    })
  );

  api.post(
    '/exports/evidence-pack',
    requireAuth,
    rateLimit('export', 20, 60_000),
    asyncHandler(async (req, res) => {
      const out = await core.admin.generateEvidencePack({
        actor: req.actor!,
        quarter: req.body?.quarter || 'ALL',
        category: (req.body?.category as IicCategory | 'ALL') || 'ALL',
        programmeId: typeof req.body?.programmeId === 'string' ? req.body.programmeId : 'ALL',
        verticalId: typeof req.body?.verticalId === 'string' ? req.body.verticalId : 'ALL',
        projectCategory: (req.body?.projectCategory as ProjectCategory | 'ALL') || 'ALL',
      });
      res.status(201).json(out);
    })
  );

  api.post(
    '/admin/bootstrap',
    requireAuth,
    asyncHandler(async (req, res) => {
      const isSuperAdmin = req.actor!.roleAssignments.some((r) => r.role === 'SUPER_ADMIN');
      if (!isSuperAdmin) {
        throw new AppError('FORBIDDEN', 'Only Super Admin can bootstrap initial institute data.');
      }
      const existing = await core.repos.institutes.getById(SEED_INSTITUTE_ID);
      if (existing) {
        return res.json({ seeded: false, message: 'Institute data is already initialized.' });
      }
      await seedDatabase(core.repos, core.audit, () => new Date(), core.mockGitProvider, core.understanding);
      await core.audit.record({
        instituteId: SEED_INSTITUTE_ID,
        actorId: req.actor!.user.id,
        actorName: req.actor!.user.name,
        actorRole: 'SUPER_ADMIN',
        action: 'FIRESTORE_BOOTSTRAP_SEEDED',
        recordType: 'INSTITUTE',
        recordId: SEED_INSTITUTE_ID,
        ip: req.actor!.ip,
      });
      return res.status(201).json({ seeded: true, instituteId: SEED_INSTITUTE_ID });
    })
  );

  api.get(
    '/admin/users',
    requireAuth,
    asyncHandler(async (req, res) => {
      const users = (await core.repos.users.list()).filter(
        (u) => u.instituteId === req.actor!.user.instituteId
      );
      res.json({ items: users });
    })
  );

  api.post(
    '/admin/users/import-preview',
    requireAuth,
    asyncHandler(async (req, res) => {
      const preview = await core.admin.previewCsvUserImport(String(req.body?.csvText ?? ''));
      res.json({ rows: preview });
    })
  );

  api.post(
    '/admin/users/import',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.admin.applyCsvUserImport(req.actor!, String(req.body?.csvText ?? ''));
      res.status(201).json(out);
    })
  );

  api.get(
    '/admin/role-assignments',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = (await core.repos.roleAssignments.list()).filter(
        (a) => a.instituteId === req.actor!.user.instituteId
      );
      res.json({ items });
    })
  );

  api.post(
    '/admin/role-assignments',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.admin.assignRoleScope({
        actor: req.actor!,
        userId: String(b.userId ?? ''),
        role: b.role as Role,
        scopeType: b.scopeType as ScopeType,
        scopeId: String(b.scopeId ?? ''),
        programmeId: b.programmeId ?? null,
        verticalId: b.verticalId ?? null,
        category: b.category ?? null,
        startsOn: String(b.startsOn ?? new Date().toISOString().slice(0, 10)),
        endsOn: b.endsOn ?? null,
        reason: b.reason,
      });
      res.status(201).json(out);
    })
  );

  api.delete(
    '/admin/role-assignments/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      await core.admin.revokeRoleAssignment(req.actor!, req.params.id);
      res.json({ ok: true });
    })
  );

  api.post(
    '/admin/grants/break-glass',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.admin.createBreakGlassGrant({
        actor: req.actor!,
        resourceType: b.resourceType || 'IPR_REQUEST',
        resourceId: String(b.resourceId ?? ''),
        permission: b.permission || 'ipr.draft.read',
        reason: String(b.reason ?? ''),
        ttlHours: b.ttlHours ? Number(b.ttlHours) : 4,
      });
      res.status(201).json(out);
    })
  );

  api.get(
    '/admin/rubrics',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const items = await core.repos.rubricConfigs.list();
      res.json({ items });
    })
  );

  api.post(
    '/admin/rubrics',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.admin.saveRubricConfig(req.actor!, req.body);
      res.status(201).json(out);
    })
  );

  api.get(
    '/admin/jobs',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const items = await core.repos.jobs.list();
      res.json({ items: items.slice(0, 50) });
    })
  );

  api.post(
    '/admin/jobs/:jobName/run',
    requireAuth,
    asyncHandler(async (req, res) => {
      const canRun = req.actor!.roleAssignments.some(
        (r) => r.role === 'SUPER_ADMIN' || r.role === 'CONVENER' || r.role === 'IPR_COORDINATOR'
      );
      if (!canRun) throw new AppError('FORBIDDEN', 'Only Super Admin, Convener, or IPR Coordinator can trigger jobs.');
      const run = await core.jobs.runJob(
        req.actor!.user.instituteId,
        req.params.jobName as JobName
      );
      res.json(run);
    })
  );

  // --- Audit ---
  api.get(
    '/audit',
    requireAuth,
    asyncHandler(async (req, res) => {
      const result = await core.audit.search(req.actor!, {
        actorId: typeof req.query.actorId === 'string' ? req.query.actorId : undefined,
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        recordId: typeof req.query.recordId === 'string' ? req.query.recordId : undefined,
        fromIso: typeof req.query.from === 'string' ? req.query.from : undefined,
        toIso: typeof req.query.to === 'string' ? req.query.to : undefined,
      });
      res.json(result);
    })
  );

  api.get(
    '/audit/verify',
    requireAuth,
    asyncHandler(async (req, res) => {
      const result = await core.audit.verifyChain(req.actor!.user.instituteId);
      res.json(result);
    })
  );

  api.get(
    '/audit/export',
    requireAuth,
    rateLimit('export', 15, 60_000),
    asyncHandler(async (req, res) => {
      const out = await core.audit.exportCsv(req.actor!);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="iic-audit-export.csv"');
      res.send(out.csv);
    })
  );

  // --- DPDP Consents & Data Principal Requests ---
  api.get(
    '/consents',
    requireAuth,
    asyncHandler(async (req, res) => {
      const all = await core.repos.consents.list();
      const isAdmin = req.actor!.roleAssignments.some(
        (r) => r.role === 'SUPER_ADMIN' || r.role === 'CONVENER'
      );
      const items = isAdmin ? all : all.filter((c) => c.userId === req.actor!.user.id);
      res.json({ items });
    })
  );

  api.post(
    '/consents',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.admin.recordConsent({
        actor: req.actor!,
        userId: String(b.userId ?? req.actor!.user.id),
        purpose: b.purpose as ConsentPurpose,
        guardianRef: b.guardianRef ?? null,
        policyVersion: b.policyVersion,
      });
      res.status(201).json(out);
    })
  );

  api.post(
    '/consents/:id/withdraw',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.admin.withdrawConsent(req.actor!, req.params.id);
      res.json(out);
    })
  );

  api.get(
    '/dpdp/requests',
    requireAuth,
    asyncHandler(async (req, res) => {
      const all = await core.repos.dataPrincipalRequests.list();
      const isAdmin = req.actor!.roleAssignments.some(
        (r) => r.role === 'SUPER_ADMIN' || r.role === 'CONVENER'
      );
      res.json({ items: isAdmin ? all : all.filter((r) => r.userId === req.actor!.user.id) });
    })
  );

  api.post(
    '/dpdp/requests',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.admin.createDataPrincipalRequest({
        actor: req.actor!,
        type: (req.body?.type as ErasureRequestType) || 'ERASURE',
        details: String(req.body?.details ?? ''),
      });
      res.status(201).json(out);
    })
  );

  api.post(
    '/dpdp/requests/:id/execute-erasure',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.admin.executeErasureRequest(req.actor!, req.params.id);
      res.json(out);
    })
  );

  // ============================================================
  // REPO MONITORING & PROJECT HEALTH (§10)
  // ============================================================

  // Unified activity feed per project
  api.get(
    '/projects/:id/activity',
    requireAuth,
    asyncHandler(async (req, res) => {
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const type = typeof req.query.type === 'string' ? (req.query.type as never) : undefined;
      const out = await core.activity.listProjectActivity(req.actor!, req.params.id, { cursor, limit, type });
      res.json(out);
    })
  );

  // Git repository linking, status, manual sync, and period aggregates
  api.get(
    '/projects/:id/git',
    requireAuth,
    asyncHandler(async (req, res) => {
      const link = await core.gitMonitoring.getProjectGitLink(req.actor!, req.params.id);
      res.json({ link });
    })
  );

  api.post(
    '/projects/:id/git',
    requireAuth,
    rateLimit('git-link', 30, 60_000),
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.gitMonitoring.linkRepo(req.actor!, {
        projectId: req.params.id,
        repoUrl: String(b.repoUrl ?? ''),
        mode: b.mode === 'ORG_APP' || b.mode === 'PUBLIC_ONLY' ? b.mode : undefined,
        installationRef: typeof b.installationRef === 'string' ? b.installationRef : undefined,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(out);
    })
  );

  api.delete(
    '/projects/:id/git',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.gitMonitoring.unlinkRepo(req.actor!, req.params.id, getIdempotencyKey(req));
      res.json(out);
    })
  );

  api.post(
    '/projects/:id/git/sync',
    requireAuth,
    rateLimit('git-sync', 20, 60_000),
    asyncHandler(async (req, res) => {
      const { link } = await core.gitMonitoring.getProjectGitLink(req.actor!, req.params.id);
      if (!link) throw new AppError('NOT_FOUND', 'No active Git link found for project.');
      const out = await core.gitMonitoring.syncLink(link.id, {
        bypassRateLimit: Boolean(req.body?.bypassRateLimit),
        sinceIso: typeof req.body?.sinceIso === 'string' ? req.body.sinceIso : undefined,
      });
      res.json(out);
    })
  );

  api.get(
    '/projects/:id/git/aggregates',
    requireAuth,
    asyncHandler(async (req, res) => {
      await core.gitMonitoring.getProjectGitLink(req.actor!, req.params.id);
      const rawPeriod = String(req.query.period ?? 'week');
      const period: 'week' | 'month' | 'quarter' =
        rawPeriod === 'month' || rawPeriod === 'quarter' ? rawPeriod : 'week';
      const items = await core.gitMonitoring.computePeriodAggregates(req.params.id, period);
      res.json({ items, period });
    })
  );

  // GitHub identity mapping & consent withdrawal
  api.get(
    '/git/identities',
    requireAuth,
    asyncHandler(async (req, res) => {
      const all = await core.repos.gitIdentities.list();
      const isPrivileged = req.actor!.roleAssignments.some((a) =>
        ['SUPER_ADMIN', 'CONVENER', 'VICE_PRESIDENT', 'PRESIDENT', 'FACULTY_MENTOR'].includes(a.role)
      );
      const items = isPrivileged ? all : all.filter((i) => i.userId === req.actor!.user.id);
      res.json({ items });
    })
  );

  api.post(
    '/git/identities',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.gitMonitoring.claimGitIdentity(req.actor!, {
        githubLogin: String(b.githubLogin ?? ''),
        method: b.method ?? 'OWNER_APPROVAL',
        autoVerifyOAuth: Boolean(b.autoVerifyOAuth),
      });
      res.status(201).json(out);
    })
  );

  api.post(
    '/git/identities/:id/verify',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.gitMonitoring.verifyGitIdentity(
        req.actor!,
        req.params.id,
        typeof req.body?.projectId === 'string' ? req.body.projectId : undefined
      );
      res.json(out);
    })
  );

  api.post(
    '/git/identities/withdraw-consent',
    requireAuth,
    asyncHandler(async (req, res) => {
      const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId : req.actor!.user.id;
      const out = await core.gitMonitoring.withdrawGitConsent(req.actor!, targetUserId);
      res.json(out);
    })
  );

  // Contribution summaries & advisory fairness flags
  api.get(
    '/projects/:id/contributions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const rawPeriod = String(req.query.period ?? 'month');
      const period: ContributionPeriod =
        rawPeriod === 'week' || rawPeriod === 'month' || rawPeriod === 'quarter' || rawPeriod === 'all'
          ? rawPeriod
          : 'month';
      const out = await core.contributions.getProjectContributions(req.actor!, req.params.id, period);
      res.json(out);
    })
  );

  // Mentor Check-Ins
  api.get(
    '/projects/:id/check-ins',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await core.checkIns.listProjectCheckIns(req.actor!, req.params.id);
      res.json({ items });
    })
  );

  api.post(
    '/projects/:id/check-ins',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.checkIns.createCheckIn(req.actor!, {
        projectId: req.params.id,
        dueOn: typeof req.body?.dueOn === 'string' ? req.body.dueOn : undefined,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(out);
    })
  );

  api.post(
    '/check-ins/:cid/complete',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.checkIns.completeCheckIn(req.actor!, {
        checkInId: req.params.cid,
        status: b.status,
        summary: String(b.summary ?? ''),
        nextSteps: Array.isArray(b.nextSteps) ? b.nextSteps.map(String) : [],
        mentorPrivateNote: typeof b.mentorPrivateNote === 'string' ? b.mentorPrivateNote : undefined,
        evidenceRefs: Array.isArray(b.evidenceRefs) ? b.evidenceRefs.map(String) : undefined,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.json(out);
    })
  );

  api.post(
    '/check-ins/:cid/acknowledge',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.checkIns.acknowledgeCheckIn(req.actor!, {
        checkInId: req.params.cid,
        reply: typeof req.body?.reply === 'string' ? req.body.reply : undefined,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.json(out);
    })
  );

  api.post(
    '/check-ins/:cid/amend',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.checkIns.amendCheckIn(req.actor!, {
        checkInId: req.params.cid,
        field: b.field,
        newValue: String(b.newValue ?? ''),
        reason: String(b.reason ?? ''),
      });
      res.json(out);
    })
  );

  api.get(
    '/mentors/:mid/workload',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.checkIns.getMentorWorkload(req.actor!, req.params.mid);
      res.json(out);
    })
  );

  // Project Health & Scoped Needs Attention
  api.get(
    '/projects/:id/health',
    requireAuth,
    asyncHandler(async (req, res) => {
      const snapshot = await core.health.getProjectHealth(req.actor!, req.params.id);
      res.json({ snapshot });
    })
  );

  api.get(
    '/projects/:id/health/history',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await core.health.getProjectHealthHistory(req.actor!, req.params.id);
      res.json({ items });
    })
  );

  api.get(
    '/needs-attention',
    requireAuth,
    asyncHandler(async (req, res) => {
      const out = await core.health.getNeedsAttention(req.actor!, {
        programmeId: typeof req.query.programmeId === 'string' ? req.query.programmeId : undefined,
        category: typeof req.query.category === 'string' ? (req.query.category as ProjectCategory) : undefined,
        vertical: typeof req.query.vertical === 'string' ? req.query.vertical : undefined,
        status: typeof req.query.status === 'string' ? (req.query.status as HealthStatus) : undefined,
      });
      res.json(out);
    })
  );

  // Module C Monitoring Dashboards
  api.get(
    '/dashboards/health',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.admin.getHealthDashboard(req.actor!));
    })
  );

  api.get(
    '/dashboards/check-ins',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.admin.getCheckInDashboard(req.actor!));
    })
  );

  api.get(
    '/dashboards/git-activity',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.admin.getGitActivityDashboard(req.actor!));
    })
  );

  // Monitoring Config CRUD
  api.get(
    '/config/activity-profiles',
    requireAuth,
    asyncHandler(async (_req, res) => {
      res.json({ items: await core.repos.activityProfiles.list() });
    })
  );

  api.post(
    '/config/activity-profiles',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.status(201).json(await core.admin.saveActivityProfile(req.actor!, req.body ?? {}));
    })
  );

  api.get(
    '/config/health-rules',
    requireAuth,
    asyncHandler(async (_req, res) => {
      res.json({ items: await core.repos.healthRules.list() });
    })
  );

  api.post(
    '/config/health-rules',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.status(201).json(await core.admin.saveHealthRule(req.actor!, req.body ?? {}));
    })
  );

  api.get(
    '/config/checkin-schedules',
    requireAuth,
    asyncHandler(async (_req, res) => {
      res.json({ items: await core.repos.checkInSchedules.list() });
    })
  );

  api.post(
    '/config/checkin-schedules',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.status(201).json(await core.admin.saveCheckInSchedule(req.actor!, req.body ?? {}));
    })
  );

  api.get(
    '/config/git',
    requireAuth,
    asyncHandler(async (req, res) => {
      const cfg = await core.gitMonitoring.getOrDefaultConfig(req.actor!.user.instituteId);
      res.json(cfg);
    })
  );

  api.put(
    '/config/git',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.admin.saveGitConfig(req.actor!, req.body ?? {}));
    })
  );

  // ============================================================
  // PROJECT UNDERSTANDING (SOFTWARE projects only)
  // ============================================================

  api.post(
    '/projects/:id/understanding/runs',
    requireAuth,
    rateLimit('ua-run', 20, 60_000),
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const run = await core.understanding.startRun(req.actor!, {
        projectId: req.params.id,
        mode: b.mode as UnderstandingMode | undefined,
        summaryProvider: b.summaryProvider as SummaryProviderMode | undefined,
        rawGraphJson: typeof b.rawGraphJson === 'string' || (b.rawGraphJson && typeof b.rawGraphJson === 'object')
          ? b.rawGraphJson
          : undefined,
        sourceFiles: Array.isArray(b.sourceFiles) ? b.sourceFiles : undefined,
        sourcePath: typeof b.sourcePath === 'string' ? b.sourcePath : undefined,
        commitSha: typeof b.commitSha === 'string' ? b.commitSha : undefined,
        branch: typeof b.branch === 'string' ? b.branch : undefined,
        forceRerun: Boolean(b.forceRerun),
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(run);
    })
  );

  api.get(
    '/projects/:id/understanding/runs',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await core.understanding.listProjectRuns(req.actor!, req.params.id);
      res.json({ items });
    })
  );

  api.get(
    '/understanding/runs/:rid',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.understanding.getRun(req.actor!, req.params.rid));
    })
  );

  api.post(
    '/understanding/runs/:rid/cancel',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.understanding.cancelRun(req.actor!, req.params.rid));
    })
  );

  api.get(
    '/understanding/runs/:rid/events',
    requireAuth,
    asyncHandler(async (req, res) => {
      const run = await core.understanding.getRun(req.actor!, req.params.rid);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      const send = (payload: unknown) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };
      send({
        runId: run.id,
        stage: run.status,
        progressPct: run.status === 'COMPLETED' ? 100 : run.status === 'FAILED' || run.status === 'CANCELLED' ? 100 : 10,
        message: `Current run status: ${run.status}`,
        at: new Date().toISOString(),
      });
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(run.status)) {
        res.end();
        return;
      }
      const unsub = core.understanding.subscribeProgress(run.id, (evt) => {
        send(evt);
        if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(evt.stage)) {
          unsub();
          res.end();
        }
      });
      req.on('close', () => {
        unsub();
      });
    })
  );

  api.post(
    '/understanding/runs/:rid/break-glass',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const grant = await core.understanding.createBreakGlassGrant(req.actor!, {
        runId: req.params.rid,
        reason: String(b.reason ?? ''),
        expiresInHours: typeof b.expiresInHours === 'number' ? b.expiresInHours : undefined,
      });
      res.status(201).json(grant);
    })
  );

  api.get(
    '/projects/:id/understanding/overview',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.understanding.getProjectOverview(req.actor!, req.params.id));
    })
  );

  api.get(
    '/projects/:id/understanding/graph',
    requireAuth,
    asyncHandler(async (req, res) => {
      const csv = (v: unknown) =>
        typeof v === 'string' && v.trim() ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      res.json(
        await core.understanding.getGraphView(req.actor!, req.params.id, {
          runId: typeof req.query.runId === 'string' ? req.query.runId : undefined,
          level: typeof req.query.level === 'string' ? (req.query.level as GraphAggregationLevel) : undefined,
          focus: typeof req.query.focus === 'string' ? req.query.focus : undefined,
          depth: req.query.depth ? Number(req.query.depth) : undefined,
          layers: csv(req.query.layers),
          clusters: csv(req.query.clusters),
          kinds: csv(req.query.kinds) as GraphNodeKind[] | undefined,
          edgeKinds: csv(req.query.edgeKinds) as GraphEdgeKind[] | undefined,
          minWeight: req.query.minWeight ? Number(req.query.minWeight) : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
        })
      );
    })
  );

  api.get(
    '/projects/:id/understanding/nodes/:nid',
    requireAuth,
    asyncHandler(async (req, res) => {
      const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
      res.json(await core.understanding.getNodeDetail(req.actor!, req.params.id, req.params.nid, runId));
    })
  );

  api.get(
    '/projects/:id/understanding/impact',
    requireAuth,
    asyncHandler(async (req, res) => {
      const nodeId = String(req.query.nodeId ?? '');
      const depth = req.query.depth ? Number(req.query.depth) : 2;
      const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
      res.json(await core.understanding.getImpact(req.actor!, req.params.id, nodeId, depth, runId));
    })
  );

  api.get(
    '/projects/:id/understanding/path',
    requireAuth,
    asyncHandler(async (req, res) => {
      const from = String(req.query.from ?? '');
      const to = String(req.query.to ?? '');
      const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
      res.json(await core.understanding.getShortestPath(req.actor!, req.params.id, from, to, runId));
    })
  );

  api.get(
    '/projects/:id/understanding/tour',
    requireAuth,
    asyncHandler(async (req, res) => {
      const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
      res.json({ items: await core.understanding.getTour(req.actor!, req.params.id, runId) });
    })
  );

  api.get(
    '/projects/:id/understanding/domain',
    requireAuth,
    asyncHandler(async (req, res) => {
      const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
      res.json(await core.understanding.getDomain(req.actor!, req.params.id, runId));
    })
  );

  api.get(
    '/projects/:id/understanding/search',
    requireAuth,
    asyncHandler(async (req, res) => {
      const q = String(req.query.q ?? '');
      const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
      res.json({ items: await core.understanding.searchNodes(req.actor!, req.params.id, q, runId) });
    })
  );

  api.get(
    '/projects/:id/understanding/diff',
    requireAuth,
    asyncHandler(async (req, res) => {
      const fromRunId = String(req.query.from ?? '');
      const toRunId = String(req.query.to ?? '');
      res.json(await core.understanding.getDiff(req.actor!, req.params.id, fromRunId, toRunId));
    })
  );

  api.get(
    '/projects/:id/understanding/trend',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ items: await core.understanding.getTrend(req.actor!, req.params.id) });
    })
  );

  api.get(
    '/projects/:id/understanding/export',
    requireAuth,
    asyncHandler(async (req, res) => {
      const rawFmt = String(req.query.format ?? 'json').toLowerCase();
      const allowedFormats: GraphExportFormat[] = ['json', 'csv-nodes', 'csv-edges', 'graphml', 'mermaid'];
      if (!allowedFormats.includes(rawFmt as GraphExportFormat)) {
        throw new AppError('VALIDATION_FAILED', `Unsupported export format: ${rawFmt}`);
      }
      const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
      const level = typeof req.query.level === 'string' ? (req.query.level as GraphAggregationLevel) : undefined;
      const exported = await core.understanding.exportRun(
        req.actor!,
        req.params.id,
        rawFmt as GraphExportFormat,
        runId,
        level
      );
      const safeName = `understanding-${req.params.id}-${runId ?? 'latest'}.${exported.extension}`.replace(
        /[^\w.\-]/g,
        '_'
      );
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(exported.body);
    })
  );

  api.post(
    '/projects/:id/understanding/policy-override',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const grant = await core.understanding.grantIpHoldCloudOverride(req.actor!, {
        projectId: req.params.id,
        reason: String(b.reason ?? ''),
        expiresInHours: typeof b.expiresInHours === 'number' ? b.expiresInHours : undefined,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json(grant);
    })
  );

  api.post(
    '/projects/:id/understanding/copy-to-ipr',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const out = await core.understanding.copySummaryToIprIdea(req.actor!, {
        projectId: req.params.id,
        iprRequestId: String(b.iprRequestId ?? ''),
        confirmedByOwner: Boolean(b.confirmedByOwner),
      });
      res.json(out);
    })
  );

  api.get(
    '/config/understanding',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.understanding.getOrDefaultPolicy(req.actor!.user.instituteId));
    })
  );

  api.put(
    '/config/understanding',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.understanding.savePolicy(req.actor!, req.body ?? {}, getIdempotencyKey(req)));
    })
  );

  api.get(
    '/admin/understanding/queue',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.understanding.getQueueStatus(req.actor!));
    })
  );

  api.get(
    '/dashboards/understanding',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await core.understanding.getUnderstandingDashboard(req.actor!));
    })
  );

  app.use('/api/v1', api);

  // Unified error handler for /api/v1
  app.use('/api/v1', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof AppError ? err.status : 500;
    const payload = toErrorResponse(err, req.requestId);
    if (status >= 500) {
      logger.error('api_unhandled_error', { requestId: req.requestId, code: payload.code });
    }
    res.status(status).json(payload);
  });

  // Frontend mounting (Vite middleware in dev, dist/ static in prod; skipped in Vercel serverless)
  if (mountFrontend) {
    if (!IS_PROD) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        plugins: [
          {
            name: 'disable-vite-client-ws',
            enforce: 'post',
            transform(code, id) {
              if (id.replace(/\\/g, '/').includes('/vite/dist/client/client.mjs')) {
                return {
                  code: code.replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* WebSocket/HMR disabled in middleware mode */'
                  ),
                  map: null,
                };
              }
            },
          },
        ],
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        const indexFile = path.join(distDir, 'index.html');
        if (fs.existsSync(indexFile)) {
          res.sendFile(indexFile);
        } else {
          res.status(404).send('Build output missing. Run npm run build first.');
        }
      });
    }
  }

  return { app, core };
}

const isDirectEntry =
  !process.env.VERCEL &&
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  createApp()
    .then(({ app }) => {
      app.listen(PORT, '0.0.0.0', () => {
        logger.info('server_started', { port: PORT, adapterMode: ADAPTER_MODE, prod: IS_PROD });
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
