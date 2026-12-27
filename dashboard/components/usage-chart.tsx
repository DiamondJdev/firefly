import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { axisTicks, latestReading } from "@/lib/format.ts";
import { colorOf } from "@/lib/colors.ts";
import type { History, HistorySeries, Range } from "@/lib/types.ts";

const AXIS_TEXT = { fill: "var(--muted-foreground)" };

const formatTick = (time: number, range: Range) =>
  new Date(time).toLocaleString(undefined, range === "7d" ? { weekday: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" });
const formatMoment = (time: number) => new Date(time).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

type Figure = "cpu" | "memory";
type ChartProps = { title: string; figure: Figure; history: History; format: (value: number) => string };

type SeriesProps = { series: HistorySeries[]; format: (value: number) => string };

const Legend = ({ title, figure, series, format }: SeriesProps & { title: string; figure: Figure }) => (
  <ul className="mt-2 flex min-h-10 flex-wrap content-start gap-x-5 gap-y-1 text-sm" aria-label={`${title}, latest`}>
    {series.map((item, position) => {
      const latest = latestReading(item[figure]);
      return (
        <li key={item.key} className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="size-3 shrink-0" style={{ background: colorOf(item, position) }} />
          <span className="truncate text-muted-foreground" title={item.name}>
            {item.name}
          </span>
          <span className="shrink-0 tabular-nums">{latest === null ? "no data" : format(latest)}</span>
        </li>
      );
    })}
  </ul>
);

type ReadoutProps = SeriesProps & { time: number; payload: readonly { dataKey?: unknown; value?: unknown }[] };

/** Every app's figure at the time under the pointer, in the order they are stacked, with their total. */
const Readout = ({ time, payload, series, format }: ReadoutProps) => (
  <div className="grid max-w-36 grid-cols-[minmax(0,1fr)] gap-1.5 border bg-background px-3 py-2 text-xs sm:max-w-72">
    <p className="text-muted-foreground">{formatMoment(time)}</p>
    {series
      .map((item, position) => ({ item, position, value: payload.find((entry) => entry.dataKey === `s${position}`)?.value }))
      .filter((entry): entry is typeof entry & { value: number } => typeof entry.value === "number")
      .toReversed()
      .map(({ item, position, value }) => (
        <p key={item.key} className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 shrink-0" style={{ background: colorOf(item, position) }} />
          <span className="shrink-0 font-medium tabular-nums">{format(value)}</span>
          <span className="truncate text-muted-foreground">{item.name}</span>
        </p>
      ))}
    <p className="flex justify-between gap-4 border-t pt-1.5">
      <span className="text-muted-foreground">Total</span>
      <span className="font-medium tabular-nums">
        {format(payload.reduce((sum, { value }) => sum + (typeof value === "number" ? value : 0), 0))}
      </span>
    </p>
  </div>
);

export const UsageChart = ({ title, figure, history, format }: ChartProps) => {
  const { series, range } = history;
  // Names come from the cluster, so the chart's own keys are plain positions.
  const rows = useMemo(
    () => history.times.map((time, index) => ({ time, ...Object.fromEntries(series.map((item, position) => [`s${position}`, item[figure][index]])) })),
    [history.times, series, figure],
  );
  const ticks = useMemo(() => axisTicks(Math.max(0, ...history.times.map((_, index) => series.reduce((sum, item) => sum + (item[figure][index] ?? 0), 0))), figure), [history.times, series, figure]);

  return (
    <figure className="min-w-0 bg-surface px-4 py-4 sm:px-5">
      <figcaption>
        <h3 className="font-medium">{title}</h3>
        <Legend title={title} figure={figure} series={series} format={format} />
      </figcaption>
      <ChartContainer config={{}} className="mt-4 aspect-auto h-52 w-full">
        <AreaChart data={rows} syncId="usage" margin={{ top: 4, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="time"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(time: number) => formatTick(time, range)}
            tick={AXIS_TEXT}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={48}
          />
          <YAxis
            width={64}
            ticks={ticks}
            domain={[0, ticks[ticks.length - 1]]}
            tickFormatter={figure === "cpu" ? String : format}
            tick={AXIS_TEXT}
            tickLine={false}
            axisLine={false}
          />
          <ChartTooltip
            isAnimationActive={false}
            content={({ active, payload, label }) =>
              active && payload?.length ? <Readout time={Number(label)} payload={payload} series={series} format={format} /> : null
            }
          />
          {series.map((item, position) => (
            <Area
              key={item.key}
              stackId="apps"
              dataKey={`s${position}`}
              stroke={colorOf(item, position)}
              strokeWidth={2}
              fill={colorOf(item, position)}
              fillOpacity={0.45}
              activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ChartContainer>
    </figure>
  );
};
