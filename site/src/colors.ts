// Color scales. Clusters get muted hues so the single accent color (gaps) stands out.

export const ACCENT = "#e8553a";
export const NOISE = "#d6d6d6";
export const DEAD = "#b3b3b3";

export const STATUS_COLORS: Record<string, string> = {
  Active: "#3f9d73",
  Acquired: "#4a7fc1",
  Public: "#f2a600",
  Inactive: "#bdbdbd",
};

/** Spread hues with the golden angle so neighbours in id order still differ. */
export function clusterColor(id: number): string {
  if (id < 0) return NOISE;
  const hue = (id * 137.508 + 20) % 360;
  const light = 58 + ((id * 7) % 3) * 6;
  return `hsl(${hue.toFixed(1)} 42% ${light}%)`;
}

/** Batch eras for the year color mode and filter. Colors step one blue ramp, light (old) to dark (new). */
export const ERAS: { label: string; from: number; to: number; color: string }[] = [
  { label: "2005 to 2009", from: 2005, to: 2009, color: "#84b9f3" },
  { label: "2010 to 2014", from: 2010, to: 2014, color: "#519ced" },
  { label: "2015 to 2019", from: 2015, to: 2019, color: "#257de0" },
  { label: "2020 to 2022", from: 2020, to: 2022, color: "#1b64be" },
  { label: "2023 and later", from: 2023, to: 9999, color: "#0e3d7e" },
];

export function eraOf(year: number): number {
  const k = ERAS.findIndex((e) => year >= e.from && year <= e.to);
  return k < 0 ? 0 : k;
}

export function eraColor(era: number): string {
  return ERAS[era]?.color ?? DEAD;
}
