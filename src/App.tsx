import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { OfflineSyncProvider } from './context/OfflineSyncContext.tsx';
import { AppErrorBoundary } from './components/ErrorBoundary.tsx';
import { AppShell } from './components/AppShell.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { LoginPage, OnboardingPage } from './pages/AuthPages.tsx';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage.tsx').then((m) => ({ default: m.DashboardPage }))
);
const VehiclesListPage = lazy(() =>
  import('./pages/VehiclesPages.tsx').then((m) => ({ default: m.VehiclesListPage }))
);
const VehicleDetailsPage = lazy(() =>
  import('./pages/VehiclesPages.tsx').then((m) => ({ default: m.VehicleDetailsPage }))
);
const DriversListPage = lazy(() =>
  import('./pages/DriversPages.tsx').then((m) => ({ default: m.DriversListPage }))
);
const DriverDetailsPage = lazy(() =>
  import('./pages/DriversPages.tsx').then((m) => ({ default: m.DriverDetailsPage }))
);
const TripsListPage = lazy(() =>
  import('./pages/TripsPages.tsx').then((m) => ({ default: m.TripsListPage }))
);
const TripDetailsPage = lazy(() =>
  import('./pages/TripsPages.tsx').then((m) => ({ default: m.TripDetailsPage }))
);
const TrackingPage = lazy(() =>
  import('./pages/TrackingPage.tsx').then((m) => ({ default: m.TrackingPage }))
);
const TelematicsGatewaysPage = lazy(() =>
  import('./pages/TelematicsGatewaysPage.tsx').then((m) => ({ default: m.TelematicsGatewaysPage }))
);
const FuelExpensesPage = lazy(() =>
  import('./pages/FuelExpensesPage.tsx').then((m) => ({ default: m.FuelExpensesPage }))
);
const MaintenancePage = lazy(() =>
  import('./pages/MaintenanceInspectionsPage.tsx').then((m) => ({ default: m.MaintenancePage }))
);
const InspectionsPage = lazy(() =>
  import('./pages/MaintenanceInspectionsPage.tsx').then((m) => ({ default: m.InspectionsPage }))
);
const ComplianceHubPage = lazy(() =>
  import('./pages/ComplianceHubPage.tsx').then((m) => ({ default: m.ComplianceHubPage }))
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsReportsPage.tsx').then((m) => ({ default: m.AnalyticsPage }))
);
const ReportsDocumentsPage = lazy(() =>
  import('./pages/AnalyticsReportsPage.tsx').then((m) => ({ default: m.ReportsDocumentsPage }))
);
const NotificationsPage = lazy(() =>
  import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.NotificationsPage }))
);
const OrganizationSettingsPage = lazy(() =>
  import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.OrganizationSettingsPage }))
);
const BillingPage = lazy(() =>
  import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.BillingPage }))
);
const AuditLogsPage = lazy(() =>
  import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.AuditLogsPage }))
);
const SuperAdminPage = lazy(() =>
  import('./pages/AdminSettingsPages.tsx').then((m) => ({ default: m.SuperAdminPage }))
);
const DriverPortalPage = lazy(() =>
  import('./pages/DriverPortalPage.tsx').then((m) => ({ default: m.DriverPortalPage }))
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
  return (
    <AppErrorBoundary>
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
