import { CircleCheck, Cpu, Database, HardDrive, MemoryStick, OctagonAlert, Thermometer } from "lucide-react";
import { Meter, Unavailable } from "@/components/meter";
import { Section } from "@/components/section";
import { cn } from "cn";
import { formatBytes, formatPercent } from "@/lib/format.ts";
import { DISK_RATIO, HOT_CELSIUS } from "@/lib/limits.ts";
import type { Meter as MeterValue, NodeRow } from "@/lib/types.ts";

const MAX_CELSIUS = 100;

type GaugeProps = {
  label: string;
  Icon: typeof Cpu;
  color: string;
  reading: { ratio: number; value: string; detail: string } | null;
  warnAt?: number;
  meterLabel: string;
};

const Gauge = ({ label, Icon, color, reading, warnAt = Infinity, meterLabel }: GaugeProps) => (
  <div className="min-w-0">
    <dt className="flex items-center gap-2 text-sm text-muted-foreground">
      <Icon aria-hidden className="size-4 shrink-0" style={{ color }} />
      {label}
    </dt>
    <dd className="mt-1.5 tabular-nums">
      {reading === null ? (
        <Unavailable />
      ) : (
        <span className="grid gap-2">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className={cn("text-lg font-medium", reading.ratio >= warnAt && "text-warning")}>{reading.value}</span>
            <span className="text-sm text-muted-foreground">{reading.detail}</span>
          </span>
          <Meter ratio={reading.ratio} warnAt={warnAt} color={color} label={meterLabel} />
        </span>
      )}
    </dd>
  </div>
);

const share = (value: MeterValue | null) =>
  value === null
    ? null
    : { ratio: value.used / value.total, value: formatPercent(value.used / value.total), detail: `${formatBytes(value.total - value.used)} free` };

const NodeItem = ({ node }: { node: NodeRow }) => {
  const StateIcon = node.ready ? CircleCheck : OctagonAlert;
  const { cpu, temperature } = node;
  return (
    <li className="bg-surface px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3">
        <h3 className="font-medium">{node.name}</h3>
        <p className={cn("flex items-center gap-1.5 text-sm", node.ready ? "text-good" : "text-critical")}>
          <StateIcon aria-hidden className="size-4" />
          {node.ready ? "Ready" : "Not ready"}
        </p>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4 lg:gap-x-8">
        <Gauge
          label="CPU"
          Icon={Cpu}
          color="var(--chart-1)"
          meterLabel={`${node.name} CPU`}
          reading={cpu === null ? null : { ratio: cpu, value: formatPercent(cpu), detail: "of all cores" }}
        />
        <Gauge label="Memory" Icon={MemoryStick} color="var(--chart-system)" meterLabel={`${node.name} memory`} reading={share(node.memory)} />
        <Gauge label="SD card" Icon={Database} color="var(--chart-3)" meterLabel={`${node.name} SD card`} reading={share(node.disk)} warnAt={DISK_RATIO} />
        <Gauge
          label="Temperature"
          Icon={Thermometer}
          color="var(--chart-5)"
          meterLabel={`${node.name} temperature, out of ${MAX_CELSIUS} °C`}
          warnAt={HOT_CELSIUS / MAX_CELSIUS}
          reading={temperature === null ? null : { ratio: temperature / MAX_CELSIUS, value: `${Math.round(temperature)} °C`, detail: `hot at ${HOT_CELSIUS} °C` }}
        />
      </dl>
    </li>
  );
};

const DriveItem = ({ drive }: { drive: MeterValue | null }) => (
  <li className="bg-surface px-4 py-4 sm:px-5">
    <h3 className="font-medium">Hard drive</h3>
    <p className="text-sm text-muted-foreground">Holds every volume and image. No backups.</p>
    <dl className="mt-4">
      <Gauge label="Space used" Icon={HardDrive} color="var(--chart-3)" meterLabel="Hard drive" reading={share(drive)} warnAt={DISK_RATIO} />
    </dl>
  </li>
);

export const Nodes = ({ nodes, drive }: { nodes: NodeRow[]; drive: MeterValue | null }) => (
  <Section id="nodes" title="Nodes and storage">
    <ul className="grid gap-1">
      {nodes.map((node) => (
        <NodeItem key={node.name} node={node} />
      ))}
      <DriveItem drive={drive} />
    </ul>
  </Section>
);
