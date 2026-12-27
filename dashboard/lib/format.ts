const KiB = 1024;
const MiB = KiB ** 2;
const GiB = KiB ** 3;
const TiB = KiB ** 4;

export const formatBytes = (bytes: number): string => {
  if (bytes > 0 && bytes < MiB) return "<1 MiB";
  if (Math.round(bytes / MiB) < KiB) return `${Math.round(bytes / MiB)} MiB`;
  if (bytes < TiB) return `${(bytes / GiB).toFixed(bytes < 100 * GiB ? 1 : 0)} GiB`;
  return `${(bytes / TiB).toFixed(1)} TiB`;
};

export const formatCores = (cores: number): string => {
  if (cores === 0) return "0";
  if (cores < 0.001) return "<0.001";
  return cores < 0.01 ? cores.toFixed(3) : cores.toFixed(2);
};

export const formatPercent = (ratio: number): string => `${Math.round(ratio * 100)}%`;

export const formatAge = (milliseconds: number): string => {
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 2) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 172_800) return `${Math.floor(seconds / 3_600)} h ago`;
  return `${Math.floor(seconds / 86_400)} days ago`;
};

/** The newest reading, or the one before it, since the newest may not have arrived. Older ones aren't "latest". */
export const latestReading = (values: (number | null)[]): number | null => values.slice(-2).findLast((value) => value !== null) ?? null;

export const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

const MAX_STEPS = 4;
/** Step sizes to try, smallest first: powers of two for memory, and 1, 2, 5 times a power of ten for cores. */
const STEPS = {
  memory: Array.from({ length: 24 }, (_, power) => MiB * 2 ** power),
  cpu: Array.from({ length: 15 }, (_, index) => Number(`${[1, 2, 5][index % 3]}e${Math.floor(index / 3) - 3}`)),
} as const;

export const axisTicks = (highest: number, figure: keyof typeof STEPS): number[] => {
  const steps = STEPS[figure];
  const step = steps.find((size) => highest / size <= MAX_STEPS) ?? steps[steps.length - 1];
  const count = Math.max(1, Math.ceil(highest / step));
  return Array.from({ length: count + 1 }, (_, index) => Number((index * step).toPrecision(12)));
};
