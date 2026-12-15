import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull().default('FleetCore User'),
    phone: text('phone'),
    avatarUrl: text('avatar_url'),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    emailVerified: boolean('email_verified').notNull().default(true),
    passwordHash: text('password_hash'),
    authProvider: text('auth_provider').notNull().default('GOOGLE'),
    resetTokenHash: text('reset_token_hash'),
    resetTokenExpiresAt: timestamp('reset_token_expires_at'),
    tokenVersion: integer('token_version').notNull().default(1),
    status: text('status').notNull().default('ACTIVE'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_uidx').on(table.email),
    index('users_status_idx').on(table.status),
  ]
);

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    industry: text('industry').notNull().default('Logistics & Freight'),
    country: text('country').notNull().default('Kenya'),
    currency: text('currency').notNull().default('KES'),
    distanceUnit: text('distance_unit').notNull().default('km'),
    fuelUnit: text('fuel_unit').notNull().default('litres'),
    fuelAnomalyThresholdPct: numeric('fuel_anomaly_threshold_pct', { precision: 5, scale: 2 })
      .notNull()
      .default('22.00'),
    registrationPin: text('registration_pin'),
    telematicsGatewayTokenHash: text('telematics_gateway_token_hash'),
    telematicsGatewayPrefix: text('telematics_gateway_prefix'),
    isDemo: boolean('is_demo').notNull().default(false),
    status: text('status').notNull().default('ACTIVE'),
    createdByUid: text('created_by_uid').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('organizations_status_idx').on(table.status),
    index('organizations_demo_idx').on(table.isDemo),
  ]
);

export const departments = pgTable(
  'departments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    costCenterCode: text('cost_center_code'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('departments_org_id_uq').on(table.id, table.organizationId),
    uniqueIndex('departments_org_name_uidx').on(table.organizationId, table.name),
  ]
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('FLEET_MANAGER'),
    departmentId: uuid('department_id'),
    customPermissions: jsonb('custom_permissions').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('ACTIVE'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('memberships_org_user_uidx').on(table.organizationId, table.userId),
    index('memberships_user_status_idx').on(table.userId, table.status),
    index('memberships_org_role_idx').on(table.organizationId, table.role),
    foreignKey({
      name: 'memberships_org_dept_fk',
      columns: [table.departmentId, table.organizationId],
      foreignColumns: [departments.id, departments.organizationId],
    }).onUpdate('cascade'),
  ]
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull().default('DRIVER'),
    departmentId: uuid('department_id'),
    token: text('token').notNull().unique(),
    status: text('status').notNull().default('PENDING'),
    invitedByUserId: integer('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('invitations_org_status_idx').on(table.organizationId, table.status),
    foreignKey({
      name: 'invitations_org_dept_fk',
      columns: [table.departmentId, table.organizationId],
      foreignColumns: [departments.id, departments.organizationId],
    }).onUpdate('cascade'),
  ]
);
