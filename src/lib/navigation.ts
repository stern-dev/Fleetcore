import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext.tsx';
import type { Permission } from '../shared/rbac.ts';

export interface EntityRouteTarget {
  to: string;
  permission?: Permission;
  permissionLabel: string;
}

export function resolveEntityRoute(
  entityType?: string | null,
  entityId?: string | null
): EntityRouteTarget {
  const norm = String(entityType || '').toUpperCase();
  const cleanId = entityId ? encodeURIComponent(String(entityId)) : '';

  switch (norm) {
    case 'VEHICLE':
    case 'VEHICLE_ASSIGNMENT':
      return {
        to: cleanId ? `/app/vehicles/${cleanId}` : '/app/vehicles',
        permission: 'vehicles:read',
        permissionLabel: 'Fleet Vehicles',
      };
    case 'DRIVER':
      return {
        to: cleanId ? `/app/drivers/${cleanId}` : '/app/drivers',
        permission: 'drivers:read',
        permissionLabel: 'Drivers',
      };
    case 'TRIP':
      return {
        to: cleanId ? `/app/trips/${cleanId}` : '/app/trips',
        permission: 'trips:read',
        permissionLabel: 'Trips & Dispatch',
      };
    case 'FUEL':
    case 'FUEL_TRANSACTION':
      return {
        to: '/app/fuel',
        permission: 'fuel:read',
        permissionLabel: 'Fuel Control',
      };
    case 'EXPENSE':
      return {
        to: '/app/expenses',
        permission: 'expenses:read',
        permissionLabel: 'Operational Expenses',
      };
    case 'MAINTENANCE':
    case 'MAINTENANCE_SCHEDULE':
      return {
        to: '/app/maintenance',
        permission: 'maintenance:read',
        permissionLabel: 'Maintenance & Workshop',
      };
    case 'INSPECTION':
    case 'INCIDENT':
      return {
        to: '/app/inspections',
        permission: 'inspections:read',
        permissionLabel: 'Inspections & Safety',
      };
    case 'INVOICE':
    case 'BILLING':
      return {
        to: '/app/billing',
        permission: 'billing:manage',
        permissionLabel: 'Billing & M-Pesa',
      };
    case 'DOCUMENT':
      return {
        to: '/app/compliance',
        permission: 'documents:read',
        permissionLabel: 'Compliance Hub',
      };
    case 'COMPLIANCE_REVIEW':
      return {
        to: cleanId ? `/app/compliance?tab=queue&reviewId=${cleanId}` : '/app/compliance?tab=queue',
        permission: 'documents:read',
        permissionLabel: 'Compliance Hub',
      };
    case 'ORGANIZATION':
      return {
        to: '/app/settings',
        permission: 'org:manage',
        permissionLabel: 'Organization Settings',
      };
    default:
      return {
        to: '/app/notifications',
        permissionLabel: 'Notifications',
      };
  }
}

export function useCardNavigate() {
  const navigate = useNavigate();
  const { can } = useAuth();

  return useCallback(
    (target: string | EntityRouteTarget, permission?: Permission, permissionLabel?: string) => {
      const resolved: EntityRouteTarget =
        typeof target === 'string'
          ? { to: target, permission, permissionLabel: permissionLabel || 'this module' }
          : target;

      if (resolved.permission && !can(resolved.permission)) {
        toast.warning(
          `Your current role does not include permission to open ${resolved.permissionLabel}.`
        );
        return;
      }

      if (resolved.to.startsWith('#')) {
        const el = document.getElementById(resolved.to.slice(1));
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }

      navigate(resolved.to);
    },
    [can, navigate]
  );
}
