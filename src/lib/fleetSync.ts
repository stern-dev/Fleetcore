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
