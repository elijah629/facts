// UC Admissions official first-year profiles, preliminary June 2026.
// https://admission.universityofcalifornia.edu/campuses-majors/first-year-admit-data.html
export const ucBenchmarkYear = 2026;
export const ucBenchmarks = [
  { name: "Berkeley", slug: "berkeley", low: 4.16, high: 4.28, rate: 10.5 },
  { name: "Davis", slug: "davis", low: 4.0, high: 4.25, rate: 45.8 },
  { name: "Irvine", slug: "irvine", low: 4.06, high: 4.27, rate: 30.3 },
  { name: "UCLA", slug: "ucla", low: 4.2, high: 4.3, rate: 10.8 },
  { name: "Merced", slug: "merced", low: 3.57, high: 4.16, rate: 94.7 },
  { name: "Riverside", slug: "riverside", low: 3.66, high: 4.17, rate: 88.2 },
  { name: "San Diego", slug: "san-diego", low: 4.12, high: 4.28, rate: 27.2 },
  {
    name: "Santa Barbara",
    slug: "santa-barbara",
    low: 4.05,
    high: 4.27,
    rate: 44.0,
  },
  { name: "Santa Cruz", slug: "santa-cruz", low: 3.79, high: 4.2, rate: 82.1 },
] as const;

export function benchmarkPosition(
  value: number | null,
  low: number,
  high: number,
) {
  if (value === null || !Number.isFinite(value)) return "—";
  const reported = Math.floor(value * 100 + 1e-9) / 100;
  if (reported < low) return "Below range";
  if (reported > high) return "Above range";
  return "Within range";
}
