export const VENDOR_WHITELISTED_LOCATIONS = [
  'Chennai',
  'Madurai',
  'Varanasi',
  'Siliguri',
  'Bengaluru',
  'Hyderabad',
  'Warangal',
  'Vijayawada',
] as const;

export type VendorWhitelistedLocation = typeof VENDOR_WHITELISTED_LOCATIONS[number];

export interface SafalHubCoordinate {
  key: VendorWhitelistedLocation;
  label: string;
  marketName: string;
  address: string;
  lat: number;
  lng: number;
}

export const SAFAL_HUB_COORDINATES: Record<VendorWhitelistedLocation, SafalHubCoordinate> = {
  Bengaluru: {
    key: 'Bengaluru',
    label: 'Bengaluru Regional Hub',
    marketName: 'Bengaluru Fruit Market (Electronic City)',
    address: 'Bengaluru Fruit Market, Near M5 Ecity Mall, Bengaluru, Karnataka',
    lat: 12.8426267,
    lng: 77.6889642,
  },
  Warangal: {
    key: 'Warangal',
    label: 'Warangal Regional Hub',
    marketName: 'Warangal Regional Hub',
    address: 'SAFAL Regional Hub, Warangal, Telangana',
    lat: 18.0094722,
    lng: 79.5793333,
  },
  Hyderabad: {
    key: 'Hyderabad',
    label: 'Hyderabad Regional Hub',
    marketName: 'Fruit Market Batasingaram (Hyderabad)',
    address: 'Fruit Market Batasingaram H, Hyderabad, Telangana',
    lat: 17.3046662,
    lng: 78.7393717,
  },
  Vijayawada: {
    key: 'Vijayawada',
    label: 'Vijayawada Regional Hub',
    marketName: 'Fruit Market, Mamidikaya Paakalu (Vijayawada)',
    address: 'Fruit Market, Mamidikaya paakalu, Vijayawada, Andhra Pradesh',
    lat: 16.5229361,
    lng: 80.6283697,
  },
  Chennai: {
    key: 'Chennai',
    label: 'Chennai Regional Hub',
    marketName: 'Fruit Market Koyambedu (Chennai)',
    address: 'Fruit market Koyambedu, Chennai, Tamil Nadu',
    lat: 13.0684916,
    lng: 80.1960642,
  },
  Madurai: {
    key: 'Madurai',
    label: 'Madurai Regional Hub',
    marketName: 'Madurai New Market Fruit',
    address: 'Madurai New Market Fruit, Madurai, Tamil Nadu',
    lat: 9.9412359,
    lng: 78.1495364,
  },
  Varanasi: {
    key: 'Varanasi',
    label: 'Varanasi Regional Hub',
    marketName: 'Panchkoshi Fal Mandi (Varanasi)',
    address: 'Panchkoshi Fal Mandi, Varanasi, Uttar Pradesh',
    lat: 25.3507308,
    lng: 83.0259632,
  },
  Siliguri: {
    key: 'Siliguri',
    label: 'Siliguri Regional Hub',
    marketName: 'Regulated Market (Siliguri)',
    address: 'Regulated Market, Champasari, Mallaguri, Siliguri, West Bengal 734003',
    lat: 26.7373467,
    lng: 88.4143595,
  },
};

export function resolveSafalHubCoordinates(text?: string | null): SafalHubCoordinate | null {
  if (!text) return null;
  const lower = String(text).toLowerCase();
  for (const key of VENDOR_WHITELISTED_LOCATIONS) {
    if (lower.includes(key.toLowerCase())) {
      return SAFAL_HUB_COORDINATES[key];
    }
  }
  if (lower.includes('bangalore')) return SAFAL_HUB_COORDINATES.Bengaluru;
  if (lower.includes('koyambedu')) return SAFAL_HUB_COORDINATES.Chennai;
  if (lower.includes('batasingaram')) return SAFAL_HUB_COORDINATES.Hyderabad;
  return null;
}

export const VENDOR_WHITELISTED_FRUITS = [
  'Kashmir Apples',
  'Pomegranate',
  'Watermelon',
  'Muskmelon',
  'Banana',
  'Orange',
  'Plum',
] as const;

export const ORANGE_SIZE_COUNTS = [
  '42 Size - 90c',
  '45 Size - 100c',
  '54 Size - 120c',
  '60 Size - 150c',
  '72 Size - 190c',
  '84 Size - 220c',
  '96 Size - 260c',
] as const;

export interface OrangeGradeInput {
  gradeA: number | '';
  gradeB: number | '';
  gradeC: number | '';
}

export interface NormalizedOrangeRates extends OrangeGradeInput {
  byCount: Record<string, OrangeGradeInput>;
}

function toRateOrEmpty(val: any): number | '' {
  if (val === '' || val === null || val === undefined) return '';
  const n = Number(val);
  return Number.isFinite(n) ? n : '';
}

/** Normalize legacy scalar, flat object, or per-count Orange procurement rates cleanly. */
export function normalizeOrangeSettingRates(rawOrange: any): NormalizedOrangeRates {
  const byCount: Record<string, OrangeGradeInput> = {};
  const rawByCount = rawOrange && typeof rawOrange === 'object' ? rawOrange.byCount : null;

  for (const label of ORANGE_SIZE_COUNTS) {
    const entry = rawByCount?.[label];
    byCount[label] = {
      gradeA: toRateOrEmpty(entry?.gradeA),
      gradeB: toRateOrEmpty(entry?.gradeB),
      gradeC: toRateOrEmpty(entry?.gradeC),
    };
  }

  if (rawOrange && typeof rawOrange === 'object') {
    return {
      gradeA: toRateOrEmpty(rawOrange.gradeA),
      gradeB: toRateOrEmpty(rawOrange.gradeB),
      gradeC: toRateOrEmpty(rawOrange.gradeC),
      byCount,
    };
  }

  return {
    gradeA: toRateOrEmpty(rawOrange),
    gradeB: '',
    gradeC: '',
    byCount,
  };
}

/** Resolve Admin-fixed Orange rate for a specific grade and optional size/count label. */
export function resolveOrangeRateFromSetting(
  rawOrange: any,
  gradeLabel?: string,
  sizeCountLabel?: string
): number {
  const normalized = normalizeOrangeSettingRates(rawOrange);
  const g = String(gradeLabel || '').toLowerCase();
  const tier: keyof OrangeGradeInput = g.includes('grade c') || g === 'c'
    ? 'gradeC'
    : g.includes('grade b') || g === 'b'
    ? 'gradeB'
    : 'gradeA';

  const lookupSource = `${sizeCountLabel || ''} ${gradeLabel || ''}`.toLowerCase().replace(/\s+/g, '');
  if (lookupSource) {
    for (const label of ORANGE_SIZE_COUNTS) {
      const compactLabel = label.toLowerCase().replace(/\s+/g, '');
      if (lookupSource.includes(compactLabel)) {
        const countRate = Number(normalized.byCount[label]?.[tier]) || 0;
        if (countRate > 0) return countRate;
      }
    }
  }

  return Number(normalized[tier]) || 0;
}

export type VendorWhitelistedFruit = typeof VENDOR_WHITELISTED_FRUITS[number];

export const VENDOR_ADVANCE_PERCENTAGE = 70;

export function isValidVendorLocation(location: string): boolean {
  if (!location || typeof location !== 'string' || !location.trim()) return false;
  return true;
}

export function isValidVendorFruit(fruit: string): boolean {
  if (!fruit) return false;
  return VENDOR_WHITELISTED_FRUITS.some(
    (f) => f.toLowerCase() === fruit.trim().toLowerCase()
  );
}
