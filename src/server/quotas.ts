import { and, eq, gt, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  invitations,
  memberships,
  organizationSubscriptions,
  subscriptionPlans,
  vehicles,
} from '../db/schema.ts';
import { buildUsageSummary, type OrganizationUsageSummary } from '../shared/planQuotas.ts';
import { AppError } from './errors.ts';

export interface OrganizationQuotaContext {
  hasSubscription: boolean;
  usage: OrganizationUsageSummary;
}

export async function getOrganizationUsageAndLimits(
  organizationId: string,
  options?: { excludePendingInviteId?: string },
): Promise<OrganizationUsageSummary> {
  const ctx = await getOrganizationQuotaContext(organizationId, options);
  return ctx.usage;
}

export async function getOrganizationQuotaContext(
  organizationId: string,
  options?: { excludePendingInviteId?: string },
): Promise<OrganizationQuotaContext> {
  const inviteConditions = [
    eq(invitations.organizationId, organizationId),
    eq(invitations.status, 'PENDING'),
    gt(invitations.expiresAt, new Date()),
  ];
  if (options?.excludePendingInviteId) {
    inviteConditions.push(ne(invitations.id, options.excludePendingInviteId));
  }

  const [[sub], [vehicleRow], [memberRow], [inviteRow]] = await Promise.all([
    db
      .select({ plan: subscriptionPlans })
      .from(organizationSubscriptions)
      .innerJoin(subscriptionPlans, eq(organizationSubscriptions.planId, subscriptionPlans.id))
      .where(eq(organizationSubscriptions.organizationId, organizationId))
      .limit(1),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(vehicles)
      .where(and(eq(vehicles.organizationId, organizationId), eq(vehicles.isArchived, false))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(memberships)
      .where(and(eq(memberships.organizationId, organizationId), eq(memberships.status, 'ACTIVE'))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(invitations)
      .where(and(...inviteConditions)),
  ]);

  const planCode = sub?.plan.code || 'unassigned';
  const planName = sub?.plan.name || 'Standard';
  const vehicleLimit = sub?.plan.vehicleLimit ?? 0;
  const userLimit = sub?.plan.userLimit ?? 0;

  return {
    hasSubscription: Boolean(sub),
    usage: buildUsageSummary({
      planCode,
      planName,
      vehicleCount: Number(vehicleRow?.count ?? 0),
      vehicleLimit,
      activeUserCount: Number(memberRow?.count ?? 0),
      pendingInviteCount: Number(inviteRow?.count ?? 0),
      userLimit,
    }),
  };
}

export async function assertVehicleQuota(organizationId: string): Promise<OrganizationUsageSummary> {
  const { hasSubscription, usage } = await getOrganizationQuotaContext(organizationId);
  if (hasSubscription && !usage.vehicles.unlimited && usage.vehicleCount >= usage.vehicleLimit) {
    throw new AppError(
      403,
      `Vehicle limit (${usage.vehicleLimit}) reached for your ${usage.planName} plan. Upgrade in Billing to add more vehicles.`,
      'PLAN_QUOTA_EXCEEDED',
      {
        resource: 'vehicles',
        current: usage.vehicleCount,
        limit: usage.vehicleLimit,
        planCode: usage.planCode,
        planName: usage.planName,
      },
    );
  }
  return usage;
}

export async function assertUserQuota(
  organizationId: string,
  options?: { excludePendingInviteId?: string },
): Promise<OrganizationUsageSummary> {
  const { hasSubscription, usage } = await getOrganizationQuotaContext(organizationId, options);
  if (hasSubscription && !usage.users.unlimited && usage.userSeatsUsed >= usage.userLimit) {
    throw new AppError(
      403,
      `Team seat limit (${usage.userLimit}) reached for your ${usage.planName} plan (${usage.activeUserCount} active, ${usage.pendingInviteCount} pending). Revoke a pending invite or upgrade in Billing.`,
      'PLAN_QUOTA_EXCEEDED',
      {
        resource: 'users',
        current: usage.userSeatsUsed,
        active: usage.activeUserCount,
        pending: usage.pendingInviteCount,
        limit: usage.userLimit,
        planCode: usage.planCode,
        planName: usage.planName,
      },
    );
  }
  return usage;
}
