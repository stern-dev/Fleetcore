export interface VehicleCatalogItem {
  id?: number;
  organizationId?: string | null;
  make: string;
  model: string;
  defaultCategory:
    | 'Cargo Truck'
    | 'Delivery Van'
    | 'Utility Pickup'
    | 'Heavy Freight'
    | 'Passenger Shuttle'
    | 'Executive SUV';
  defaultFuelType: 'Diesel' | 'Petrol' | 'Hybrid' | 'Electric';
  defaultTransmission: 'Manual' | 'Automatic';
  segment: string;
  isSystem?: boolean;
}

export function buildCatalogScopeKey(
  organizationId: string | null | undefined,
  make: string,
  model: string
): string {
  const scope = organizationId ? organizationId.trim() : 'SYSTEM';
  return `${scope}::${make.trim().toLowerCase()}::${model.trim().toLowerCase()}`;
}

export function getDistinctCatalogMakes(entries: VehicleCatalogItem[]): string[] {
  const seen = new Map<string, string>();
  for (const item of entries) {
    const clean = item.make.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, clean);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export function getCatalogModelsForMake(
  entries: VehicleCatalogItem[],
  make: string
): VehicleCatalogItem[] {
  const target = make.trim().toLowerCase();
  if (!target) return [];
  const dedup = new Map<string, VehicleCatalogItem>();
  for (const item of entries) {
    if (item.make.trim().toLowerCase() !== target) continue;
    const modelKey = item.model.trim().toLowerCase();
    // Prefer org custom override if both exist, or first entry
    if (!dedup.has(modelKey) || !item.isSystem) {
      dedup.set(modelKey, item);
    }
  }
  return Array.from(dedup.values()).sort((a, b) => a.model.localeCompare(b.model));
}

export function findCatalogEntry(
  entries: VehicleCatalogItem[],
  make: string,
  model: string
): VehicleCatalogItem | undefined {
  const mKey = make.trim().toLowerCase();
  const modKey = model.trim().toLowerCase();
  if (!mKey || !modKey) return undefined;
  return entries.find(
    (item) =>
      item.make.trim().toLowerCase() === mKey &&
      item.model.trim().toLowerCase() === modKey
  );
}

export const KENYAN_LOGISTICS_CATALOG: VehicleCatalogItem[] = [
  // Isuzu (Kenya's #1 commercial & truck fleet brand)
  { make: 'Isuzu', model: 'NMR 85', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light-Medium Truck' },
  { make: 'Isuzu', model: 'NPR', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light-Medium Truck' },
  { make: 'Isuzu', model: 'NQR', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium Truck' },
  { make: 'Isuzu', model: 'FRR 90', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium Truck' },
  { make: 'Isuzu', model: 'FSR', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium-Heavy Truck' },
  { make: 'Isuzu', model: 'FVR 34', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Heavy Truck' },
  { make: 'Isuzu', model: 'FVZ', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Heavy Truck' },
  { make: 'Isuzu', model: 'Giga CYZ', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Heavy Freight' },
  { make: 'Isuzu', model: 'Giga EXZ', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },
  { make: 'Isuzu', model: 'D-Max', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Utility Pickup' },
  { make: 'Isuzu', model: 'MV 123', defaultCategory: 'Passenger Shuttle', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Commercial Bus / Shuttle' },

  // Mitsubishi Fuso
  { make: 'Mitsubishi Fuso', model: 'Canter FE71', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light Commercial Truck' },
  { make: 'Mitsubishi Fuso', model: 'Canter FE85', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium Truck' },
  { make: 'Mitsubishi Fuso', model: 'Fighter FK', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium Truck' },
  { make: 'Mitsubishi Fuso', model: 'Fighter FM', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium-Heavy Truck' },
  { make: 'Mitsubishi Fuso', model: 'FH 215', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium Truck' },
  { make: 'Mitsubishi Fuso', model: 'FV51S Super Great', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },
  { make: 'Mitsubishi Fuso', model: 'Rosa', defaultCategory: 'Passenger Shuttle', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Passenger Shuttle' },

  // Hino
  { make: 'Hino', model: '300 Series Dutro', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light Commercial Truck' },
  { make: 'Hino', model: '500 Series Ranger', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium-Heavy Truck' },
  { make: 'Hino', model: '700 Series Profia', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },

  // Scania
  { make: 'Scania', model: 'P360', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },
  { make: 'Scania', model: 'P410', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },
  { make: 'Scania', model: 'G410', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },
  { make: 'Scania', model: 'G460', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },
  { make: 'Scania', model: 'R450', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Long-Haul Tractor' },
  { make: 'Scania', model: 'F310 Coach', defaultCategory: 'Passenger Shuttle', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Intercity Coach' },

  // Mercedes-Benz
  { make: 'Mercedes-Benz', model: 'Sprinter 314 CDI', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Last-Mile / Cold-Chain Van' },
  { make: 'Mercedes-Benz', model: 'Sprinter 516 CDI', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Heavy Commercial Van' },
  { make: 'Mercedes-Benz', model: 'Vito 114 CDI', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Urban Delivery Van' },
  { make: 'Mercedes-Benz', model: 'Axor 1840', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },
  { make: 'Mercedes-Benz', model: 'Actros 1844', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },
  { make: 'Mercedes-Benz', model: 'Actros 2644', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Heavy Tractor Unit' },

  // MAN
  { make: 'MAN', model: 'TGM 18.290', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium-Heavy Truck' },
  { make: 'MAN', model: 'TGS 26.440', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },
  { make: 'MAN', model: 'TGA 26.480', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Long-Haul Tractor' },

  // Volvo
  { make: 'Volvo', model: 'FM 440', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },
  { make: 'Volvo', model: 'FH 460', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Long-Haul Tractor' },
  { make: 'Volvo', model: 'FH16', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Heavy Haulage' },
  { make: 'Volvo', model: 'FMX 440', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Construction / Heavy Tipping' },

  // Sinotruk Howo
  { make: 'Sinotruk Howo', model: 'Howo A7', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },
  { make: 'Sinotruk Howo', model: 'Howo T7H', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Long-Haul Tractor' },
  { make: 'Sinotruk Howo', model: 'Howo TX', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },
  { make: 'Sinotruk Howo', model: 'Howo Tipper 6x4', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Tipper / Bulk Freight' },

  // FAW
  { make: 'FAW', model: 'Tiger V', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light-Medium Truck' },
  { make: 'FAW', model: 'J6P', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },
  { make: 'FAW', model: 'JH6', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Long-Haul Tractor' },

  // UD Trucks
  { make: 'UD Trucks', model: 'Kuzer', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light Commercial Truck' },
  { make: 'UD Trucks', model: 'Croner', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium-Heavy Truck' },
  { make: 'UD Trucks', model: 'Quester', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Prime Mover' },

  // Tata
  { make: 'Tata', model: 'Ultra T.7', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light Commercial Truck' },
  { make: 'Tata', model: 'LPT 1618', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Medium-Heavy Truck' },
  { make: 'Tata', model: 'Prima 4038', defaultCategory: 'Heavy Freight', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Prime Mover' },
  { make: 'Tata', model: 'Xenon', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Utility Pickup' },

  // Toyota
  { make: 'Toyota', model: 'HiAce Quantum', defaultCategory: 'Passenger Shuttle', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Passenger / Staff Shuttle' },
  { make: 'Toyota', model: 'HiAce Panel Van', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Urban Delivery Van' },
  { make: 'Toyota', model: 'Dyna', defaultCategory: 'Cargo Truck', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Light Commercial Truck' },
  { make: 'Toyota', model: 'Hilux Single Cab', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Utility Pickup' },
  { make: 'Toyota', model: 'Hilux Double Cab', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Utility / Field Pickup' },
  { make: 'Toyota', model: 'Land Cruiser 79 Pickup', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Off-Road Field Support' },
  { make: 'Toyota', model: 'Land Cruiser Prado', defaultCategory: 'Executive SUV', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Executive Field SUV' },
  { make: 'Toyota', model: 'Probox', defaultCategory: 'Delivery Van', defaultFuelType: 'Petrol', defaultTransmission: 'Automatic', segment: 'Last-Mile Courier' },
  { make: 'Toyota', model: 'Succeed', defaultCategory: 'Delivery Van', defaultFuelType: 'Petrol', defaultTransmission: 'Automatic', segment: 'Last-Mile Courier' },

  // Ford
  { make: 'Ford', model: 'Ranger XL', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Utility Pickup' },
  { make: 'Ford', model: 'Ranger Wildtrak', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Field Operations Pickup' },
  { make: 'Ford', model: 'Transit Cargo', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Urban Delivery Van' },

  // Nissan
  { make: 'Nissan', model: 'NV350 Urvan', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Delivery / Courier Van' },
  { make: 'Nissan', model: 'NP300 Hardbody', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Utility Pickup' },
  { make: 'Nissan', model: 'Navara', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Field Pickup' },

  // Volkswagen
  { make: 'Volkswagen', model: 'Crafter', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Large Delivery Van' },
  { make: 'Volkswagen', model: 'Transporter T6', defaultCategory: 'Delivery Van', defaultFuelType: 'Diesel', defaultTransmission: 'Manual', segment: 'Urban Delivery Van' },
  { make: 'Volkswagen', model: 'Amarok', defaultCategory: 'Utility Pickup', defaultFuelType: 'Diesel', defaultTransmission: 'Automatic', segment: 'Utility Pickup' },
];
