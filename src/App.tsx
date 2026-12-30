import React, { Suspense, lazy } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { FirebaseProvider, useFirebase } from './context/FirebaseContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppShell } from './components/AppShell';
import { ToastContainer } from './components/ToastContainer';

const SignInPage = lazy(() => import('./pages/SignInPage').then((m) => ({ default: m.SignInPage })));
const StudentHomePage = lazy(() => import('./pages/StudentHomePage').then((m) => ({ default: m.StudentHomePage })));
const ProjectWorkspacePage = lazy(() => import('./pages/ProjectWorkspacePage').then((m) => ({ default: m.ProjectWorkspacePage })));
const IPRRequestPage = lazy(() => import('./pages/IPRRequestPage').then((m) => ({ default: m.IPRRequestPage })));
const PatentDraftEditorPage = lazy(() => import('./pages/PatentDraftEditorPage').then((m) => ({ default: m.PatentDraftEditorPage })));
const ExpertReviewerPage = lazy(() => import('./pages/ExpertReviewerPage').then((m) => ({ default: m.ExpertReviewerPage })));
const ApprovalsQueuePage = lazy(() => import('./pages/ApprovalsQueuePage').then((m) => ({ default: m.ApprovalsQueuePage })));
const ConvenerDashboardPage = lazy(() => import('./pages/ConvenerDashboardPage').then((m) => ({ default: m.ConvenerDashboardPage })));
const AuditLogPage = lazy(() => import('./pages/AuditLogPage').then((m) => ({ default: m.AuditLogPage })));
const PublicShowcasePage = lazy(() => import('./pages/PublicShowcasePage').then((m) => ({ default: m.PublicShowcasePage })));
const GovernancePage = lazy(() => import('./pages/GovernancePage').then((m) => ({ default: m.GovernancePage })));
const DesignSystemPage = lazy(() => import('./pages/DesignSystemPage').then((m) => ({ default: m.DesignSystemPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const MonitoringPage = lazy(() => import('./pages/MonitoringPage').then((m) => ({ default: m.MonitoringPage })));
const UnderstandingPage = lazy(() => import('./pages/UnderstandingPage').then((m) => ({ default: m.UnderstandingPage })));

const RouteFallback: React.FC = () => (
  <div className="min-h-[50vh] flex items-center justify-center p-8">
    <div className="flex items-center gap-3 text-ink-muted dark:text-dark-on-surface-variant font-mono text-xs">
      <span className="w-2.5 h-2.5 rounded-full bg-electric-violet animate-pulse" />
      <span>Loading workspace...</span>
    </div>
  </div>
);

const AppRoutes: React.FC = () => {
  const { route } = useApp();
  const { authReady, firebaseUser } = useFirebase();

  if (route === 'showcase') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <PublicShowcasePage />
      </Suspense>
    );
  }

  if (!authReady) {
    return <RouteFallback />;
  }

  if (!firebaseUser || route === 'signin') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <SignInPage />
      </Suspense>
    );
  }

  if (route === 'editor') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <PatentDraftEditorPage />
      </Suspense>
    );
  }

  let page: React.ReactNode;
  switch (route) {
    case 'home':
      page = <StudentHomePage />;
      break;
    case 'projects':
      page = <ProjectWorkspacePage isDirectory />;
      break;
    case 'workspace':
      page = <ProjectWorkspacePage />;
      break;
    case 'ipr':
      page = <IPRRequestPage />;
      break;
    case 'review':
      page = <ExpertReviewerPage />;
      break;
    case 'approvals':
      page = <ApprovalsQueuePage />;
      break;
    case 'reports':
      page = <ConvenerDashboardPage />;
      break;
    case 'audit':
      page = <AuditLogPage />;
      break;
    case 'governance':
      page = <GovernancePage />;
      break;
    case 'design-system':
      page = <DesignSystemPage />;
      break;
    case 'settings':
      page = <SettingsPage />;
      break;
    case 'monitoring':
      page = <MonitoringPage />;
      break;
    case 'understanding':
      page = <UnderstandingPage />;
      break;
    default:
      page = <ConvenerDashboardPage />;
      break;
  }

  return (
    <AppShell>
      <Suspense fallback={<RouteFallback />}>{page}</Suspense>
    </AppShell>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <AppProvider>
          <AppRoutes />
          <ToastContainer />
        </AppProvider>
      </FirebaseProvider>
    </ErrorBoundary>
  );
}
