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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  departments,
  invitations,
  memberships,
  organizations,
  users,
} from './schema/tenancy.ts';

export {
  departments,
  invitations,
  memberships,
  organizations,
  users,
};

export const subscriptionPlans = pgTable('subscription_plans', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  tagline: text('tagline').notNull().default(''),
  monthlyPriceKes: numeric('monthly_price_kes', { precision: 12, scale: 2 }).notNull().default('0.00'),
  vehicleLimit: integer('vehicle_limit').notNull().default(10),
  userLimit: integer('user_limit').notNull().default(10),
  featuresJson: jsonb('features_json').$type<string[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const organizationSubscriptions = pgTable('organization_subscriptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .unique()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  planId: integer('plan_id')
    .notNull()
    .references(() => subscriptionPlans.id),
  status: text('status').notNull().default('TRIAL'),
  trialEndsAt: timestamp('trial_ends_at'),
  currentPeriodStart: timestamp('current_period_start').notNull().defaultNow(),
  currentPeriodEnd: timestamp('current_period_end').notNull(),
  billingEmail: text('billing_email'),
  mpesaPhone: text('mpesa_phone'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    subscriptionId: uuid('subscription_id').references(() => organizationSubscriptions.id, { onDelete: 'set null' }),
    planId: integer('plan_id').references(() => subscriptionPlans.id, { onDelete: 'set null' }),
    invoiceNumber: text('invoice_number').notNull().unique(),
    amountKes: numeric('amount_kes', { precision: 12, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('KES'),
    status: text('status').notNull().default('PENDING'),
    paymentProvider: text('payment_provider').notNull().default('MPESA'),
    providerRef: text('provider_ref'),
    checkoutRequestId: text('checkout_request_id'),
    latestMpesaReceipt: text('latest_mpesa_receipt'),
    lastError: text('last_error'),
    notes: text('notes'),
    issuedAt: timestamp('issued_at').notNull().defaultNow(),
    paidAt: timestamp('paid_at'),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('invoices_org_status_idx').on(table.organizationId, table.status)]
);

export const mpesaTransactions = pgTable(
  'mpesa_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    initiatedByUserId: integer('initiated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    phoneNumber: text('phone_number').notNull(),
    amountKes: numeric('amount_kes', { precision: 12, scale: 2 }).notNull(),
    merchantRequestId: text('merchant_request_id'),
    checkoutRequestId: text('checkout_request_id').notNull().unique(),
    status: text('status').notNull().default('INITIATED'),
    resultCode: integer('result_code'),
    resultDesc: text('result_desc'),
    mpesaReceiptNumber: text('mpesa_receipt_number'),
    transactionDate: text('transaction_date'),
    isSandbox: boolean('is_sandbox').notNull().default(false),
    callbackPayload: jsonb('callback_payload').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('mpesa_tx_org_invoice_idx').on(table.organizationId, table.invoiceId),
    index('mpesa_tx_status_idx').on(table.status),
  ]
);

export const vehicles = pgTable(
  'vehicles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    registrationNumber: text('registration_number').notNull(),
    make: text('make').notNull(),
    model: text('model').notNull(),
    year: integer('year').notNull(),
    category: text('category').notNull().default('Cargo Truck'),
    chassisNumber: text('chassis_number').notNull(),
    engineNumber: text('engine_number').notNull(),
    fuelType: text('fuel_type').notNull().default('Diesel'),
    transmission: text('transmission').notNull().default('Manual'),
    purchaseDate: text('purchase_date'),
    purchasePrice: numeric('purchase_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    currentEstimatedValue: numeric('current_estimated_value', { precision: 14, scale: 2 }).notNull().default('0.00'),
    currentOdometerKm: integer('current_odometer_km').notNull().default(0),
    condition: text('condition').notNull().default('Good'),
    status: text('status').notNull().default('Available'),
    isSafeToOperate: boolean('is_safe_to_operate').notNull().default(true),
    isArchived: boolean('is_archived').notNull().default(false),
    insuranceProvider: text('insurance_provider'),
    insurancePolicyNo: text('insurance_policy_no'),
    insuranceExpiry: text('insurance_expiry'),
    ntsaInspectionExpiry: text('ntsa_inspection_expiry'),
    serviceIntervalKm: integer('service_interval_km').notNull().default(10000),
    nextServiceOdometerKm: integer('next_service_odometer_km').notNull().default(10000),
    nextServiceDate: text('next_service_date'),
    photoUrl: text('photo_url'),
    lastLat: numeric('last_lat', { precision: 9, scale: 6 }),
    lastLng: numeric('last_lng', { precision: 9, scale: 6 }),
    lastSpeedKmh: numeric('last_speed_kmh', { precision: 6, scale: 2 }).default('0'),
    lastLocationSource: text('last_location_source').default('MANUAL'),
    lastLocationAt: timestamp('last_location_at'),
    lastRpm: integer('last_rpm'),
    lastCoolantTempC: numeric('last_coolant_temp_c', { precision: 5, scale: 1 }),
    lastFuelLevelPct: numeric('last_fuel_level_pct', { precision: 5, scale: 1 }),
    lastFuelRateLph: numeric('last_fuel_rate_lph', { precision: 6, scale: 2 }),
    lastInstantKmPerL: numeric('last_instant_km_per_l', { precision: 6, scale: 2 }),
    lastBatteryVoltage: numeric('last_battery_voltage', { precision: 5, scale: 2 }),
    lastEngineLoadPct: numeric('last_engine_load_pct', { precision: 5, scale: 1 }),
    lastTelematicsSource: text('last_telematics_source'),
    lastTelematicsAt: timestamp('last_telematics_at'),
    activeDtcCount: integer('active_dtc_count').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('vehicles_org_reg_uidx').on(table.organizationId, table.registrationNumber),
    foreignKey({
      name: 'vehicles_org_dept_fk',
      columns: [table.departmentId, table.organizationId],
      foreignColumns: [departments.id, departments.organizationId],
    }).onUpdate('cascade'),
  ]
);

export const drivers = pgTable(
  'drivers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    fullName: text('full_name').notNull(),
    email: text('email'),
    phone: text('phone').notNull(),
    nationalId: text('national_id'),
    emergencyContactName: text('emergency_contact_name'),
    emergencyContactPhone: text('emergency_contact_phone'),
    licenceNumber: text('licence_number').notNull(),
    licenceClass: text('licence_class').notNull().default('BCE'),
    licenceExpiry: text('licence_expiry').notNull(),
    availabilityStatus: text('availability_status').notNull().default('Available'),
    safetyScore: numeric('safety_score', { precision: 5, scale: 2 }).notNull().default('96.00'),
    photoUrl: text('photo_url'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('drivers_org_licence_uidx').on(table.organizationId, table.licenceNumber),
    foreignKey({
      name: 'drivers_org_dept_fk',
      columns: [table.departmentId, table.organizationId],
      foreignColumns: [departments.id, departments.organizationId],
    }).onUpdate('cascade'),
  ]
);

export const vehicleAssignments = pgTable('vehicle_assignments', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  vehicleId: uuid('vehicle_id')
    .notNull()
    .references(() => vehicles.id, { onDelete: 'cascade' }),
  driverId: uuid('driver_id')
    .notNull()
    .references(() => drivers.id, { onDelete: 'cascade' }),
  assignedByUserId: integer('assigned_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  startDate: timestamp('start_date').notNull().defaultNow(),
  endDate: timestamp('end_date'),
  isActive: boolean('is_active').notNull().default(true),
  notes: text('notes'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const trips = pgTable(
  'trips',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tripCode: text('trip_code').notNull(),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
    departureLocation: text('departure_location').notNull(),
    destination: text('destination').notNull(),
    departureLat: numeric('departure_lat', { precision: 9, scale: 6 }),
    departureLng: numeric('departure_lng', { precision: 9, scale: 6 }),
    destinationLat: numeric('destination_lat', { precision: 9, scale: 6 }),
    destinationLng: numeric('destination_lng', { precision: 9, scale: 6 }),
    plannedDeparture: timestamp('planned_departure').notNull(),
    plannedArrival: timestamp('planned_arrival').notNull(),
    actualDeparture: timestamp('actual_departure'),
    actualArrival: timestamp('actual_arrival'),
    startOdometerKm: integer('start_odometer_km'),
    endOdometerKm: integer('end_odometer_km'),
    distanceTravelledKm: integer('distance_travelled_km').notNull().default(0),
    purpose: text('purpose').notNull(),
    cargoOrPassengers: text('cargo_or_passengers'),
    status: text('status').notNull().default('REQUESTED'),
    rejectionReason: text('rejection_reason'),
    completionNotes: text('completion_notes'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('trips_org_status_created_idx').on(table.organizationId, table.status, table.createdAt),
    index('trips_org_vehicle_idx').on(table.organizationId, table.vehicleId),
  ]
);

export const tripLocations = pgTable(
  'trip_locations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    lat: numeric('lat', { precision: 9, scale: 6 }).notNull(),
    lng: numeric('lng', { precision: 9, scale: 6 }).notNull(),
    speedKmh: numeric('speed_kmh', { precision: 6, scale: 2 }).default('0'),
    heading: integer('heading').default(0),
    source: text('source').notNull().default('MANUAL'),
    recordedAt: timestamp('recorded_at').notNull().defaultNow(),
  },
  (table) => [
    index('trip_locations_org_trip_time_idx').on(table.organizationId, table.tripId, table.recordedAt),
    index('trip_locations_org_veh_time_idx').on(table.organizationId, table.vehicleId, table.recordedAt),
  ]
);

export const geofences = pgTable('geofences', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  zoneType: text('zone_type').notNull().default('DEPOT'),
  centerLat: numeric('center_lat', { precision: 9, scale: 6 }).notNull(),
  centerLng: numeric('center_lng', { precision: 9, scale: 6 }).notNull(),
  radiusMeters: integer('radius_meters').notNull().default(1500),
  alertOnEntry: boolean('alert_on_entry').notNull().default(true),
  alertOnExit: boolean('alert_on_exit').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const fuelTransactions = pgTable(
  'fuel_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    station: text('station').notNull(),
    fuelType: text('fuel_type').notNull().default('Diesel'),
    litres: numeric('litres', { precision: 10, scale: 2 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 10, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    odometerKm: integer('odometer_km').notNull(),
    previousOdometerKm: integer('previous_odometer_km'),
    calculatedEfficiencyKmPerL: numeric('calculated_efficiency_km_per_l', { precision: 8, scale: 2 }),
    costPerKm: numeric('cost_per_km', { precision: 10, scale: 2 }),
    isAnomaly: boolean('is_anomaly').notNull().default(false),
    anomalyReason: text('anomaly_reason'),
    receiptUrl: text('receipt_url'),
    status: text('status').notNull().default('PENDING'),
    reviewNotes: text('review_notes'),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    purchasedAt: timestamp('purchased_at').notNull().defaultNow(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('fuel_tx_org_veh_time_idx').on(table.organizationId, table.vehicleId, table.purchasedAt),
    index('fuel_tx_org_status_idx').on(table.organizationId, table.status),
  ]
);

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    category: text('category').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('KES'),
    description: text('description').notNull(),
    expenseDate: text('expense_date').notNull(),
    receiptUrl: text('receipt_url'),
    status: text('status').notNull().default('PENDING'),
    rejectionReason: text('rejection_reason'),
    submittedByUserId: integer('submitted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('expenses_org_status_date_idx').on(table.organizationId, table.status, table.expenseDate)]
);

export const maintenanceSchedules = pgTable('maintenance_schedules', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  vehicleId: uuid('vehicle_id')
    .notNull()
    .references(() => vehicles.id, { onDelete: 'cascade' }),
  serviceType: text('service_type').notNull(),
  intervalKm: integer('interval_km'),
  intervalDays: integer('interval_days'),
  lastServiceOdometerKm: integer('last_service_odometer_km').default(0),
  lastServiceDate: text('last_service_date'),
  nextDueOdometerKm: integer('next_due_odometer_km'),
  nextDueDate: text('next_due_date'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const maintenanceRecords = pgTable('maintenance_records', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  vehicleId: uuid('vehicle_id')
    .notNull()
    .references(() => vehicles.id, { onDelete: 'cascade' }),
  maintenanceType: text('maintenance_type').notNull().default('PREVENTIVE'),
  title: text('title').notNull(),
  description: text('description'),
  garageName: text('garage_name').notNull(),
  mechanicName: text('mechanic_name'),
  labourCost: numeric('labour_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
  partsCost: numeric('parts_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
  totalCost: numeric('total_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
  odometerAtServiceKm: integer('odometer_at_service_km'),
  downtimeHours: numeric('downtime_hours', { precision: 8, scale: 2 }).default('0'),
  invoiceRef: text('invoice_ref'),
  status: text('status').notNull().default('REQUESTED'),
  scheduledDate: text('scheduled_date'),
  completedAt: timestamp('completed_at'),
  approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const inspectionTemplates = pgTable('inspection_templates', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  inspectionType: text('inspection_type').notNull().default('PRE_TRIP'),
  checklistSchema: jsonb('checklist_schema')
    .$type<Array<{ key: string; label: string; category: string; critical: boolean }>>()
    .notNull()
    .default([]),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const inspections = pgTable('inspections', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  vehicleId: uuid('vehicle_id')
    .notNull()
    .references(() => vehicles.id, { onDelete: 'cascade' }),
  driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
  tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
  templateId: uuid('template_id').references(() => inspectionTemplates.id, { onDelete: 'set null' }),
  inspectionType: text('inspection_type').notNull().default('PRE_TRIP'),
  odometerKm: integer('odometer_km').notNull(),
  itemsJson: jsonb('items_json')
    .$type<Array<{ key: string; label: string; category: string; status: 'PASS' | 'FAIL' | 'NA'; critical: boolean; notes?: string }>>()
    .notNull()
    .default([]),
  overallResult: text('overall_result').notNull().default('PASS'),
  hasCriticalFailure: boolean('has_critical_failure').notNull().default(false),
  damageNotes: text('damage_notes'),
  photoUrl: text('photo_url'),
  approvalStatus: text('approval_status').notNull().default('PENDING'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  inspectedAt: timestamp('inspected_at').notNull().defaultNow(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const incidents = pgTable('incidents', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  vehicleId: uuid('vehicle_id')
    .notNull()
    .references(() => vehicles.id, { onDelete: 'cascade' }),
  driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
  tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
  severity: text('severity').notNull().default('MEDIUM'),
  title: text('title').notNull(),
  description: text('description').notNull(),
  location: text('location'),
  status: text('status').notNull().default('OPEN'),
  reportedAt: timestamp('reported_at').notNull().defaultNow(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const documents = pgTable('documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  title: text('title').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSizeBytes: integer('file_size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  dataBase64: text('data_base64'),
  expiryDate: text('expiry_date'),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const complianceReviews = pgTable(
  'compliance_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    assetType: text('asset_type').notNull(),
    assetId: uuid('asset_id').notNull(),
    requirementType: text('requirement_type').notNull(),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('PENDING_REVIEW'),
    previousExpiryDate: text('previous_expiry_date'),
    proposedExpiryDate: text('proposed_expiry_date').notNull(),
    approvedExpiryDate: text('approved_expiry_date'),
    referenceNumber: text('reference_number'),
    issuerName: text('issuer_name'),
    submissionNotes: text('submission_notes'),
    submittedByUserId: integer('submitted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    submittedByEmail: text('submitted_by_email'),
    submittedByRole: text('submitted_by_role'),
    submittedAt: timestamp('submitted_at').notNull().defaultNow(),
    reviewerNotes: text('reviewer_notes'),
    reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedByEmail: text('reviewed_by_email'),
    reviewedAt: timestamp('reviewed_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('compliance_reviews_org_status_idx').on(table.organizationId, table.status, table.createdAt),
    index('compliance_reviews_org_asset_idx').on(
      table.organizationId,
      table.assetType,
      table.assetId,
      table.requirementType
    ),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    category: text('category').notNull(),
    severity: text('severity').notNull().default('INFO'),
    title: text('title').notNull(),
    message: text('message').notNull(),
    dedupKey: text('dedup_key'),
    isRead: boolean('is_read').notNull().default(false),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('notifications_org_read_time_idx').on(table.organizationId, table.isRead, table.createdAt),
    index('notifications_org_dedup_idx').on(table.organizationId, table.dedupKey),
  ]
);

export const notificationPreferences = pgTable('notification_preferences', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  inAppEnabled: boolean('in_app_enabled').notNull().default(true),
  emailEnabled: boolean('email_enabled').notNull().default(true),
  smsEnabled: boolean('sms_enabled').notNull().default(false),
  complianceAlerts: boolean('compliance_alerts').notNull().default(true),
  fuelAnomalies: boolean('fuel_anomalies').notNull().default(true),
  tripUpdates: boolean('trip_updates').notNull().default(true),
  maintenanceReminders: boolean('maintenance_reminders').notNull().default(true),
  telematicsAlerts: boolean('telematics_alerts').notNull().default(true),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const organizationNotificationSettings = pgTable('organization_notification_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .unique()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  emailEnabled: boolean('email_enabled').notNull().default(true),
  smsEnabled: boolean('sms_enabled').notNull().default(false),
  autoSendInvites: boolean('auto_send_invites').notNull().default(true),
  autoSendPasswordResets: boolean('auto_send_password_resets').notNull().default(true),
  complianceExpiryEmail: boolean('compliance_expiry_email').notNull().default(true),
  complianceExpirySms: boolean('compliance_expiry_sms').notNull().default(true),
  renewalReviewEmail: boolean('renewal_review_email').notNull().default(true),
  offlineTrackerEmail: boolean('offline_tracker_email').notNull().default(true),
  offlineTrackerSms: boolean('offline_tracker_sms').notNull().default(true),
  maintenanceEmail: boolean('maintenance_email').notNull().default(true),
  fuelAnomalyEmail: boolean('fuel_anomaly_email').notNull().default(false),
  notifyDriverOnLicenceExpiry: boolean('notify_driver_on_licence_expiry').notNull().default(true),
  smsMinSeverity: text('sms_min_severity').notNull().default('CRITICAL'),
  recipientRoles: jsonb('recipient_roles')
    .$type<string[]>()
    .notNull()
    .default(['ORGANIZATION_OWNER', 'FLEET_MANAGER']),
  additionalEmails: jsonb('additional_emails').$type<string[]>().notNull().default([]),
  additionalPhones: jsonb('additional_phones').$type<string[]>().notNull().default([]),
  weeklyDigestEnabled: boolean('weekly_digest_enabled').notNull().default(true),
  weeklyDigestDay: integer('weekly_digest_day').notNull().default(1),
  weeklyDigestHourUtc: integer('weekly_digest_hour_utc').notNull().default(6),
  lastDigestWeekKey: text('last_digest_week_key'),
  lastDigestSentAt: timestamp('last_digest_sent_at'),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const outboundMessages = pgTable(
  'outbound_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
    notificationId: uuid('notification_id').references(() => notifications.id, { onDelete: 'set null' }),
    channel: text('channel').notNull(), // 'EMAIL' | 'SMS'
    eventType: text('event_type').notNull(),
    severity: text('severity').notNull().default('INFO'),
    provider: text('provider').notNull(),
    recipient: text('recipient').notNull(),
    recipientName: text('recipient_name'),
    subject: text('subject'),
    bodyPreview: text('body_preview').notNull(),
    bodyText: text('body_text'),
    isSensitive: boolean('is_sensitive').notNull().default(false),
    status: text('status').notNull(), // 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'SKIPPED_DEMO'
    providerMessageId: text('provider_message_id'),
    errorMessage: text('error_message'),
    dedupKey: text('dedup_key'),
    attemptCount: integer('attempt_count').notNull().default(1),
    triggeredByUserId: integer('triggered_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    sentAt: timestamp('sent_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('outbound_messages_org_created_idx').on(table.organizationId, table.createdAt),
    index('outbound_messages_org_status_idx').on(table.organizationId, table.status, table.channel),
    index('outbound_messages_org_dedup_idx').on(table.organizationId, table.dedupKey),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'set null' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    previousValues: jsonb('previous_values'),
    newValues: jsonb('new_values'),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [index('audit_logs_org_created_idx').on(table.organizationId, table.createdAt)]
);

export const vehicleCatalog = pgTable(
  'vehicle_catalog',
  {
    id: serial('id').primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
    scopeKey: text('scope_key').notNull().unique(),
    make: text('make').notNull(),
    model: text('model').notNull(),
    defaultCategory: text('default_category').notNull().default('Cargo Truck'),
    defaultFuelType: text('default_fuel_type').notNull().default('Diesel'),
    defaultTransmission: text('default_transmission').notNull().default('Manual'),
    segment: text('segment').notNull().default('Commercial Truck'),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('vehicle_catalog_make_model_idx').on(table.make, table.model),
    index('vehicle_catalog_org_idx').on(table.organizationId),
  ]
);

export const telematicsSamples = pgTable(
  'telematics_samples',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    source: text('source').notNull().default('SIMULATED'),
    rpm: integer('rpm').notNull().default(0),
    speedKmh: numeric('speed_kmh', { precision: 6, scale: 2 }).notNull().default('0'),
    coolantTempC: numeric('coolant_temp_c', { precision: 5, scale: 1 }),
    intakeTempC: numeric('intake_temp_c', { precision: 5, scale: 1 }),
    engineLoadPct: numeric('engine_load_pct', { precision: 5, scale: 1 }),
    throttlePct: numeric('throttle_pct', { precision: 5, scale: 1 }),
    mafGramsPerSec: numeric('maf_grams_per_sec', { precision: 7, scale: 2 }),
    fuelRateLph: numeric('fuel_rate_lph', { precision: 6, scale: 2 }),
    instantKmPerL: numeric('instant_km_per_l', { precision: 6, scale: 2 }),
    fuelLevelPct: numeric('fuel_level_pct', { precision: 5, scale: 1 }),
    batteryVoltage: numeric('battery_voltage', { precision: 5, scale: 2 }),
    odometerKm: integer('odometer_km'),
    milOn: boolean('mil_on').notNull().default(false),
    activeDtcsJson: jsonb('active_dtcs_json').$type<string[]>().notNull().default([]),
    rawFrameHex: text('raw_frame_hex'),
    recordedAt: timestamp('recorded_at').notNull().defaultNow(),
  },
  (table) => [
    index('telematics_samples_org_veh_time_idx').on(table.organizationId, table.vehicleId, table.recordedAt),
  ]
);

export const telematicsAlerts = pgTable(
  'telematics_alerts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    sampleId: uuid('sample_id').references(() => telematicsSamples.id, { onDelete: 'set null' }),
    alertType: text('alert_type').notNull(),
    severity: text('severity').notNull().default('WARNING'),
    dtcCode: text('dtc_code'),
    title: text('title').notNull(),
    description: text('description').notNull(),
    metricValue: text('metric_value'),
    source: text('source').notNull().default('SIMULATED'),
    status: text('status').notNull().default('ACTIVE'),
    maintenanceRecordId: uuid('maintenance_record_id').references(() => maintenanceRecords.id, { onDelete: 'set null' }),
    acknowledgedByUserId: integer('acknowledged_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('telematics_alerts_org_veh_status_idx').on(table.organizationId, table.vehicleId, table.status),
    index('telematics_alerts_org_status_idx').on(table.organizationId, table.status),
  ]
);

export const telematicsGateways = pgTable(
  'telematics_gateways',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    providerPreset: text('provider_preset').notNull().default('GENERIC'),
    description: text('description'),
    tokenHash: text('token_hash').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    hmacEnabled: boolean('hmac_enabled').notNull().default(false),
    hmacSecret: text('hmac_secret'),
    hmacSecretPrefix: text('hmac_secret_prefix'),
    ipAllowlist: jsonb('ip_allowlist').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('ACTIVE'),
    lastDeliveryAt: timestamp('last_delivery_at'),
    deliveryCount: integer('delivery_count').notNull().default(0),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('telematics_gateways_org_slug_uidx').on(table.organizationId, table.slug),
    uniqueIndex('telematics_gateways_token_hash_uidx').on(table.tokenHash),
    index('telematics_gateways_org_status_idx').on(table.organizationId, table.status),
  ]
);

export const telematicsGatewayDevices = pgTable(
  'telematics_gateway_devices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    gatewayId: uuid('gateway_id').references(() => telematicsGateways.id, { onDelete: 'set null' }),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    externalDeviceId: text('external_device_id').notNull(),
    hardwareModel: text('hardware_model'),
    firmwareVersion: text('firmware_version'),
    isActive: boolean('is_active').notNull().default(true),
    lastSeenAt: timestamp('last_seen_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('telematics_gw_devices_org_ext_uidx').on(table.organizationId, table.externalDeviceId),
    index('telematics_gw_devices_org_veh_idx').on(table.organizationId, table.vehicleId),
  ]
);

export const telematicsGatewayDeliveries = pgTable(
  'telematics_gateway_deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    gatewayId: uuid('gateway_id').references(() => telematicsGateways.id, { onDelete: 'set null' }),
    gatewayName: text('gateway_name'),
    gatewaySlug: text('gateway_slug'),
    endpointPath: text('endpoint_path').notNull(),
    httpStatus: integer('http_status').notNull(),
    outcome: text('outcome').notNull(),
    sourceIp: text('source_ip'),
    externalDeviceId: text('external_device_id'),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    vehicleReg: text('vehicle_reg'),
    framesIngested: integer('frames_ingested').notNull().default(0),
    alertsTriggered: integer('alerts_triggered').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    isTest: boolean('is_test').notNull().default(false),
    errorMessage: text('error_message'),
    payloadSummary: text('payload_summary'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('telematics_gw_deliveries_org_time_idx').on(table.organizationId, table.createdAt),
    index('telematics_gw_deliveries_gw_time_idx').on(table.gatewayId, table.createdAt),
  ]
);

export const telematicsFirmwareReleases = pgTable(
  'telematics_firmware_releases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vendor: text('vendor').notNull(), // 'TELTONIKA' | 'QUECLINK'
    hardwareModel: text('hardware_model').notNull(),
    version: text('version').notNull(),
    downloadUrl: text('download_url').notNull(),
    checksumSha256: text('checksum_sha256').notNull(),
    fileSizeKb: integer('file_size_kb').notNull().default(512),
    releaseNotes: text('release_notes'),
    isRecommended: boolean('is_recommended').notNull().default(false),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('telematics_fw_releases_org_ver_uidx').on(
      table.organizationId,
      table.vendor,
      table.hardwareModel,
      table.version
    ),
    index('telematics_fw_releases_org_vendor_idx').on(table.organizationId, table.vendor),
  ]
);

export const telematicsOtaRollouts = pgTable(
  'telematics_ota_rollouts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    releaseId: uuid('release_id')
      .notNull()
      .references(() => telematicsFirmwareReleases.id, { onDelete: 'cascade' }),
    gatewayId: uuid('gateway_id').references(() => telematicsGateways.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    status: text('status').notNull().default('CANARY_ACTIVE'),
    canaryPct: integer('canary_pct').notNull().default(20),
    failureThresholdPct: integer('failure_threshold_pct').notNull().default(25),
    scheduledFor: timestamp('scheduled_for'),
    startedAt: timestamp('started_at'),
    promotedAt: timestamp('promoted_at'),
    completedAt: timestamp('completed_at'),
    haltedReason: text('halted_reason'),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('telematics_ota_rollouts_org_status_idx').on(table.organizationId, table.status),
    index('telematics_ota_rollouts_org_time_idx').on(table.organizationId, table.createdAt),
  ]
);

export const telematicsOtaJobs = pgTable(
  'telematics_ota_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    rolloutId: uuid('rollout_id')
      .notNull()
      .references(() => telematicsOtaRollouts.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => telematicsGatewayDevices.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    ring: text('ring').notNull().default('CANARY'), // 'CANARY' | 'FLEET_BATCH'
    status: text('status').notNull().default('QUEUED'),
    previousVersion: text('previous_version'),
    targetVersion: text('target_version').notNull(),
    reportedVersion: text('reported_version'),
    commandPayload: text('command_payload').notNull(),
    errorMessage: text('error_message'),
    attempts: integer('attempts').notNull().default(0),
    dispatchedAt: timestamp('dispatched_at'),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('telematics_ota_jobs_rollout_device_uidx').on(table.rolloutId, table.deviceId),
    index('telematics_ota_jobs_org_dev_status_idx').on(table.organizationId, table.deviceId, table.status),
    index('telematics_ota_jobs_org_rollout_idx').on(table.organizationId, table.rolloutId, table.ring),
  ]
);

export const telematicsCanPidMappings = pgTable(
  'telematics_can_pid_mappings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    manufacturer: text('manufacturer').notNull().default('GENERIC_J1939'),
    protocolMode: text('protocol_mode').notNull().default('J1939_PGN'), // 'J1939_PGN' | 'CAN_ID' | 'OBD_MODE22'
    matchIdentifier: text('match_identifier').notNull(),
    targetMetric: text('target_metric').notNull(),
    j1939Pgn: integer('j1939_pgn'),
    j1939Spn: integer('j1939_spn'),
    startByte: integer('start_byte').notNull().default(0),
    byteLength: integer('byte_length').notNull().default(2),
    endianness: text('endianness').notNull().default('LITTLE_ENDIAN'), // 'LITTLE_ENDIAN' | 'BIG_ENDIAN'
    bitMaskHex: text('bit_mask_hex'),
    bitShift: integer('bit_shift').notNull().default(0),
    signed: boolean('signed').notNull().default(false),
    scale: numeric('scale', { precision: 14, scale: 6 }).notNull().default('1'),
    offset: numeric('offset', { precision: 14, scale: 6 }).notNull().default('0'),
    minValid: numeric('min_valid', { precision: 14, scale: 4 }),
    maxValid: numeric('max_valid', { precision: 14, scale: 4 }),
    sampleFrameHex: text('sample_frame_hex'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    hitCount: integer('hit_count').notNull().default(0),
    lastMatchedAt: timestamp('last_matched_at'),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('telematics_can_pid_org_active_idx').on(table.organizationId, table.isActive),
    index('telematics_can_pid_org_metric_idx').on(table.organizationId, table.targetMetric),
  ]
);

export const routePlans = pgTable(
  'route_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    status: text('status').notNull().default('SAVED'), // 'SAVED' | 'DISPATCHED' | 'ARCHIVED'
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    objective: text('objective').notNull().default('BALANCED'), // 'BALANCED' | 'FASTEST' | 'FUEL_SAVER'
    regionScope: text('region_scope').notNull().default('KE'), // 'KE' | 'EA'
    returnToDepot: boolean('return_to_depot').notNull().default(false),
    tollPolicy: text('toll_policy').notNull().default('COMPARE'), // 'COMPARE' | 'ALLOW' | 'AVOID'
    avoidHighways: boolean('avoid_highways').notNull().default(false),
    avoidFerries: boolean('avoid_ferries').notNull().default(false),
    plannedDepartureAt: timestamp('planned_departure_at'),
    fuelEfficiencyKmPerL: numeric('fuel_efficiency_km_per_l', { precision: 8, scale: 2 }).notNull().default('7.50'),
    fuelPricePerLitre: numeric('fuel_price_per_litre', { precision: 10, scale: 2 }).notNull().default('178.00'),
    estimatedTollAllowance: numeric('estimated_toll_allowance', { precision: 10, scale: 2 }).notNull().default('0.00'),
    selectedOptionKey: text('selected_option_key'),
    aiBriefJson: jsonb('ai_brief_json'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('route_plans_org_status_created_idx').on(table.organizationId, table.status, table.createdAt),
    index('route_plans_org_trip_idx').on(table.organizationId, table.tripId),
  ]
);

export const routePlanStops = pgTable(
  'route_plan_stops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    routePlanId: uuid('route_plan_id')
      .notNull()
      .references(() => routePlans.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // 'ORIGIN' | 'STOP' | 'DESTINATION'
    inputOrder: integer('input_order').notNull(),
    optimizedOrder: integer('optimized_order').notNull(),
    label: text('label').notNull(),
    address: text('address'),
    placeId: text('place_id'),
    geofenceId: uuid('geofence_id').references(() => geofences.id, { onDelete: 'set null' }),
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lng: numeric('lng', { precision: 9, scale: 6 }),
    coordsSource: text('coords_source').notNull().default('GOOGLE_PLACES'), // 'GEOFENCE' | 'GOOGLE_PLACES'
    coordsCachedAt: timestamp('coords_cached_at'),
    priority: text('priority').notNull().default('NORMAL'), // 'HIGH' | 'NORMAL' | 'LOW'
    windowStart: text('window_start'), // 'HH:MM'
    windowEnd: text('window_end'), // 'HH:MM'
    serviceMinutes: integer('service_minutes').notNull().default(15),
    notes: text('notes'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('route_plan_stops_org_plan_order_idx').on(table.organizationId, table.routePlanId, table.optimizedOrder),
  ]
);

export const tripStops = pgTable(
  'trip_stops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    sequenceOrder: integer('sequence_order').notNull(),
    role: text('role').notNull(), // 'ORIGIN' | 'STOP' | 'DESTINATION'
    label: text('label').notNull(),
    address: text('address'),
    placeId: text('place_id'),
    geofenceId: uuid('geofence_id').references(() => geofences.id, { onDelete: 'set null' }),
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lng: numeric('lng', { precision: 9, scale: 6 }),
    coordsSource: text('coords_source').notNull().default('GOOGLE_PLACES'), // 'GEOFENCE' | 'GOOGLE_PLACES'
    coordsCachedAt: timestamp('coords_cached_at'),
    priority: text('priority').notNull().default('NORMAL'), // 'HIGH' | 'NORMAL' | 'LOW'
    windowStart: text('window_start'),
    windowEnd: text('window_end'),
    serviceMinutes: integer('service_minutes').notNull().default(15),
    plannedEtaAt: timestamp('planned_eta_at'),
    status: text('status').notNull().default('PENDING'), // 'PENDING' | 'ARRIVED' | 'COMPLETED' | 'SKIPPED'
    arrivedAt: timestamp('arrived_at'),
    completedAt: timestamp('completed_at'),
    driverNotes: text('driver_notes'),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('trip_stops_org_trip_seq_idx').on(table.organizationId, table.tripId, table.sequenceOrder),
  ]
);


