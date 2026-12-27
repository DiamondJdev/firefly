"use client";

import { useState } from "react";
import { Age } from "@/components/age";
import { Apps } from "@/components/apps";
import { Nodes } from "@/components/nodes";
import { Problems } from "@/components/problems";
import { UsageCharts } from "@/components/usage-charts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { type Poll, usePoll } from "@/hooks/use-poll";
import { colorOf } from "@/lib/colors.ts";
import { plural } from "@/lib/format.ts";
import type { History, Overview, Range } from "@/lib/types.ts";

const OVERVIEW_INTERVAL = 5_000;
const HISTORY_INTERVAL = 30_000;

const summarize = ({ problems, nodes, apps }: Overview): string => {
  const own = apps.filter((app) => !app.system);
  const pods = own.reduce((sum, app) => sum + app.pods.length, 0);
  const ready = nodes.filter((node) => node.ready).length;
  const trouble = problems.length === 0 ? "No problems found" : plural(problems.length, "problem");
  return `${trouble}. ${ready} of ${plural(nodes.length, "node")} ready, ${plural(own.length, "app")}, ${plural(pods, "pod")}.`;
};

const Header = ({ overview }: { overview: Poll<Overview> }) => (
  <header className="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3">
    <p className="text-2xl font-medium tracking-tight">Firefly</p>
    <div className="flex items-center gap-4 text-sm text-muted-foreground tabular-nums">
      {overview.data?.source === "sample" ? <span className="bg-muted px-2 py-1 text-foreground">Sample data</span> : null}
      {overview.receivedAt !== null ? (
        <span>
          Updated <Age since={overview.receivedAt} />
        </span>
      ) : null}
    </div>
  </header>
);

const Notice = ({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) => (
  <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 bg-critical-surface px-4 py-3.5 text-sm sm:px-5">
    <p className="max-w-[75ch]">{children}</p>
    {onRetry ? (
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    ) : null}
  </div>
);

const Loading = () => (
  <div role="status" aria-label="Loading the cluster's state" className="mt-6 grid gap-12">
    <Skeleton className="h-8 max-w-2xl bg-surface" />
    <Skeleton className="h-16 bg-surface" />
    <Skeleton className="h-80 bg-surface" />
  </div>
);

export const Dashboard = () => {
  const overview = usePoll<Overview>("/api/overview", OVERVIEW_INTERVAL);
  const [range, setRange] = useState<Range>("24h");
  const history = usePoll<History>(`/api/history?range=${range}`, HISTORY_INTERVAL);
  const colors = Object.fromEntries((history.data?.series ?? []).map((series, position) => [series.key, colorOf(series, position)]));
  const { data, error } = overview;

  return (
    <div className="mx-auto max-w-[1440px] px-5 pb-20 sm:px-8">
      <Header overview={overview} />
      <main>
        <h1 className="sr-only">Firefly dashboard</h1>
        {data ? (
          <p aria-live="polite" className="mt-6 max-w-[60ch] text-2xl leading-snug tracking-tight text-balance">
            {summarize(data)}
          </p>
        ) : null}
        {error ? (
          <Notice onRetry={overview.retry}>
            {error} {data ? "Everything below is the last answer that arrived." : "Check that k3s is running on firefly-pi."}
          </Notice>
        ) : null}
        {data && !data.metricsAvailable ? (
          <Notice>VictoriaMetrics isn&apos;t answering, so CPU, memory, disk and temperature figures are missing. Apps and problems are still current.</Notice>
        ) : null}
        {!data && !error ? <Loading /> : null}
        {data ? (
          <>
            <Problems problems={data.problems} metricsAvailable={data.metricsAvailable} />
            <UsageCharts history={history} range={range} onRange={setRange} />
            <Apps apps={data.apps} colors={colors} />
            <Nodes nodes={data.nodes} drive={data.drive} />
          </>
        ) : null}
      </main>
    </div>
  );
};
