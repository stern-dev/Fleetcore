import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  complianceReviews,
  departments,
  drivers,
  expenses,
  fuelTransactions,
  geofences,
  incidents,
  inspectionTemplates,
  inspections,
  invoices,
  maintenanceRecords,
  maintenanceSchedules,
  memberships,
  notifications,
  organizationSubscriptions,
  organizations,
  subscriptionPlans,
  tripLocations,
  trips,
  users,
  vehicleAssignments,
  vehicleCatalog,
  vehicles,
} from '../db/schema.ts';
import type { RoleKey } from '../shared/rbac.ts';
import { buildCatalogScopeKey, KENYAN_LOGISTICS_CATALOG } from '../shared/vehicleCatalog.ts';

let plansSeedPromise: Promise<void> | null = null;
let catalogSeedPromise: Promise<void> | null = null;
let demoSeedPromise: Promise<string> | null = null;
const demoComplianceSeedPromises = new Map<string, Promise<void>>();

export const DEMO_ORG_SLUG = 'savanna-freight-kenya';

export const DEMO_ROLE_USERS: Record<RoleKey, { uid: string; email: string; fullName: string }> = {
  SUPER_ADMIN: {
    uid: 'demo-super-admin',
    email: 'superadmin@fleetcore.africa',
    fullName: 'Amina Mwangi (Platform Admin)',
  },
  ORGANIZATION_OWNER: {
    uid: 'demo-org-owner',
    email: 'director@savannafreight.co.ke',
    fullName: 'Wanjiru Kamau (Managing Director)',
  },
  FLEET_MANAGER: {
    uid: 'demo-fleet-manager',
    email: 'fleet@savannafreight.co.ke',
    fullName: 'David Njoroge (Fleet Manager)',
  },
  OPERATIONS_MANAGER: {
    uid: 'demo-ops-manager',
    email: 'dispatch@savannafreight.co.ke',
    fullName: 'Peter Otieno (Operations Lead)',
  },
  FINANCE_OFFICER: {
    uid: 'demo-finance-officer',
    email: 'finance@savannafreight.co.ke',
    fullName: 'Mercy Chebet (Finance Officer)',
  },
  MAINTENANCE_OFFICER: {
    uid: 'demo-maintenance-officer',
    email: 'workshop@savannafreight.co.ke',
    fullName: 'Josephat Kioko (Chief Mechanic)',
  },
  DRIVER: {
    uid: 'demo-driver',
    email: 's.kiprop@savannafreight.co.ke',
    fullName: 'Samuel Kiprop (Senior Driver)',
  },
  AUDITOR: {
    uid: 'demo-auditor',
    email: 'audit@savannafreight.co.ke',
    fullName: 'Beatrice Muthoni (Compliance Auditor)',
  },
};

export async function ensurePlansSeeded() {
  if (!plansSeedPromise) {
    plansSeedPromise = (async () => {
      const existing = await db.select().from(subscriptionPlans).limit(1);
      if (existing.length > 0) return;

      await db.insert(subscriptionPlans).values([
        {
          code: 'starter',
          name: 'Starter',
          tagline: 'For growing local delivery teams',
          monthlyPriceKes: '2500.00',
          vehicleLimit: 10,
          userLimit: 8,
          featuresJson: [
            'Up to 10 vehicles & 8 team members',
            'Trip dispatch & driver profiles',
            'Fuel logs & expense tracking (KES)',
            'Pre-trip digital inspections',
          ],
          isActive: true,
        },
        {
          code: 'business',
          name: 'Business',
          tagline: 'For regional Kenyan logistics fleets',
          monthlyPriceKes: '6500.00',
          vehicleLimit: 35,
          userLimit: 25,
          featuresJson: [
            'Up to 35 vehicles & 25 users',
            'Live map tracking & geofences',
            'Preventive maintenance alerts',
            'PDF/CSV exports & anomaly detection',
          ],
          isActive: true,
        },
        {
          code: 'professional',
          name: 'Professional',
          tagline: 'For scaling multi-depot operations',
          monthlyPriceKes: '12500.00',
          vehicleLimit: 120,
          userLimit: 75,
          featuresJson: [
            'Up to 120 vehicles & 75 users',
            'Hardware GPS ingest & WebSocket stream',
            'Department cost-center analytics',
            'Immutable audit logs & RBAC',
          ],
          isActive: true,
        },
        {
          code: 'enterprise',
          name: 'Enterprise',
          tagline: 'Custom contracts for national carriers & NGOs',
          monthlyPriceKes: '35000.00',
          vehicleLimit: 1000,
          userLimit: 500,
          featuresJson: [
            'Unlimited fleet scaling & custom SLAs',
            'Dedicated M-Pesa Daraja billing',
            'Custom inspection templates & API access',
            'Multi-country currency support',
          ],
          isActive: true,
        },
      ]);
    })();
  }
  await plansSeedPromise;
}

export async function ensureVehicleCatalogSeeded() {
  if (!catalogSeedPromise) {
    catalogSeedPromise = (async () => {
      const rows = KENYAN_LOGISTICS_CATALOG.map((item) => ({
        organizationId: null,
        scopeKey: buildCatalogScopeKey(null, item.make, item.model),
        make: item.make,
        model: item.model,
        defaultCategory: item.defaultCategory,
        defaultFuelType: item.defaultFuelType,
        defaultTransmission: item.defaultTransmission,
        segment: item.segment,
        isSystem: true,
      }));
      await db.insert(vehicleCatalog).values(rows).onConflictDoNothing({
        target: vehicleCatalog.scopeKey,
      });
    })().catch((err) => {
      catalogSeedPromise = null;
      throw err;
    });
  }
  await catalogSeedPromise;
}

export async function ensureDemoWorkspaceSeeded(): Promise<string> {
  await Promise.all([ensurePlansSeeded(), ensureVehicleCatalogSeeded()]);

  if (!demoSeedPromise) {
    demoSeedPromise = (async () => {
      const [existingOrg] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.slug, DEMO_ORG_SLUG))
        .limit(1);

      if (existingOrg) {
        await ensureDemoComplianceReviewsSeeded(existingOrg.id);
        return existingOrg.id;
      }

      // 1. Create Demo Organization
      const [org] = await db
        .insert(organizations)
        .values({
          name: 'Savanna Freight & Logistics Ltd',
          slug: DEMO_ORG_SLUG,
          industry: 'Regional Freight & Cold-Chain Distribution',
          country: 'Kenya',
          currency: 'KES',
          distanceUnit: 'km',
          fuelUnit: 'litres',
          fuelAnomalyThresholdPct: '22.00',
          registrationPin: 'P051948271K',
          isDemo: true,
          status: 'ACTIVE',
          createdByUid: DEMO_ROLE_USERS.ORGANIZATION_OWNER.uid,
        })
        .returning();

      // 2. Create Demo Users & Memberships
      const userIdByRole: Partial<Record<RoleKey, number>> = {};
      for (const [roleKey, profile] of Object.entries(DEMO_ROLE_USERS) as Array<[RoleKey, typeof DEMO_ROLE_USERS.DRIVER]>) {
        const [u] = await db
          .insert(users)
          .values({
            uid: profile.uid,
            email: profile.email,
            fullName: profile.fullName,
            avatarUrl: roleKey === 'ORGANIZATION_OWNER' ? '/src/assets/images/avatar_fleet_manager_1796553183499.jpg' : null,
            isSuperAdmin: roleKey === 'SUPER_ADMIN',
            emailVerified: true,
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: { email: profile.email, fullName: profile.fullName },
          })
          .returning();
        userIdByRole[roleKey] = u.id;
      }

      // 3. Departments
      const [deptLongHaul, deptLastMile, deptField, deptExec] = await db
        .insert(departments)
        .values([
          { organizationId: org.id, name: 'Mombasa-Nairobi Corridor', costCenterCode: 'CC-LH-01' },
          { organizationId: org.id, name: 'Nairobi Last-Mile', costCenterCode: 'CC-LM-02' },
          { organizationId: org.id, name: 'Rift Valley Engineering', costCenterCode: 'CC-ENG-03' },
          { organizationId: org.id, name: 'Executive & Compliance', costCenterCode: 'CC-EXE-04' },
        ])
        .returning();

      for (const [roleKey, userId] of Object.entries(userIdByRole) as Array<[RoleKey, number]>) {
        await db.insert(memberships).values({
          organizationId: org.id,
          userId,
          role: roleKey,
          departmentId: roleKey === 'DRIVER' ? deptLongHaul.id : deptExec.id,
          status: 'ACTIVE',
        });
      }

      // 4. Subscription
      const [proPlan] = await db
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.code, 'professional'))
        .limit(1);

      if (proPlan) {
        const now = new Date();
        const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const [sub] = await db
          .insert(organizationSubscriptions)
          .values({
            organizationId: org.id,
            planId: proPlan.id,
            status: 'ACTIVE',
            currentPeriodStart: now,
            currentPeriodEnd: nextMonth,
            billingEmail: 'accounts@savannafreight.co.ke',
            mpesaPhone: '+254712000440',
          })
          .returning();

        await db.insert(invoices).values({
          organizationId: org.id,
          subscriptionId: sub.id,
          invoiceNumber: 'INV-FC-2026-001',
          amountKes: '12500.00',
          currency: 'KES',
          status: 'PAID',
          paymentProvider: 'MPESA',
          providerRef: 'UCJ84K92LP',
          notes: 'Professional monthly renewal (Seeded Demo Invoice)',
          paidAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000),
        });
      }

      // 5. Vehicles (Kenyan Plates & Compliance dates)
      const in12Days = new Date(Date.now() + 12 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const in90Days = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const in180Days = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      const seededVehicles = await db
        .insert(vehicles)
        .values([
          {
            organizationId: org.id,
            departmentId: deptLongHaul.id,
            registrationNumber: 'KDK 418M',
            make: 'Isuzu',
            model: 'FTR 10-Ton Box',
            year: 2022,
            category: 'Cargo Truck',
            chassisNumber: 'JAANPR75HN7104819',
            engineNumber: '4HK1-893204',
            fuelType: 'Diesel',
            transmission: 'Manual',
            purchaseDate: '2022-04-15',
            purchasePrice: '6850000.00',
            currentEstimatedValue: '5400000.00',
            currentOdometerKm: 114280,
            condition: 'Excellent',
            status: 'Available',
            isSafeToOperate: true,
            insuranceProvider: 'Jubilee Allianz Kenya',
            insurancePolicyNo: 'JAK-COM-88412',
            insuranceExpiry: in180Days,
            ntsaInspectionExpiry: in90Days,
            serviceIntervalKm: 10000,
            nextServiceOdometerKm: 120000,
            nextServiceDate: in90Days,
            photoUrl: '/src/assets/images/fleet_vehicle_truck_1796553183071.jpg',
            lastLat: '-1.321900',
            lastLng: '36.890200',
            lastSpeedKmh: '0',
            lastLocationSource: 'SIMULATED',
            lastLocationAt: new Date(),
          },
          {
            organizationId: org.id,
            departmentId: deptLastMile.id,
            registrationNumber: 'KDM 902P',
            make: 'Mercedes-Benz',
            model: 'Sprinter 316 CDI',
            year: 2023,
            category: 'Delivery Van',
            chassisNumber: 'W1V9076332P412981',
            engineNumber: 'OM651-990412',
            fuelType: 'Diesel',
            transmission: 'Automatic',
            purchaseDate: '2023-06-10',
            purchasePrice: '5900000.00',
            currentEstimatedValue: '4950000.00',
            currentOdometerKm: 68420,
            condition: 'Excellent',
            status: 'On Trip',
            isSafeToOperate: true,
            insuranceProvider: 'APA Insurance',
            insurancePolicyNo: 'APA-MOT-22194',
            insuranceExpiry: in12Days,
            ntsaInspectionExpiry: in90Days,
            serviceIntervalKm: 10000,
            nextServiceOdometerKm: 70000,
            nextServiceDate: in12Days,
            photoUrl: '/src/assets/images/fleet_vehicle_van_1796553182597.jpg',
            lastLat: '-2.689700',
            lastLng: '38.167200',
            lastSpeedKmh: '78.4',
            lastLocationSource: 'SIMULATED',
            lastLocationAt: new Date(),
          },
          {
            organizationId: org.id,
            departmentId: deptField.id,
            registrationNumber: 'KDL 114N',
            make: 'Ford',
            model: 'Ranger Wildtrak 4x4',
            year: 2023,
            category: 'Utility Pickup',
            chassisNumber: 'AFAPXXMJ2PN710224',
            engineNumber: 'YN2Q-441802',
            fuelType: 'Diesel',
            transmission: 'Automatic',
            purchaseDate: '2023-02-19',
            purchasePrice: '6150000.00',
            currentEstimatedValue: '5100000.00',
            currentOdometerKm: 52190,
            condition: 'Good',
            status: 'Assigned',
            isSafeToOperate: true,
            insuranceProvider: 'Britam General',
            insurancePolicyNo: 'BRI-FLE-77319',
            insuranceExpiry: in90Days,
            ntsaInspectionExpiry: in180Days,
            serviceIntervalKm: 10000,
            nextServiceOdometerKm: 60000,
            nextServiceDate: in90Days,
            photoUrl: '/src/assets/images/fleet_vehicle_pickup_1796553182829.jpg',
            lastLat: '-1.264700',
            lastLng: '36.804500',
            lastSpeedKmh: '24.0',
            lastLocationSource: 'MANUAL',
            lastLocationAt: new Date(),
          },
          {
            organizationId: org.id,
            departmentId: deptLongHaul.id,
            registrationNumber: 'KDJ 771K',
            make: 'Scania',
            model: 'P360 Prime Mover',
            year: 2021,
            category: 'Heavy Freight',
            chassisNumber: 'YS2P4X20005612904',
            engineNumber: 'DC13-774129',
            fuelType: 'Diesel',
            transmission: 'Automatic',
            purchaseDate: '2021-09-01',
            purchasePrice: '12400000.00',
            currentEstimatedValue: '9200000.00',
            currentOdometerKm: 198450,
            condition: 'Good',
            status: 'On Trip',
            isSafeToOperate: true,
            insuranceProvider: 'UAP Old Mutual',
            insurancePolicyNo: 'UAP-HV-90124',
            insuranceExpiry: in180Days,
            ntsaInspectionExpiry: in12Days,
            serviceIntervalKm: 15000,
            nextServiceOdometerKm: 200000,
            nextServiceDate: in12Days,
            photoUrl: '/src/assets/images/fleet_vehicle_truck_1796553183071.jpg',
            lastLat: '-0.303100',
            lastLng: '36.080000',
            lastSpeedKmh: '64.2',
            lastLocationSource: 'SIMULATED',
            lastLocationAt: new Date(),
          },
          {
            organizationId: org.id,
            departmentId: deptField.id,
            registrationNumber: 'KDN 305G',
            make: 'Toyota',
            model: 'Hilux Double Cab',
            year: 2024,
            category: 'Utility Pickup',
            chassisNumber: 'AHTKB3CD202184920',
            engineNumber: '1GD-FTV-88120',
            fuelType: 'Diesel',
            transmission: 'Manual',
            purchaseDate: '2024-01-20',
            purchasePrice: '5750000.00',
            currentEstimatedValue: '5350000.00',
            currentOdometerKm: 39810,
            condition: 'Under Repair',
            status: 'Under Maintenance',
            isSafeToOperate: true,
            insuranceProvider: 'CIC General',
            insurancePolicyNo: 'CIC-MV-55201',
            insuranceExpiry: in180Days,
            ntsaInspectionExpiry: in180Days,
            serviceIntervalKm: 10000,
            nextServiceOdometerKm: 40000,
            nextServiceDate: in12Days,
            photoUrl: '/src/assets/images/fleet_vehicle_pickup_1796553182829.jpg',
            lastLat: '-1.307500',
            lastLng: '36.847300',
            lastSpeedKmh: '0',
            lastLocationSource: 'MANUAL',
            lastLocationAt: new Date(),
          },
          {
            organizationId: org.id,
            departmentId: deptLastMile.id,
            registrationNumber: 'KDH 612F',
            make: 'Mitsubishi',
            model: 'Canter FE85',
            year: 2020,
            category: 'Distribution Truck',
            chassisNumber: 'JL6BNE6H2LK008142',
            engineNumber: '4M50-221984',
            fuelType: 'Diesel',
            transmission: 'Manual',
            purchaseDate: '2020-11-11',
            purchasePrice: '4800000.00',
            currentEstimatedValue: '3150000.00',
            currentOdometerKm: 164900,
            condition: 'Needs Brake Service',
            status: 'Out of Service',
            isSafeToOperate: false,
            insuranceProvider: 'Jubilee Allianz Kenya',
            insurancePolicyNo: 'JAK-COM-41029',
            insuranceExpiry: in90Days,
            ntsaInspectionExpiry: in90Days,
            serviceIntervalKm: 10000,
            nextServiceOdometerKm: 165000,
            nextServiceDate: in12Days,
            photoUrl: '/src/assets/images/fleet_vehicle_van_1796553182597.jpg',
            lastLat: '-4.022100',
            lastLng: '39.619400',
            lastSpeedKmh: '0',
            lastLocationSource: 'MANUAL',
            lastLocationAt: new Date(),
          },
        ])
        .returning();

      const [vIsuzu, vSprinter, vRanger, vScania, vHilux, vCanter] = seededVehicles;

      // 6. Drivers
      const seededDrivers = await db
        .insert(drivers)
        .values([
          {
            organizationId: org.id,
            userId: userIdByRole.DRIVER,
            departmentId: deptLongHaul.id,
            fullName: 'Samuel Kiprop',
            email: 's.kiprop@savannafreight.co.ke',
            phone: '+254 712 340 918',
            nationalId: '28941203',
            emergencyContactName: 'Esther Kiprop',
            emergencyContactPhone: '+254 720 884 112',
            licenceNumber: 'DL-KE-884120',
            licenceClass: 'BCE',
            licenceExpiry: in180Days,
            availabilityStatus: 'On Trip',
            safetyScore: '98.40',
          },
          {
            organizationId: org.id,
            departmentId: deptLastMile.id,
            fullName: 'Grace Wanjiku',
            email: 'g.wanjiku@savannafreight.co.ke',
            phone: '+254 722 891 405',
            nationalId: '31048219',
            emergencyContactName: 'James Mwangi',
            emergencyContactPhone: '+254 722 104 900',
            licenceNumber: 'DL-KE-774319',
            licenceClass: 'BCE',
            licenceExpiry: in90Days,
            availabilityStatus: 'Available',
            safetyScore: '97.20',
          },
          {
            organizationId: org.id,
            departmentId: deptLongHaul.id,
            fullName: 'Hassan Omar',
            email: 'h.omar@savannafreight.co.ke',
            phone: '+254 733 512 088',
            nationalId: '27419082',
            emergencyContactName: 'Fatuma Omar',
            emergencyContactPhone: '+254 733 901 220',
            licenceNumber: 'DL-KE-663201',
            licenceClass: 'CE',
            licenceExpiry: in180Days,
            availabilityStatus: 'On Trip',
            safetyScore: '94.80',
          },
          {
            organizationId: org.id,
            departmentId: deptField.id,
            fullName: 'Brian Ochieng',
            email: 'b.ochieng@savannafreight.co.ke',
            phone: '+254 701 924 117',
            nationalId: '33490122',
            emergencyContactName: 'Mary Atieno',
            emergencyContactPhone: '+254 711 402 891',
            licenceNumber: 'DL-KE-992014',
            licenceClass: 'BCE',
            licenceExpiry: in90Days,
            availabilityStatus: 'Assigned',
            safetyScore: '96.50',
          },
          {
            organizationId: org.id,
            departmentId: deptLastMile.id,
            fullName: 'Faith Mutua',
            email: 'f.mutua@savannafreight.co.ke',
            phone: '+254 790 118 452',
            nationalId: '35190411',
            emergencyContactName: 'Daniel Mutua',
            emergencyContactPhone: '+254 721 670 331',
            licenceNumber: 'DL-KE-554109',
            licenceClass: 'B',
            licenceExpiry: in12Days,
            availabilityStatus: 'Available',
            safetyScore: '95.10',
          },
        ])
        .returning();

      const [dKiprop, dWanjiku, dOmar, dOchieng] = seededDrivers;

      // 7. Vehicle Assignments
      await db.insert(vehicleAssignments).values([
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          driverId: dKiprop.id,
          assignedByUserId: userIdByRole.FLEET_MANAGER,
          isActive: true,
          notes: 'Primary cold-chain express route driver',
        },
        {
          organizationId: org.id,
          vehicleId: vScania.id,
          driverId: dOmar.id,
          assignedByUserId: userIdByRole.FLEET_MANAGER,
          isActive: true,
          notes: 'Northern Corridor heavy container haulage',
        },
        {
          organizationId: org.id,
          vehicleId: vRanger.id,
          driverId: dOchieng.id,
          assignedByUserId: userIdByRole.FLEET_MANAGER,
          isActive: true,
          notes: 'Engineering site inspection vehicle',
        },
      ]);

      // 8. Trips (Completed, In Progress, Approved, Requested)
      const now = Date.now();
      const seededTrips = await db
        .insert(trips)
        .values([
          {
            organizationId: org.id,
            tripCode: 'TRP-2026-101',
            departmentId: deptLongHaul.id,
            requestedByUserId: userIdByRole.OPERATIONS_MANAGER,
            approvedByUserId: userIdByRole.OPERATIONS_MANAGER,
            vehicleId: vSprinter.id,
            driverId: dKiprop.id,
            departureLocation: 'Nairobi ICD Embakasi',
            destination: 'Mombasa Port Gate 18',
            departureLat: '-1.321900',
            departureLng: '36.890200',
            destinationLat: '-4.043500',
            destinationLng: '39.668200',
            plannedDeparture: new Date(now - 5 * 3600 * 1000),
            plannedArrival: new Date(now + 4 * 3600 * 1000),
            actualDeparture: new Date(now - 4.5 * 3600 * 1000),
            startOdometerKm: 68140,
            purpose: 'Urgent medical cold-chain consignment to Mombasa Regional Depot',
            cargoOrPassengers: '1,800 kg refrigerated pharmaceuticals',
            status: 'IN_PROGRESS',
          },
          {
            organizationId: org.id,
            tripCode: 'TRP-2026-102',
            departmentId: deptLongHaul.id,
            requestedByUserId: userIdByRole.OPERATIONS_MANAGER,
            approvedByUserId: userIdByRole.OPERATIONS_MANAGER,
            vehicleId: vScania.id,
            driverId: dOmar.id,
            departureLocation: 'Nairobi Industrial Area',
            destination: 'Eldoret Export Processing Hub',
            departureLat: '-1.307500',
            departureLng: '36.847300',
            destinationLat: '0.514300',
            destinationLng: '35.269800',
            plannedDeparture: new Date(now - 6 * 3600 * 1000),
            plannedArrival: new Date(now + 3 * 3600 * 1000),
            actualDeparture: new Date(now - 5.5 * 3600 * 1000),
            startOdometerKm: 198210,
            purpose: 'Agro-processing equipment container haulage',
            cargoOrPassengers: '18.5T 40ft Container',
            status: 'IN_PROGRESS',
          },
          {
            organizationId: org.id,
            tripCode: 'TRP-2026-098',
            departmentId: deptLongHaul.id,
            requestedByUserId: userIdByRole.OPERATIONS_MANAGER,
            approvedByUserId: userIdByRole.OPERATIONS_MANAGER,
            vehicleId: vIsuzu.id,
            driverId: dWanjiku.id,
            departureLocation: 'Nairobi ICD Embakasi',
            destination: 'Kisumu Lakefront Depot',
            departureLat: '-1.321900',
            departureLng: '36.890200',
            destinationLat: '-0.091700',
            destinationLng: '34.768000',
            plannedDeparture: new Date(now - 72 * 3600 * 1000),
            plannedArrival: new Date(now - 62 * 3600 * 1000),
            actualDeparture: new Date(now - 71.5 * 3600 * 1000),
            actualArrival: new Date(now - 62.5 * 3600 * 1000),
            startOdometerKm: 113930,
            endOdometerKm: 114280,
            distanceTravelledKm: 350,
            purpose: 'Fast-moving retail stock replenishment',
            cargoOrPassengers: '7.4T packaged consumer goods',
            status: 'COMPLETED',
            completionNotes: 'Delivered cleanly with signed POD.',
          },
          {
            organizationId: org.id,
            tripCode: 'TRP-2026-095',
            departmentId: deptField.id,
            requestedByUserId: userIdByRole.FLEET_MANAGER,
            approvedByUserId: userIdByRole.OPERATIONS_MANAGER,
            vehicleId: vRanger.id,
            driverId: dOchieng.id,
            departureLocation: 'Westlands HQ, Nairobi',
            destination: 'Nakuru Geothermal Substation',
            departureLat: '-1.264700',
            departureLng: '36.804500',
            destinationLat: '-0.303100',
            destinationLng: '36.080000',
            plannedDeparture: new Date(now - 140 * 3600 * 1000),
            plannedArrival: new Date(now - 132 * 3600 * 1000),
            actualDeparture: new Date(now - 139.5 * 3600 * 1000),
            actualArrival: new Date(now - 132.2 * 3600 * 1000),
            startOdometerKm: 51870,
            endOdometerKm: 52190,
            distanceTravelledKm: 320,
            purpose: 'Quarterly telecom & solar telemetry audit',
            cargoOrPassengers: '3 Field Engineers + Calibration Kit',
            status: 'REVIEWED',
            completionNotes: 'Closed and expenses reconciled.',
          },
          {
            organizationId: org.id,
            tripCode: 'TRP-2026-103',
            departmentId: deptLastMile.id,
            requestedByUserId: userIdByRole.FLEET_MANAGER,
            departureLocation: 'Nairobi ICD Embakasi',
            destination: 'Thika Industrial Hub',
            departureLat: '-1.321900',
            departureLng: '36.890200',
            destinationLat: '-1.033200',
            destinationLng: '37.069300',
            plannedDeparture: new Date(now + 18 * 3600 * 1000),
            plannedArrival: new Date(now + 22 * 3600 * 1000),
            purpose: 'Scheduled packaging materials pickup from Thika',
            cargoOrPassengers: '4.2T palletized cartons',
            status: 'REQUESTED',
          },
        ])
        .returning();

      const [tSprinter, tScania, tIsuzu] = seededTrips;

      // 9. Trip Locations & Geofences
      await db.insert(tripLocations).values([
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          tripId: tSprinter.id,
          lat: '-1.321900',
          lng: '36.890200',
          speedKmh: '42.0',
          heading: 135,
          source: 'SIMULATED',
          recordedAt: new Date(now - 4 * 3600 * 1000),
        },
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          tripId: tSprinter.id,
          lat: '-2.078500',
          lng: '37.651200',
          speedKmh: '81.5',
          heading: 138,
          source: 'SIMULATED',
          recordedAt: new Date(now - 2 * 3600 * 1000),
        },
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          tripId: tSprinter.id,
          lat: '-2.689700',
          lng: '38.167200',
          speedKmh: '78.4',
          heading: 140,
          source: 'SIMULATED',
          recordedAt: new Date(now - 10 * 60 * 1000),
        },
        {
          organizationId: org.id,
          vehicleId: vScania.id,
          tripId: tScania.id,
          lat: '-0.717200',
          lng: '36.431000',
          speedKmh: '62.0',
          heading: 315,
          source: 'SIMULATED',
          recordedAt: new Date(now - 2 * 3600 * 1000),
        },
        {
          organizationId: org.id,
          vehicleId: vScania.id,
          tripId: tScania.id,
          lat: '-0.303100',
          lng: '36.080000',
          speedKmh: '64.2',
          heading: 310,
          source: 'SIMULATED',
          recordedAt: new Date(now - 5 * 60 * 1000),
        },
      ]);

      await db.insert(geofences).values([
        {
          organizationId: org.id,
          name: 'Nairobi ICD Embakasi Hub',
          zoneType: 'DEPOT',
          centerLat: '-1.321900',
          centerLng: '36.890200',
          radiusMeters: 2000,
          alertOnEntry: true,
          alertOnExit: true,
        },
        {
          organizationId: org.id,
          name: 'Mombasa Port Gate 18',
          zoneType: 'PORT',
          centerLat: '-4.043500',
          centerLng: '39.668200',
          radiusMeters: 2500,
          alertOnEntry: true,
          alertOnExit: true,
        },
        {
          organizationId: org.id,
          name: 'Nakuru Weighbridge Checkpoint',
          zoneType: 'CHECKPOINT',
          centerLat: '-0.303100',
          centerLng: '36.080000',
          radiusMeters: 1500,
          alertOnEntry: true,
          alertOnExit: false,
        },
      ]);

      // 10. Fuel Transactions (multi-month history + anomaly)
      const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000);
      await db.insert(fuelTransactions).values([
        {
          organizationId: org.id,
          vehicleId: vIsuzu.id,
          driverId: dWanjiku.id,
          tripId: tIsuzu.id,
          station: 'TotalEnergies Mombasa Rd',
          fuelType: 'Diesel',
          litres: '140.00',
          unitPrice: '171.50',
          totalAmount: '24010.00',
          odometerKm: 113580,
          previousOdometerKm: 112780,
          calculatedEfficiencyKmPerL: '5.71',
          costPerKm: '30.01',
          isAnomaly: false,
          status: 'APPROVED',
          approvedByUserId: userIdByRole.FINANCE_OFFICER,
          purchasedAt: daysAgo(65),
        },
        {
          organizationId: org.id,
          vehicleId: vIsuzu.id,
          driverId: dWanjiku.id,
          tripId: tIsuzu.id,
          station: 'Rubis Kisumu Highway',
          fuelType: 'Diesel',
          litres: '122.00',
          unitPrice: '174.00',
          totalAmount: '21228.00',
          odometerKm: 114280,
          previousOdometerKm: 113580,
          calculatedEfficiencyKmPerL: '5.74',
          costPerKm: '30.33',
          isAnomaly: false,
          status: 'APPROVED',
          approvedByUserId: userIdByRole.FINANCE_OFFICER,
          purchasedAt: daysAgo(3),
        },
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          driverId: dKiprop.id,
          tripId: tSprinter.id,
          station: 'Shell Westlands',
          fuelType: 'Diesel',
          litres: '72.00',
          unitPrice: '170.80',
          totalAmount: '12297.60',
          odometerKm: 67850,
          previousOdometerKm: 67120,
          calculatedEfficiencyKmPerL: '10.14',
          costPerKm: '16.85',
          isAnomaly: false,
          status: 'APPROVED',
          approvedByUserId: userIdByRole.FINANCE_OFFICER,
          purchasedAt: daysAgo(34),
        },
        {
          organizationId: org.id,
          vehicleId: vScania.id,
          driverId: dOmar.id,
          tripId: tScania.id,
          station: 'Ola Energy Nakuru',
          fuelType: 'Diesel',
          litres: '285.00',
          unitPrice: '172.40',
          totalAmount: '49134.00',
          odometerKm: 198450,
          previousOdometerKm: 197680,
          calculatedEfficiencyKmPerL: '2.70',
          costPerKm: '63.81',
          isAnomaly: true,
          anomalyReason: 'Fuel efficiency (2.70 km/L) dropped 32.5% below heavy freight baseline (4.0 km/L).',
          status: 'PENDING',
          purchasedAt: daysAgo(1),
        },
        {
          organizationId: org.id,
          vehicleId: vRanger.id,
          driverId: dOchieng.id,
          station: 'TotalEnergies Uhuru Highway',
          fuelType: 'Diesel',
          litres: '64.00',
          unitPrice: '171.50',
          totalAmount: '10976.00',
          odometerKm: 52190,
          previousOdometerKm: 51590,
          calculatedEfficiencyKmPerL: '9.38',
          costPerKm: '18.29',
          isAnomaly: false,
          status: 'APPROVED',
          approvedByUserId: userIdByRole.FINANCE_OFFICER,
          purchasedAt: daysAgo(6),
        },
      ]);

      // 11. Expenses
      await db.insert(expenses).values([
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          tripId: tSprinter.id,
          driverId: dKiprop.id,
          departmentId: deptLongHaul.id,
          category: 'Tolls',
          amount: '600.00',
          currency: 'KES',
          description: 'Nairobi Expressway ETC toll transit to JKIA / Mombasa Rd',
          expenseDate: new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          status: 'APPROVED',
          submittedByUserId: userIdByRole.DRIVER,
          reviewedByUserId: userIdByRole.FINANCE_OFFICER,
        },
        {
          organizationId: org.id,
          vehicleId: vScania.id,
          tripId: tScania.id,
          driverId: dOmar.id,
          departmentId: deptLongHaul.id,
          category: 'Driver allowances',
          amount: '8500.00',
          currency: 'KES',
          description: 'Overnight subsistence & weighbridge clearance allowance (Eldoret)',
          expenseDate: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          status: 'PENDING',
          submittedByUserId: userIdByRole.OPERATIONS_MANAGER,
        },
        {
          organizationId: org.id,
          vehicleId: vIsuzu.id,
          departmentId: deptLongHaul.id,
          category: 'Insurance',
          amount: '142000.00',
          currency: 'KES',
          description: 'Jubilee Allianz Comprehensive Commercial Motor Renewal',
          expenseDate: new Date(now - 25 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          status: 'APPROVED',
          submittedByUserId: userIdByRole.FLEET_MANAGER,
          reviewedByUserId: userIdByRole.FINANCE_OFFICER,
        },
        {
          organizationId: org.id,
          vehicleId: vCanter.id,
          departmentId: deptLastMile.id,
          category: 'Parking',
          amount: '3200.00',
          currency: 'KES',
          description: 'Mombasa Changamwe secure overnight yard bay fee',
          expenseDate: new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          status: 'APPROVED',
          submittedByUserId: userIdByRole.DRIVER,
          reviewedByUserId: userIdByRole.FINANCE_OFFICER,
        },
      ]);

      // 12. Maintenance Schedules & Records
      await db.insert(maintenanceSchedules).values([
        {
          organizationId: org.id,
          vehicleId: vIsuzu.id,
          serviceType: '10,000 km Engine Oil & Filter Service',
          intervalKm: 10000,
          intervalDays: 120,
          lastServiceOdometerKm: 110000,
          lastServiceDate: new Date(now - 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          nextDueOdometerKm: 120000,
          nextDueDate: in90Days,
          isActive: true,
        },
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          serviceType: 'Cold-Chain Compressor & 70k Service',
          intervalKm: 10000,
          intervalDays: 90,
          lastServiceOdometerKm: 60000,
          lastServiceDate: new Date(now - 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          nextDueOdometerKm: 70000,
          nextDueDate: in12Days,
          isActive: true,
        },
      ]);

      await db.insert(maintenanceRecords).values([
        {
          organizationId: org.id,
          vehicleId: vHilux.id,
          maintenanceType: 'PREVENTIVE',
          title: '40,000 km Major Service & Suspension Bushings',
          description: 'Full fluid flush, front lower arm bushings, wheel alignment.',
          garageName: 'AutoXpress Industrial Area, Nairobi',
          mechanicName: 'Eng. Bernard Mwanzia',
          labourCost: '18500.00',
          partsCost: '46200.00',
          totalCost: '64700.00',
          odometerAtServiceKm: 39810,
          downtimeHours: '14.0',
          invoiceRef: 'AXP-2026-8812',
          status: 'IN_PROGRESS',
          scheduledDate: new Date().toISOString().slice(0, 10),
          approvedByUserId: userIdByRole.MAINTENANCE_OFFICER,
        },
        {
          organizationId: org.id,
          vehicleId: vIsuzu.id,
          maintenanceType: 'PREVENTIVE',
          title: '110,000 km Preventive Service & Air Dryer Cartridge',
          description: 'Routine oil change, fuel water separator, air brake dryer.',
          garageName: 'Simba Colt Commercial Workshop',
          mechanicName: 'Kelvin Kariuki',
          labourCost: '14000.00',
          partsCost: '38400.00',
          totalCost: '52400.00',
          odometerAtServiceKm: 110040,
          downtimeHours: '8.5',
          invoiceRef: 'SMC-2026-4410',
          status: 'COMPLETED',
          scheduledDate: new Date(now - 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          completedAt: daysAgo(45),
          approvedByUserId: userIdByRole.MAINTENANCE_OFFICER,
        },
      ]);

      // 13. Inspection Template & Inspections (including critical failure on Canter)
      const [preTripTemplate] = await db
        .insert(inspectionTemplates)
        .values([
          {
            organizationId: org.id,
            name: 'NTSA Heavy & Commercial Pre-Trip Checklist',
            inspectionType: 'PRE_TRIP',
            checklistSchema: [
              { key: 'brakes', label: 'Air / Hydraulic Service & Parking Brakes', category: 'Brakes', critical: true },
              { key: 'tyres', label: 'Tyre Tread Depth (>1.6mm) & Lug Torque', category: 'Tyres', critical: true },
              { key: 'lights', label: 'Headlamps, Indicators, Hazard & Reflectors', category: 'Lighting', critical: false },
              { key: 'engine', label: 'Engine Oil, Coolant & Belt Tension', category: 'Engine', critical: false },
              { key: 'safety', label: 'Fire Extinguisher, First Aid & Warning Triangles', category: 'Compliance', critical: true },
            ],
          },
        ])
        .returning();

      await db.insert(inspections).values([
        {
          organizationId: org.id,
          vehicleId: vSprinter.id,
          driverId: dKiprop.id,
          tripId: tSprinter.id,
          templateId: preTripTemplate.id,
          inspectionType: 'PRE_TRIP',
          odometerKm: 68140,
          itemsJson: [
            { key: 'brakes', label: 'Air / Hydraulic Service & Parking Brakes', category: 'Brakes', status: 'PASS', critical: true },
            { key: 'tyres', label: 'Tyre Tread Depth (>1.6mm) & Lug Torque', category: 'Tyres', status: 'PASS', critical: true },
            { key: 'lights', label: 'Headlamps, Indicators, Hazard & Reflectors', category: 'Lighting', status: 'PASS', critical: false },
            { key: 'engine', label: 'Engine Oil, Coolant & Belt Tension', category: 'Engine', status: 'PASS', critical: false },
            { key: 'safety', label: 'Fire Extinguisher, First Aid & Warning Triangles', category: 'Compliance', status: 'PASS', critical: true },
          ],
          overallResult: 'PASS',
          hasCriticalFailure: false,
          approvalStatus: 'APPROVED',
          reviewedByUserId: userIdByRole.FLEET_MANAGER,
        },
        {
          organizationId: org.id,
          vehicleId: vCanter.id,
          driverId: dWanjiku.id,
          templateId: preTripTemplate.id,
          inspectionType: 'PRE_TRIP',
          odometerKm: 164900,
          itemsJson: [
            {
              key: 'brakes',
              label: 'Air / Hydraulic Service & Parking Brakes',
              category: 'Brakes',
              status: 'FAIL',
              critical: true,
              notes: 'Rear master cylinder hydraulic pressure drop detected',
            },
            { key: 'tyres', label: 'Tyre Tread Depth (>1.6mm) & Lug Torque', category: 'Tyres', status: 'PASS', critical: true },
            { key: 'lights', label: 'Headlamps, Indicators, Hazard & Reflectors', category: 'Lighting', status: 'PASS', critical: false },
            { key: 'engine', label: 'Engine Oil, Coolant & Belt Tension', category: 'Engine', status: 'PASS', critical: false },
            { key: 'safety', label: 'Fire Extinguisher, First Aid & Warning Triangles', category: 'Compliance', status: 'PASS', critical: true },
          ],
          overallResult: 'FAIL',
          hasCriticalFailure: true,
          damageNotes: 'Vehicle grounded pending rear brake master cylinder replacement.',
          approvalStatus: 'FLAGGED',
        },
      ]);

      await db.insert(incidents).values({
        organizationId: org.id,
        vehicleId: vCanter.id,
        driverId: dWanjiku.id,
        severity: 'HIGH',
        title: 'Brake Hydraulic Pressure Loss at Changamwe Yard',
        description: 'Pre-trip brake pedal test showed soft pedal pressure; vehicle safely immobilized before dispatch.',
        location: 'Mombasa Changamwe Depot',
        status: 'INVESTIGATING',
      });

      // 14. Notifications & Audit Logs
      await db.insert(notifications).values([
        {
          organizationId: org.id,
          category: 'INSPECTION',
          severity: 'CRITICAL',
          title: 'Critical Inspection Failure: KDH 612F',
          message: 'Mitsubishi Canter (KDH 612F) flagged unsafe due to brake system failure. Dispatch blocked.',
          dedupKey: `crit_insp_${vCanter.id}`,
          isRead: false,
          entityType: 'VEHICLE',
          entityId: vCanter.id,
        },
        {
          organizationId: org.id,
          category: 'FUEL',
          severity: 'WARNING',
          title: 'Unusual Fuel Consumption: KDJ 771K',
          message: 'Scania P360 recorded 2.70 km/L at Ola Energy Nakuru (32.5% below fleet baseline).',
          dedupKey: `fuel_anom_${vScania.id}`,
          isRead: false,
          entityType: 'VEHICLE',
          entityId: vScania.id,
        },
        {
          organizationId: org.id,
          category: 'COMPLIANCE',
          severity: 'WARNING',
          title: 'Insurance Expiring in 12 Days: KDM 902P',
          message: 'APA Insurance policy APA-MOT-22194 expires soon. Schedule renewal.',
          dedupKey: `ins_seed_${vSprinter.id}`,
          isRead: false,
          entityType: 'VEHICLE',
          entityId: vSprinter.id,
        },
      ]);

      await db.insert(auditLogs).values([
        {
          organizationId: org.id,
          userId: userIdByRole.ORGANIZATION_OWNER,
          actorEmail: DEMO_ROLE_USERS.ORGANIZATION_OWNER.email,
          action: 'ORGANIZATION_CREATED',
          entityType: 'ORGANIZATION',
          entityId: org.id,
          newValues: { name: org.name, currency: 'KES' },
          ipAddress: '102.215.32.14',
        },
        {
          organizationId: org.id,
          userId: userIdByRole.FLEET_MANAGER,
          actorEmail: DEMO_ROLE_USERS.FLEET_MANAGER.email,
          action: 'VEHICLE_FLAGGED_UNSAFE',
          entityType: 'VEHICLE',
          entityId: vCanter.id,
          previousValues: { status: 'Available', isSafeToOperate: true },
          newValues: { status: 'Out of Service', isSafeToOperate: false },
          ipAddress: '102.215.32.14',
        },
      ]);

      await ensureDemoComplianceReviewsSeeded(org.id);
      return org.id;
    })();
  }

  return demoSeedPromise;
}

export async function ensureDemoComplianceReviewsSeeded(organizationId: string): Promise<void> {
  const inFlight = demoComplianceSeedPromises.get(organizationId);
  if (inFlight) return inFlight;

  const task = (async () => {
    try {
      const [org] = await db
        .select({ id: organizations.id, isDemo: organizations.isDemo })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      if (!org || !org.isDemo) return;

      const existing = await db
        .select({ id: complianceReviews.id })
        .from(complianceReviews)
        .where(eq(complianceReviews.organizationId, organizationId))
        .limit(1);

      if (existing.length > 0) return;

      const [orgVehicles, orgDrivers, demoUsers] = await Promise.all([
        db
          .select({
            id: vehicles.id,
            registrationNumber: vehicles.registrationNumber,
            insuranceExpiry: vehicles.insuranceExpiry,
            insurancePolicyNo: vehicles.insurancePolicyNo,
            insuranceProvider: vehicles.insuranceProvider,
            ntsaInspectionExpiry: vehicles.ntsaInspectionExpiry,
          })
          .from(vehicles)
          .where(and(eq(vehicles.organizationId, organizationId), eq(vehicles.isArchived, false))),
        db
          .select({
            id: drivers.id,
            fullName: drivers.fullName,
            licenceNumber: drivers.licenceNumber,
            licenceExpiry: drivers.licenceExpiry,
          })
          .from(drivers)
          .where(eq(drivers.organizationId, organizationId)),
        db
          .select({ id: users.id, uid: users.uid, email: users.email })
          .from(users)
          .where(
            inArray(users.uid, [
              DEMO_ROLE_USERS.ORGANIZATION_OWNER.uid,
              DEMO_ROLE_USERS.FLEET_MANAGER.uid,
              DEMO_ROLE_USERS.MAINTENANCE_OFFICER.uid,
              DEMO_ROLE_USERS.DRIVER.uid,
            ])
          ),
      ]);

      if (orgVehicles.length === 0 && orgDrivers.length === 0) return;

      const userByUid = new Map(demoUsers.map((u) => [u.uid, u]));
      const fleetMgr = userByUid.get(DEMO_ROLE_USERS.FLEET_MANAGER.uid);
      const maintOff = userByUid.get(DEMO_ROLE_USERS.MAINTENANCE_OFFICER.uid);
      const owner = userByUid.get(DEMO_ROLE_USERS.ORGANIZATION_OWNER.uid);
      const driverUser = userByUid.get(DEMO_ROLE_USERS.DRIVER.uid);

      const nowMs = Date.now();
      const HOUR = 3_600_000;
      const DAY = 24 * HOUR;
      const shiftYear = (iso: string | null | undefined, deltaYears: number) => {
        if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
        const yr = Number(iso.slice(0, 4)) + deltaYears;
        return `${yr}${iso.slice(4)}`;
      };
      const makeWindow = (daysAgoReviewed: number, durationHours: number) => {
        const reviewedAt = new Date(nowMs - daysAgoReviewed * DAY);
        const submittedAt = new Date(reviewedAt.getTime() - durationHours * HOUR);
        return { submittedAt, reviewedAt };
      };

      const rows: Array<typeof complianceReviews.$inferInsert> = [];
      const vAt = (idx: number) => orgVehicles[idx % orgVehicles.length];
      const dAt = (idx: number) => orgDrivers[idx % orgDrivers.length];

      if (orgVehicles.length > 0) {
        const insSeeds = [
          { idx: 0, daysAgo: 48, hours: 6.5, status: 'APPROVED', note: 'Comprehensive cover verified with underwriter schedule.' },
          { idx: 1, daysAgo: 34, hours: 31.5, status: 'CHANGES_REQUESTED', note: 'Schedule page missing stamp; requested updated broker PDF.' },
          { idx: 2, daysAgo: 21, hours: 18.0, status: 'APPROVED', note: 'Sticker serial confirmed on AKI portal.' },
          { idx: 3, daysAgo: 9, hours: 42.0, status: 'APPROVED', note: 'Fleet renewal endorsed after payment receipt confirmation.' },
        ];
        for (const s of insSeeds) {
          const v = vAt(s.idx);
          const { submittedAt, reviewedAt } = makeWindow(s.daysAgo, s.hours);
          const targetExpiry = v.insuranceExpiry || new Date(nowMs + 180 * DAY).toISOString().slice(0, 10);
          rows.push({
            organizationId,
            assetType: 'VEHICLE',
            assetId: v.id,
            requirementType: 'VEHICLE_INSURANCE',
            status: s.status,
            previousExpiryDate: shiftYear(targetExpiry, -1),
            proposedExpiryDate: targetExpiry,
            approvedExpiryDate: s.status === 'APPROVED' ? targetExpiry : null,
            referenceNumber: v.insurancePolicyNo || `POL-KE-${v.registrationNumber.replace(/\s+/g, '')}`,
            issuerName: v.insuranceProvider || 'Jubilee Insurance',
            submissionNotes: 'Annual policy renewal packet uploaded for verification.',
            submittedByUserId: maintOff?.id ?? fleetMgr?.id ?? null,
            submittedByEmail: maintOff?.email ?? DEMO_ROLE_USERS.MAINTENANCE_OFFICER.email,
            submittedByRole: 'MAINTENANCE_OFFICER',
            submittedAt,
            reviewerNotes: s.note,
            reviewedByUserId: fleetMgr?.id ?? owner?.id ?? null,
            reviewedByEmail: fleetMgr?.email ?? DEMO_ROLE_USERS.FLEET_MANAGER.email,
            reviewedAt,
            createdAt: submittedAt,
            updatedAt: reviewedAt,
          });
        }

        const ntsaSeeds = [
          { idx: 0, daysAgo: 41, hours: 4.0, status: 'APPROVED', note: 'NTSA Likoni Road inspection pass certificate verified.' },
          { idx: 2, daysAgo: 26, hours: 22.0, status: 'REJECTED', note: 'Certificate showed prior registration copy; awaiting fresh scan.' },
          { idx: 4, daysAgo: 12, hours: 11.5, status: 'APPROVED', note: 'Brake and emissions checks cleared; sticker matched.' },
        ];
        for (const s of ntsaSeeds) {
          const v = vAt(s.idx);
          const { submittedAt, reviewedAt } = makeWindow(s.daysAgo, s.hours);
          const targetExpiry = v.ntsaInspectionExpiry || new Date(nowMs + 210 * DAY).toISOString().slice(0, 10);
          rows.push({
            organizationId,
            assetType: 'VEHICLE',
            assetId: v.id,
            requirementType: 'NTSA_INSPECTION',
            status: s.status,
            previousExpiryDate: shiftYear(targetExpiry, -1),
            proposedExpiryDate: targetExpiry,
            approvedExpiryDate: s.status === 'APPROVED' ? targetExpiry : null,
            referenceNumber: `NTSA-MV-${440100 + s.daysAgo * 13}`,
            issuerName: 'NTSA',
            submissionNotes: 'Completed motor vehicle inspection certificate attached.',
            submittedByUserId: maintOff?.id ?? fleetMgr?.id ?? null,
            submittedByEmail: maintOff?.email ?? DEMO_ROLE_USERS.MAINTENANCE_OFFICER.email,
            submittedByRole: 'MAINTENANCE_OFFICER',
            submittedAt,
            reviewerNotes: s.note,
            reviewedByUserId: owner?.id ?? fleetMgr?.id ?? null,
            reviewedByEmail: owner?.email ?? DEMO_ROLE_USERS.ORGANIZATION_OWNER.email,
            reviewedAt,
            createdAt: submittedAt,
            updatedAt: reviewedAt,
          });
        }
      }

      if (orgDrivers.length > 0) {
        const licSeeds = [
          { idx: 0, daysAgo: 37, hours: 3.0, status: 'APPROVED', selfService: true, note: 'Smart DL front and back verified against TIMS record.' },
          { idx: 1, daysAgo: 19, hours: 28.0, status: 'CHANGES_REQUESTED', selfService: false, note: 'Photo glare obscured expiry date; please upload sharper scan.' },
          { idx: 2, daysAgo: 6, hours: 9.5, status: 'APPROVED', selfService: true, note: 'Renewed Class BCE licence confirmed valid.' },
        ];
        for (const s of licSeeds) {
          const drv = dAt(s.idx);
          const { submittedAt, reviewedAt } = makeWindow(s.daysAgo, s.hours);
          const targetExpiry = drv.licenceExpiry || new Date(nowMs + 300 * DAY).toISOString().slice(0, 10);
          rows.push({
            organizationId,
            assetType: 'DRIVER',
            assetId: drv.id,
            requirementType: 'DRIVER_LICENCE',
            status: s.status,
            previousExpiryDate: shiftYear(targetExpiry, -3),
            proposedExpiryDate: targetExpiry,
            approvedExpiryDate: s.status === 'APPROVED' ? targetExpiry : null,
            referenceNumber: drv.licenceNumber,
            issuerName: 'NTSA',
            submissionNotes: s.selfService
              ? 'Uploaded renewed smart driving licence via Driver Portal.'
              : 'Submitted copy from driver onboarding folder.',
            submittedByUserId: s.selfService ? (driverUser?.id ?? null) : (fleetMgr?.id ?? null),
            submittedByEmail: s.selfService
              ? (driverUser?.email ?? DEMO_ROLE_USERS.DRIVER.email)
              : (fleetMgr?.email ?? DEMO_ROLE_USERS.FLEET_MANAGER.email),
            submittedByRole: s.selfService ? 'DRIVER' : 'FLEET_MANAGER',
            submittedAt,
            reviewerNotes: s.note,
            reviewedByUserId: fleetMgr?.id ?? owner?.id ?? null,
            reviewedByEmail: fleetMgr?.email ?? DEMO_ROLE_USERS.FLEET_MANAGER.email,
            reviewedAt,
            createdAt: submittedAt,
            updatedAt: reviewedAt,
          });
        }
      }

      if (rows.length > 0) {
        await db.insert(complianceReviews).values(rows);
      }
    } catch (error) {
      console.error('Seed demo compliance reviews failed:', error);
    } finally {
      demoComplianceSeedPromises.delete(organizationId);
    }
  })();

  demoComplianceSeedPromises.set(organizationId, task);
  return task;
}
