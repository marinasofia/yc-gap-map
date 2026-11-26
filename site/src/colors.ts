// Color scales. Clusters get muted hues so the single accent color (gaps) stands out.

export const ACCENT = "#e8553a";
export const NOISE = "#d6d6d6";
export const DEAD = "#b3b3b3";

export const STATUS_COLORS: Record<string, string> = {
  Active: "#3f9d73",
  Acquired: "#4a7fc1",
  Public: "#8a5cc7",
  Inactive: "#bdbdbd",
};

/** Spread hues with the golden angle so neighbours in id order still differ. */
export function clusterColor(id: number): string {
  if (id < 0) return NOISE;
  const hue = (id * 137.508 + 20) % 360;
  const light = 58 + ((id * 7) % 3) * 6;
  return `hsl(${hue.toFixed(1)} 42% ${light}%)`;
}

const YEAR_STOPS: [number, number, number][] = [
  [214, 230, 222],
  [94, 160, 178],
  [38, 70, 132],
];

/** t in [0, 1] from oldest to newest batch. */
export function yearColor(t: number): string {
  const s = Math.min(1, Math.max(0, t)) * (YEAR_STOPS.length - 1);
  const i = Math.min(YEAR_STOPS.length - 2, Math.floor(s));
  const f = s - i;
  const c = YEAR_STOPS[i].map((v, k) => Math.round(v + (YEAR_STOPS[i + 1][k] - v) * f));
  return `rgb(${c[0]} ${c[1]} ${c[2]})`;
}
