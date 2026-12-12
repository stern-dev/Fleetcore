import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { OfflineSyncProvider } from './context/OfflineSyncContext.tsx';
import { AppErrorBoundary } from './components/ErrorBoundary.tsx';
import { AppShell } from './components/AppShell.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { LoginPage, OnboardingPage } from './pages/AuthPages.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { VehicleDetailsPage, VehiclesListPage } from './pages/VehiclesPages.tsx';
import { DriverDetailsPage, DriversListPage } from './pages/DriversPages.tsx';
import { TripDetailsPage, TripsListPage } from './pages/TripsPages.tsx';
import { TrackingPage } from './pages/TrackingPage.tsx';
import { TelematicsGatewaysPage } from './pages/TelematicsGatewaysPage.tsx';
import { FuelExpensesPage } from './pages/FuelExpensesPage.tsx';
import { InspectionsPage, MaintenancePage } from './pages/MaintenanceInspectionsPage.tsx';
import { AnalyticsPage, ReportsDocumentsPage } from './pages/AnalyticsReportsPage.tsx';
import {
  AuditLogsPage,
  BillingPage,
  NotificationsPage,
  OrganizationSettingsPage,
  SuperAdminPage,
} from './pages/AdminSettingsPages.tsx';
import { DriverPortalPage } from './pages/DriverPortalPage.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
    },
  },
});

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
            </BrowserRouter>
            <Toaster position="top-right" theme="dark" richColors />
          </OfflineSyncProvider>
        </AuthProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
