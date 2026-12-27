import { Section } from "@/components/section";
import { UsageChart } from "@/components/usage-chart";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Poll } from "@/hooks/use-poll";
import { cn } from "cn";
import { formatBytes, formatCores } from "@/lib/format.ts";
import type { History, Range } from "@/lib/types.ts";

const RANGES: readonly { value: Range; label: string }[] = [
  { value: "1h", label: "1 hour" },
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
];

const Placeholder = () => (
  <div className="grid gap-0.5 lg:grid-cols-2" role="status" aria-label="Loading usage history">
    <Skeleton className="h-80 bg-surface" />
    <Skeleton className="h-80 bg-surface" />
  </div>
);

type UsageChartsProps = { history: Poll<History>; range: Range; onRange: (range: Range) => void };

export const UsageCharts = ({ history, range, onRange }: UsageChartsProps) => {
  const { data } = history;
  const hasPoints = data?.series.some((series) => series.memory.some((value) => value !== null) || series.cpu.some((value) => value !== null));

  return (
    <Section
      id="usage"
      title="Usage over time"
      note="Apps are stacked, so the top edge is the total. Each app keeps its color in the list below."
      action={
        <ToggleGroup
          type="single"
          variant="outline"
          value={range}
          onValueChange={(value) => value && onRange(value as Range)}
          aria-label="Time range"
        >
          {RANGES.map(({ value, label }) => (
            <ToggleGroupItem
              key={value}
              value={value}
              className="max-sm:h-11 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
            >
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      {history.error ? (
        <div className="mb-0.5 flex flex-wrap items-center justify-between gap-3 bg-surface px-4 py-3.5 text-sm sm:px-5">
          <p>
            {history.error} {data ? "The charts show the last figures that arrived." : "Check that the victoria-metrics pod is running."}
          </p>
          <Button variant="outline" size="sm" onClick={history.retry}>
            Try again
          </Button>
        </div>
      ) : null}
      {data === null && !history.error ? <Placeholder /> : null}
      {data && !hasPoints ? (
        <p className="bg-surface px-4 py-3.5 text-sm text-muted-foreground sm:px-5">
          No history for this range yet. Figures are collected every 30 seconds, so the first points take about a minute.
        </p>
      ) : null}
      {data && hasPoints ? (
        <div className={cn("grid gap-0.5 transition-opacity duration-150 lg:grid-cols-2", data.range !== range && "opacity-50")}>
          <UsageChart title="CPU by app, in cores" figure="cpu" history={data} format={formatCores} />
          <UsageChart title="Memory by app" figure="memory" history={data} format={formatBytes} />
        </div>
      ) : null}
    </Section>
  );
};
