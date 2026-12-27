import type { HistorySeries } from "./types.ts";

const APP_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];

export const SYSTEM_COLOR = "var(--chart-system)";
export const OTHER_COLOR = "var(--chart-other)";

/** `position` is the series' place in the history, where the charted apps come first. */
export const colorOf = (series: Pick<HistorySeries, "kind">, position: number): string =>
  series.kind === "app" ? APP_COLORS[position] : series.kind === "system" ? SYSTEM_COLOR : OTHER_COLOR;
