import type { QueryClient } from '@tanstack/react-query';

const ODOMETER_SYNC_QUERY_KEYS = [
  'vehicles',
  'vehicles-fe',
  'vehicles-insp',
  'vehicles-maint',
  'driver-vehicles',
  'vehicle-detail',
  'fuel-logs',
  'expenses-list',
  'trips',
  'driver-trips',
  'trip-detail',
  'maintenance',
  'inspections',
  'dashboard-overview',
  'tracking-fleet',
  'telematics-fleet',
  'telematics-vehicle',
] as const;

export function invalidateFleetOdometerQueries(qc: QueryClient) {
  for (const key of ODOMETER_SYNC_QUERY_KEYS) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

const COMPLIANCE_SYNC_QUERY_KEYS = [
  'compliance-overview',
  'compliance-analytics',
  'compliance-asset',
  'compliance-my-licence',
  'vehicles',
  'vehicles-dispatch',
  'vehicle-detail',
  'drivers',
  'drivers-dispatch',
  'driver-detail',
  'documents',
  'notifications-page',
  'notifications-badge',
  'dashboard-overview',
] as const;

export function invalidateComplianceQueries(qc: QueryClient) {
  for (const key of COMPLIANCE_SYNC_QUERY_KEYS) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}
