import { z } from "zod";
import { sumKnown } from "./cluster.ts";
import { CHART_APPS, SYSTEM_NAMESPACES, UPSTREAM_TIMEOUT } from "./limits.ts";
import { type History, type HistorySeries, type Meter, type NodeUsage, podKey, type Range, type Usage } from "./types.ts";

const SCRAPE_SECONDS = 30; // scrape_interval in deploy/monitoring.yaml
const CONTAINER_CPU = 'rate(container_cpu_usage_seconds_total{container!=""}[2m])';
const CONTAINER_MEMORY = 'container_memory_working_set_bytes{container!=""}';
const DRIVE = 'mountpoint="/mnt/hdd"';
const NODE_QUERIES = {
  cpu: '1 - avg by (node) (rate(node_cpu_seconds_total{mode="idle"}[2m]))',
  memoryTotal: "node_memory_MemTotal_bytes",
  memoryFree: "node_memory_MemAvailable_bytes",
  diskTotal: 'max by (node) (node_filesystem_size_bytes{mountpoint="/"})',
  diskFree: 'max by (node) (node_filesystem_avail_bytes{mountpoint="/"})',
  temperature: "max by (node) (node_thermal_zone_temp)",
} as const;

const RANGES: Readonly<Record<Range, { seconds: number; step: number }>> = {
  "1h": { seconds: 3_600, step: 30 },
  "24h": { seconds: 86_400, step: 600 },
  "7d": { seconds: 604_800, step: 3_600 },
};

export const parseRange = (value: string | null): Range | null =>
  value !== null && Object.hasOwn(RANGES, value) ? (value as Range) : null;

const labels = z.record(z.string(), z.string());
const sample = z.tuple([z.number(), z.string()]);
const answer = <T extends z.ZodType>(result: T) => z.object({ status: z.literal("success"), data: z.object({ result: z.array(result) }) });
const vector = answer(z.object({ metric: labels, value: sample }));
const matrix = answer(z.object({ metric: labels, values: z.array(sample) }));

type Point = { labels: Record<string, string>; value: number };

export const parseVector = (body: unknown): Point[] =>
  vector
    .parse(body)
    .data.result.map(({ metric, value }) => ({ labels: metric, value: Number(value[1]) }))
    .filter(({ value }) => Number.isFinite(value));

export type PodSeries = { namespace: string; pod: string; values: (number | null)[] };

/** `times` is in ms. Each series is lined up with it, with null where there was no reading. */
export const parseMatrix = (body: unknown, times: number[]): PodSeries[] =>
  matrix.parse(body).data.result.map(({ metric, values }) => {
    const readings = new Map(values.map(([seconds, value]) => [seconds * 1000, Number(value)]));
    return {
      namespace: metric.namespace ?? "",
      pod: metric.pod ?? "",
      values: times.map((time) => {
        const value = readings.get(time);
        return value !== undefined && Number.isFinite(value) ? value : null;
      }),
    };
  });

const ask = async (path: string, params: Record<string, string>): Promise<unknown> => {
  const base = process.env.METRICS_URL;
  if (!base) throw new Error("METRICS_URL is not set");
  const response = await fetch(new URL(`${path}?${new URLSearchParams(params)}`, base), {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error(`VictoriaMetrics answered ${response.status}`);
  return response.json();
};

const query = async (expression: string) => parseVector(await ask("/api/v1/query", { query: expression }));

const byNode = async (expression: string) => new Map((await query(expression)).map(({ labels, value }) => [labels.node, value]));
const byPod = async (containers: string) =>
  new Map((await query(`sum by (namespace, pod) (${containers})`)).map(({ labels, value }) => [podKey(labels.namespace, labels.pod), value]));

const meter = (total: number | undefined, free: number | undefined): Meter | null =>
  total === undefined || free === undefined ? null : { used: total - free, total };

export const readUsage = async (): Promise<Usage> => {
  const [cpu, memory, driveTotal, driveFree, nodeCpu, memoryTotal, memoryFree, diskTotal, diskFree, temperature] = await Promise.all([
    byPod(CONTAINER_CPU),
    byPod(CONTAINER_MEMORY),
    query(`node_filesystem_size_bytes{${DRIVE}}`),
    query(`node_filesystem_avail_bytes{${DRIVE}}`),
    byNode(NODE_QUERIES.cpu),
    byNode(NODE_QUERIES.memoryTotal),
    byNode(NODE_QUERIES.memoryFree),
    byNode(NODE_QUERIES.diskTotal),
    byNode(NODE_QUERIES.diskFree),
    byNode(NODE_QUERIES.temperature),
  ]);
  const nodes = new Set([nodeCpu, memoryTotal, memoryFree, diskTotal, diskFree, temperature].flatMap((figures) => [...figures.keys()]));

  return {
    pods: Object.fromEntries(
      [...new Set([...cpu.keys(), ...memory.keys()])].map((key) => [key, { cpu: cpu.get(key) ?? null, memory: memory.get(key) ?? null }]),
    ),
    nodes: Object.fromEntries(
      [...nodes].map((name): [string, NodeUsage] => [
        name,
        {
          cpu: nodeCpu.get(name) ?? null,
          memory: meter(memoryTotal.get(name), memoryFree.get(name)),
          disk: meter(diskTotal.get(name), diskFree.get(name)),
          temperature: temperature.get(name) ?? null,
        },
      ]),
    ),
    drive: meter(driveTotal[0]?.value, driveFree[0]?.value),
  };
};

export const rangeTimes = (range: Range, now: number): number[] => {
  const { seconds, step } = RANGES[range];
  const end = Math.floor(now / 1000 / SCRAPE_SECONDS) * SCRAPE_SECONDS;
  return Array.from({ length: seconds / step + 1 }, (_, index) => (end - seconds + index * step) * 1000);
};

/**
 * The average over each step. It adds up a pod's containers at each reading before averaging, because
 * a restart starts a new series and averaging each one first would count the pod once per restart.
 * Readings taken while the pod didn't exist count as zero, and readings its node missed are left out.
 */
const averaged = (containers: string, step: number) => {
  const window = `[${step}s:${SCRAPE_SECONDS}s]`;
  const readings = `count_over_time((max by (node) (up{job="kubelet"} == 1))${window})`;
  return `sum_over_time((sum by (namespace, pod, node) (${containers}))${window}) / on (node) group_left () ${readings}`;
};

export type AppName = { name: string; namespace: string; system: boolean };

export const readHistory = async (range: Range, apps: AppName[], now: number): Promise<History> => {
  const times = rangeTimes(range, now);
  const { step } = RANGES[range];
  // nocache stops VictoriaMetrics from moving the start and end to round times.
  const params = { nocache: "1", start: String(times[0] / 1000), end: String(times[times.length - 1] / 1000), step: `${step}s` };
  const [cpu, memory] = await Promise.all([
    ask("/api/v1/query_range", { ...params, query: averaged(CONTAINER_CPU, step) }),
    ask("/api/v1/query_range", { ...params, query: averaged(CONTAINER_MEMORY, step) }),
  ]);
  return groupHistory(range, times, parseMatrix(cpu, times), parseMatrix(memory, times), apps);
};

const addSeries = (series: PodSeries[], length: number): (number | null)[] =>
  Array.from({ length }, (_, index) => sumKnown(series.map(({ values }) => values[index])));

// What Kubernetes adds to an app's name: "-hash-suffix", "-suffix" or "-0". Generated parts never
// contain vowels, y, 0, 1 or 3, which tells them apart from most words in another app's name.
const GENERATED = /^(-[bcdfghjklmnpqrstvwxz2456789]{1,10})?-[bcdfghjklmnpqrstvwxz2456789]{5}$|^-\d+$|^$/;

const OTHER = "other";
const SYSTEM = "system";

export const groupHistory = (range: Range, times: number[], cpu: PodSeries[], memory: PodSeries[], apps: AppName[]): History => {
  const longestFirst = apps.toSorted((a, b) => b.name.length - a.name.length);
  // Pods are matched by name because the owners of deleted pods are gone from the Kubernetes API.
  const keyOf = ({ namespace, pod }: PodSeries) => {
    if (SYSTEM_NAMESPACES.includes(namespace)) return SYSTEM;
    const app = longestFirst.find((app) => app.namespace === namespace && pod.startsWith(app.name) && GENERATED.test(pod.slice(app.name.length)));
    return app ? podKey(namespace, app.name) : OTHER;
  };

  const memoryByKey = Map.groupBy(memory, keyOf);
  const total = (key: string) => (memoryByKey.get(key) ?? []).flatMap(({ values }) => values).reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const charted = apps
    .filter((app) => !app.system)
    .map((app) => ({ name: app.name, key: podKey(app.namespace, app.name) }))
    .toSorted((a, b) => total(b.key) - total(a.key))
    .slice(0, CHART_APPS)
    .toSorted((a, b) => a.key.localeCompare(b.key));
  const chartedKeys = new Set(charted.map(({ key }) => key));
  const groupOf = (series: PodSeries) => {
    const key = keyOf(series);
    return key === SYSTEM || chartedKeys.has(key) ? key : OTHER;
  };

  const cpuGroups = Map.groupBy(cpu, groupOf);
  const memoryGroups = Map.groupBy(memory, groupOf);
  const groups: Pick<HistorySeries, "key" | "name" | "kind">[] = [
    ...charted.map((app) => ({ ...app, kind: "app" as const })),
    { key: OTHER, name: "Other apps", kind: "other" },
    { key: SYSTEM, name: "System", kind: "system" },
  ];
  return {
    range,
    times,
    series: groups
      .filter(({ key }) => cpuGroups.has(key) || memoryGroups.has(key))
      .map((group) => ({
        ...group,
        cpu: addSeries(cpuGroups.get(group.key) ?? [], times.length),
        memory: addSeries(memoryGroups.get(group.key) ?? [], times.length),
      })),
  };
};
