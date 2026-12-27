export type Meter = { used: number; total: number };

export type NodeUsage = {
  cpu: number | null; // 0 to 1
  memory: Meter | null; // bytes
  disk: Meter | null; // the SD card, bytes
  temperature: number | null; // Celsius
};

export type PodUsage = { cpu: number | null; memory: number | null }; // cores, bytes

export type Usage = {
  pods: Readonly<Record<string, PodUsage>>; // keyed by podKey()
  nodes: Readonly<Record<string, NodeUsage>>;
  drive: Meter | null;
};

export type PodRow = PodUsage & {
  name: string;
  node: string | null;
  status: string;
  ready: boolean;
  restarts: number;
  memoryLimit: number | null;
};

export type AppRow = PodUsage & {
  id: string;
  name: string;
  namespace: string;
  system: boolean;
  ready: number;
  desired: number;
  nodes: string[];
  restarts: number;
  memoryLimit: number | null;
  pods: PodRow[];
};

export type NodeRow = NodeUsage & { name: string; ready: boolean };

export type LogTarget = { namespace: string; pod: string; container: string; previous: boolean };

export type Severity = "critical" | "warning";

export type Problem = {
  id: string;
  severity: Severity;
  subject: string; // the app, or the object itself when it has no app
  object: string; // such as "pod landing-7d9f"
  reasons: string[];
  at: string | null; // ISO time of the latest sign of trouble, when known
  logs: LogTarget | null;
};

export type Overview = {
  source: "live" | "sample";
  metricsAvailable: boolean;
  apps: AppRow[];
  nodes: NodeRow[];
  drive: Meter | null;
  problems: Problem[];
};

export type Range = "1h" | "24h" | "7d";

export type HistorySeries = {
  key: string;
  name: string;
  kind: "app" | "other" | "system";
  cpu: (number | null)[];
  memory: (number | null)[];
};

export type History = { range: Range; times: number[]; series: HistorySeries[] }; // times in ms

export const podKey = (namespace: string, name: string) => `${namespace}/${name}`;
