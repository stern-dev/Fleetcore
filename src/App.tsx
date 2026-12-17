import React, { Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { OfflineSyncProvider } from './context/OfflineSyncContext.tsx';
import { AppErrorBoundary } from './components/ErrorBoundary.tsx';
import { AppShell } from './components/AppShell.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { LoginPage, OnboardingPage } from './pages/AuthPages.tsx';

import { lazyWithRetry } from './lib/lazyRetry.ts';

const DashboardPage = lazyWithRetry(
  () => import('./pages/DashboardPage.tsx').then((m) => ({ default: m.DashboardPage })),
  'DashboardPage'
);
const VehiclesListPage = lazyWithRetry(
  () => import('./pages/VehiclesPages.tsx').then((m) => ({ default: m.VehiclesListPage })),
  'VehiclesListPage'
);
const VehicleDetailsPage = lazyWithRetry(
  () => import('./pages/VehiclesPages.tsx').then((m) => ({ default: m.VehicleDetailsPage })),
  'VehicleDetailsPage'
);
const DriversListPage = lazyWithRetry(
  () => import('./pages/DriversPages.tsx').then((m) => ({ default: m.DriversListPage })),
  'DriversListPage'
);
const DriverDetailsPage = lazyWithRetry(
  () => import('./pages/DriversPages.tsx').then((m) => ({ default: m.DriverDetailsPage })),
  'DriverDetailsPage'
);
const TripsListPage = lazyWithRetry(
  () => import('./pages/TripsPages.tsx').then((m) => ({ default: m.TripsListPage })),
  'TripsListPage'
);
const TripDetailsPage = lazyWithRetry(
  () => import('./pages/TripsPages.tsx').then((m) => ({ default: m.TripDetailsPage })),
  'TripDetailsPage'
);
const RouteOptimizerPage = lazyWithRetry(
  () => import('./pages/RouteOptimizerPage.tsx').then((m) => ({ default: m.RouteOptimizerPage })),
  'RouteOptimizerPage'
);
const TrackingPage = lazyWithRetry(
  () => import('./pages/TrackingPage.tsx').then((m) => ({ default: m.TrackingPage })),
  'TrackingPage'
);
const TelematicsGatewaysPage = lazyWithRetry(
  () =>
    import('./pages/TelematicsGatewaysPage.tsx').then((m) => ({
      default: m.TelematicsGatewaysPage,
    })),
  'TelematicsGatewaysPage'
);
const FuelExpensesPage = lazyWithRetry(
  () => import('./pages/FuelExpensesPage.tsx').then((m) => ({ default: m.FuelExpensesPage })),
  'FuelExpensesPage'
);
const MaintenancePage = lazyWithRetry(
  () =>
    import('./pages/MaintenanceInspectionsPage.tsx').then((m) => ({ default: m.MaintenancePage })),
  'MaintenancePage'
);
const InspectionsPage = lazyWithRetry(
  () =>
    import('./pages/MaintenanceInspectionsPage.tsx').then((m) => ({ default: m.InspectionsPage })),
  'InspectionsPage'
);
const ComplianceHubPage = lazyWithRetry(
  () => import('./pages/ComplianceHubPage.tsx').then((m) => ({ default: m.ComplianceHubPage })),
  'ComplianceHubPage'
);
const AnalyticsPage = lazyWithRetry(
  () => import('./pages/AnalyticsReportsPage.tsx').then((m) => ({ default: m.AnalyticsPage })),
  'AnalyticsPage'
);
const ReportsDocumentsPage = lazyWithRetry(
  () =>
    import('./pages/AnalyticsReportsPage.tsx').then((m) => ({ default: m.ReportsDocumentsPage })),
  'ReportsDocumentsPage'
);
const NotificationsPage = lazyWithRetry(
  () => import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.NotificationsPage })),
  'NotificationsPage'
);
const OrganizationSettingsPage = lazyWithRetry(
  () =>
    import('./pages/AdminSettingsPages.tsx').then((m) => ({
      default: m.OrganizationSettingsPage,
    })),
  'OrganizationSettingsPage'
);
const BillingPage = lazyWithRetry(
  () => import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.BillingPage })),
  'BillingPage'
);
const AuditLogsPage = lazyWithRetry(
  () => import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.AuditLogsPage })),
  'AuditLogsPage'
);
const SuperAdminPage = lazyWithRetry(
  () => import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.SuperAdminPage })),
  'SuperAdminPage'
);
const DriverPortalPage = lazyWithRetry(
  () => import('./pages/DriverPortalPage.tsx').then((m) => ({ default: m.DriverPortalPage })),
  'DriverPortalPage'
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
    },
  },
});

function RouteLoadingFallback() {
  return (
    <div className="space-y-4 py-4">
      <div className="h-8 w-56 rounded-lg bg-white/[0.06] animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="h-24 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
        <div className="h-24 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
        <div className="h-24 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      </div>
      <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
    </div>
  );
}

function RequireAuthenticated({ children }: { children: React.ReactNode }) {
  const { loading, user, activeOrg } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen kenya-ambient-bg flex items-center justify-center text-sm text-slate-200">
        Loading FleetCore workspace...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!activeOrg) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  return (
    <AppErrorBoundary>
      {mapsQuotaExceeded && (
        <div
          role="alert"
          className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3"
        >
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
          <button
            type="button"
            onClick={() => setMapsQuotaExceeded(false)}
            className="text-amber-900/70 hover:text-amber-950 font-semibold text-xs underline shrink-0"
            aria-label="Dismiss Google Maps quota notice"
          >
            Dismiss
          </button>
        </div>
      )}
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <OfflineSyncProvider>
            <BrowserRouter>
              <Suspense fallback={<RouteLoadingFallback />}>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/login" element={<LoginPage mode="login" />} />
                  <Route path="/register" element={<LoginPage mode="register" />} />
                  <Route path="/recover" element={<LoginPage mode="recover" />} />
                  <Route path="/onboarding" element={<OnboardingPage />} />

                  <Route
                    path="/driver"
                    element={
                      <RequireAuthenticated>
                        <DriverPortalPage />
                      </RequireAuthenticated>
                    }
                  />

                  <Route
                    path="/app"
                    element={
                      <RequireAuthenticated>
                        <AppShell />
                      </RequireAuthenticated>
                    }
                  >
                    <Route index element={<Navigate to="/app/dashboard" replace />} />
                    <Route path="dashboard" element={<DashboardPage />} />
                    <Route path="vehicles" element={<VehiclesListPage />} />
                    <Route path="vehicles/:id" element={<VehicleDetailsPage />} />
                    <Route path="drivers" element={<DriversListPage />} />
                    <Route path="drivers/:id" element={<DriverDetailsPage />} />
                    <Route path="trips" element={<TripsListPage />} />
                    <Route path="trips/:id" element={<TripDetailsPage />} />
                    <Route path="route-optimizer" element={<RouteOptimizerPage />} />
                    <Route path="tracking" element={<TrackingPage />} />
                    <Route path="telematics-gateways" element={<TelematicsGatewaysPage />} />
                    <Route path="fuel" element={<FuelExpensesPage />} />
                    <Route path="expenses" element={<FuelExpensesPage />} />
                    <Route path="maintenance" element={<MaintenancePage />} />
                    <Route path="inspections" element={<InspectionsPage />} />
                    <Route path="compliance" element={<ComplianceHubPage />} />
                    <Route path="analytics" element={<AnalyticsPage />} />
                    <Route path="reports" element={<ReportsDocumentsPage />} />
                    <Route path="notifications" element={<NotificationsPage />} />
                    <Route path="settings" element={<OrganizationSettingsPage />} />
                    <Route path="team" element={<OrganizationSettingsPage />} />
                    <Route path="roles" element={<OrganizationSettingsPage />} />
                    <Route path="billing" element={<BillingPage />} />
                    <Route path="audit" element={<AuditLogsPage />} />
                    <Route path="super-admin" element={<SuperAdminPage />} />
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
            <Toaster position="top-right" theme="dark" richColors />
          </OfflineSyncProvider>
        </AuthProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
