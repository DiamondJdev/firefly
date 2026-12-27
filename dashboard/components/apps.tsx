import { ChevronRight, CircleCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Meter, Unavailable } from "@/components/meter";
import { Section } from "@/components/section";
import { cn } from "cn";
import { OTHER_COLOR, SYSTEM_COLOR } from "@/lib/colors.ts";
import { formatBytes, formatCores, formatPercent, plural } from "@/lib/format.ts";
import { MEMORY_LIMIT_RATIO } from "@/lib/limits.ts";
import { type AppRow, type PodRow, podKey } from "@/lib/types.ts";

// The heading, every app and every pod share these columns. Below xl each figure carries its own label instead.
const COLUMNS = "xl:grid xl:grid-cols-[minmax(0,1fr)_9rem_9rem_5rem_5rem_17rem] xl:items-center xl:gap-x-6";

const Figure = ({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) => (
  <div className={cn("min-w-0", className)}>
    <dt className="mb-0.5 text-xs text-muted-foreground xl:sr-only">{label}</dt>
    <dd className="tabular-nums">{children}</dd>
  </div>
);

const Status = ({ good, children }: { good: boolean; children: React.ReactNode }) => {
  const Icon = good ? CircleCheck : TriangleAlert;
  return (
    <span className={cn("flex items-center gap-1.5", good ? "text-good" : "text-warning")}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  );
};

const Memory = ({ name, used, limit, color }: { name: string; used: number | null; limit: number | null; color: string }) => {
  if (used === null) return <Unavailable />;
  if (!limit)
    return (
      <>
        {formatBytes(used)} <span className="text-muted-foreground">with no limit</span>
      </>
    );
  const ratio = used / limit;
  return (
    <span className="grid gap-1.5">
      <span className="flex justify-between gap-3">
        <span>
          {formatBytes(used)} <span className="text-muted-foreground">of {formatBytes(limit)}</span>
        </span>
        {ratio >= MEMORY_LIMIT_RATIO ? <Status good={false}>{formatPercent(ratio)}</Status> : formatPercent(ratio)}
      </span>
      <Meter ratio={ratio} warnAt={MEMORY_LIMIT_RATIO} color={color} label={`${name} memory`} />
    </span>
  );
};

type FiguresProps = { row: AppRow | PodRow; color: string; status: React.ReactNode; nodes: React.ReactNode };

const Figures = ({ row, color, status, nodes }: FiguresProps) => {
  const isApp = "pods" in row;
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 xl:contents">
      <Figure label={isApp ? "Copies" : "Status"}>{status}</Figure>
      <Figure label={isApp ? "Nodes" : "Node"}>{nodes}</Figure>
      <Figure label="Restarts" className="xl:text-right">
        <span className={cn(row.restarts === 0 && "text-muted-foreground")}>{row.restarts}</span>
      </Figure>
      <Figure label="CPU cores" className="xl:text-right">
        {row.cpu === null ? <Unavailable /> : formatCores(row.cpu)}
      </Figure>
      <Figure label="Memory" className="col-span-full xl:col-span-1">
        <Memory name={row.name} used={row.memory} limit={row.memoryLimit} color={color} />
      </Figure>
    </dl>
  );
};

const PodLine = ({ pod, color }: { pod: PodRow; color: string }) => (
  <li className={cn("bg-background/50 py-3 pr-4 pl-10 text-sm sm:pr-5 xl:pl-11", COLUMNS)}>
    <p className="break-all text-muted-foreground">{pod.name}</p>
    <Figures
      row={pod}
      color={color}
      status={<Status good={pod.ready}>{pod.ready || pod.status !== "Running" ? pod.status : "Not ready"}</Status>}
      nodes={pod.node ?? "None yet"}
    />
  </li>
);

const AppItem = ({ app, color, showNamespace }: { app: AppRow; color: string; showNamespace: boolean }) => {
  const [open, setOpen] = useState(!app.system);
  const [first, ...others] = app.pods;
  // With one pod, its figures are the app's figures, so the pod's name joins the app's row.
  const single = first !== undefined && others.length === 0;
  return (
    <li className="bg-surface">
      <div className={cn("px-4 py-4 sm:px-5", COLUMNS)}>
        <div className="flex min-w-0 gap-3">
          <span aria-hidden className="mt-1.5 size-3 shrink-0" style={{ background: color }} />
          <div className="min-w-0">
            <h3 className="font-medium wrap-anywhere">
              {app.name}
              {showNamespace ? <span className="ml-2 text-sm font-normal text-muted-foreground">{app.namespace}</span> : null}
            </h3>
            {single && first.name !== app.name ? <p className="text-sm break-all text-muted-foreground">{first.name}</p> : null}
            {first === undefined ? <p className="text-sm text-muted-foreground">No pods</p> : null}
            {others.length > 0 ? (
              <button
                type="button"
                aria-expanded={open}
                aria-label={`${open ? "Hide" : "Show"} pods of ${app.name}`}
                onClick={() => setOpen((value) => !value)}
                className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground max-sm:min-h-11"
              >
                {plural(app.pods.length, "pod")}
                <ChevronRight aria-hidden className={cn("size-4 transition-transform duration-150", open && "rotate-90")} />
              </button>
            ) : null}
          </div>
        </div>
        <Figures
          row={app}
          color={color}
          status={
            <Status good={app.ready >= app.desired}>
              {app.ready} of {app.desired} ready
            </Status>
          }
          nodes={
            <>
              {plural(app.nodes.length, "node")}
              {single && first.node ? <span className="block text-sm text-muted-foreground">{first.node}</span> : null}
            </>
          }
        />
        {single && !first.ready && first.status !== "Running" ? (
          <p className="mt-2 text-sm text-warning xl:col-span-full xl:mt-1 xl:pl-6">{first.status}</p>
        ) : null}
      </div>
      {open && others.length > 0 ? (
        <ul className="grid gap-0.5 pb-2">
          {app.pods.map((pod) => (
            <PodLine key={pod.name} pod={pod} color={color} />
          ))}
        </ul>
      ) : null}
    </li>
  );
};

const HEADINGS = ["App", "Copies", "Nodes", "Restarts", "CPU cores", "Memory"];

type AppsProps = { apps: AppRow[]; colors: Readonly<Record<string, string>> };

export const Apps = ({ apps, colors }: AppsProps) => {
  const [systemOpen, setSystemOpen] = useState(false);
  const own = apps.filter((app) => !app.system);
  const system = apps.filter((app) => app.system);
  const names = apps.map((app) => app.name);
  const toItem = (app: AppRow) => (
    <AppItem
      key={app.id}
      app={app}
      color={app.system ? SYSTEM_COLOR : (colors[podKey(app.namespace, app.name)] ?? OTHER_COLOR)}
      showNamespace={names.indexOf(app.name) !== names.lastIndexOf(app.name)}
    />
  );

  return (
    <Section id="apps" title="Apps and pods" note="Each Pi has four CPU cores. Restarts go back to zero when you redeploy.">
      <div aria-hidden className={cn("hidden px-5 pb-2 text-sm text-muted-foreground", COLUMNS)}>
        {HEADINGS.map((heading) => (
          <span key={heading} className={cn((heading === "Restarts" || heading === "CPU cores") && "text-right whitespace-nowrap")}>
            {heading}
          </span>
        ))}
      </div>
      {own.length === 0 ? (
        <p className="bg-surface px-4 py-4 text-sm text-muted-foreground sm:px-5">
          None of your apps are deployed. Deploy one with deploy/ship.sh and it shows up here within a few seconds.
        </p>
      ) : (
        <ul className="grid gap-1">{own.map(toItem)}</ul>
      )}
      {system.length > 0 ? (
        <>
          <button
            type="button"
            aria-expanded={systemOpen}
            onClick={() => setSystemOpen((value) => !value)}
            className="mt-1 flex min-h-12 w-full items-center gap-3 bg-surface px-4 py-3 text-left hover:bg-muted sm:px-5"
          >
            <span aria-hidden className="size-3 shrink-0" style={{ background: SYSTEM_COLOR }} />
            <span className="grow">
              <span className="font-medium">System</span>{" "}
              <span className="text-sm text-muted-foreground">{plural(system.length, "app")} that keep Firefly running</span>
            </span>
            <ChevronRight aria-hidden className={cn("size-4 text-muted-foreground transition-transform duration-150", systemOpen && "rotate-90")} />
          </button>
          {systemOpen ? <ul className="mt-1 grid gap-1">{system.map(toItem)}</ul> : null}
        </>
      ) : null}
    </Section>
  );
};
