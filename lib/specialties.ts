export const SPECIALTIES = [
  { code: "neurosurgery", label: "Neurosurgery" },
  { code: "oral_surgery", label: "Oral surgery" },
  { code: "plastic_surgery", label: "Plastic surgery" },
  { code: "obstetrics", label: "Obstetrics" },
  { code: "emergency", label: "Emergency/critical care" },
  { code: "pediatrics", label: "Pediatrics" },
  { code: "ent", label: "ENT" },
] as const;

export const SPECIALTY_CODES: string[] = SPECIALTIES.map((s) => s.code);

export function specialtyLabel(code: string): string {
  return SPECIALTIES.find((s) => s.code === code)?.label ?? code;
}

// The fictional city "Northbridge" (see migrations/..._seed.sql).
export const CITY = { lon: -122.33, lat: 47.6, radiusM: 20000 };

export const CLOCK_PRESETS = [
  { label: "14:00", iso: "2027-01-11T14:00:00Z" },
  { label: "23:00", iso: "2027-01-11T23:00:00Z" },
] as const;
