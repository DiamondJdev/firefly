import { readFile } from "node:fs/promises";
import { z } from "zod";
import { LOG_CHARACTERS, LOG_LINES, UPSTREAM_TIMEOUT } from "./limits.ts";
import type { LogTarget } from "./types.ts";

// Only the fields the page uses. Zod drops the rest, including env vars in pod specs.
const metadata = z.object({
  name: z.string(),
  namespace: z.string().default("default"),
  ownerReferences: z.array(z.object({ kind: z.string(), name: z.string(), controller: z.boolean().optional() })).optional(),
});

const terminated = z.object({
  exitCode: z.number(),
  reason: z.string().optional(),
  finishedAt: z.string().nullish(),
});
const containerState = z.object({
  waiting: z.object({ reason: z.string().optional() }).optional(),
  terminated: terminated.optional(),
});
const containerStatus = z.object({
  name: z.string(),
  ready: z.boolean(),
  restartCount: z.number(),
  state: containerState.optional(),
  lastState: containerState.optional(),
});
const container = z.object({
  restartPolicy: z.string().optional(),
  resources: z.object({ limits: z.record(z.string(), z.coerce.string()).optional() }).optional(),
});

const pod = z.object({
  metadata: metadata.extend({ deletionTimestamp: z.string().optional() }),
  spec: z.object({
    nodeName: z.string().optional(),
    containers: z.array(container),
    initContainers: z.array(container).optional(),
  }),
  status: z
    .object({
      phase: z.string().optional(),
      reason: z.string().optional(),
      conditions: z
        .array(
          z.object({
            type: z.string(),
            status: z.string(),
            reason: z.string().optional(),
            message: z.string().optional(),
            lastTransitionTime: z.string().nullish(),
          }),
        )
        .optional(),
      containerStatuses: z.array(containerStatus).optional(),
      initContainerStatuses: z.array(containerStatus).optional(),
    })
    .optional(),
});

const node = z.object({
  metadata: z.object({ name: z.string() }),
  status: z.object({ conditions: z.array(z.object({ type: z.string(), status: z.string() })).default([]) }),
});

const replicated = z.object({
  metadata,
  spec: z.object({ replicas: z.number().default(1) }),
  status: z.object({ readyReplicas: z.number().default(0) }).default({ readyReplicas: 0 }),
});
const daemonSet = z.object({
  metadata,
  status: z.object({ desiredNumberScheduled: z.number(), numberReady: z.number() }),
});

const event = z.object({
  reason: z.string().optional(),
  message: z.string().optional(),
  lastTimestamp: z.string().nullish(),
  eventTime: z.string().nullish(),
  series: z.object({ lastObservedTime: z.string().nullish() }).nullish(),
  involvedObject: z.object({ kind: z.string().default("Object"), namespace: z.string().optional(), name: z.string().default("unknown") }),
});

export type Pod = z.infer<typeof pod>;
export type KubeEvent = z.infer<typeof event>;
export type KubeState = {
  pods: Pod[];
  nodes: z.infer<typeof node>[];
  deployments: z.infer<typeof replicated>[];
  replicaSets: { metadata: z.infer<typeof metadata> }[];
  statefulSets: z.infer<typeof replicated>[];
  daemonSets: z.infer<typeof daemonSet>[];
  events: KubeEvent[];
};

const TOKEN_FILE = "/var/run/secrets/kubernetes.io/serviceaccount/token";

const apiUrl = () => {
  const { KUBE_API_URL, KUBERNETES_SERVICE_HOST: host, KUBERNETES_SERVICE_PORT: port = "443" } = process.env;
  if (KUBE_API_URL) return KUBE_API_URL;
  if (host) return `https://${host}:${port}`;
  throw new Error("No Kubernetes API address. Set KUBE_API_URL, or run `npm run dev:sample`.");
};

// The cluster's CA is trusted through NODE_EXTRA_CA_CERTS. Kubernetes rotates the token file,
// so it is read on every request.
const request = async (path: string) => {
  const token = process.env.KUBE_TOKEN ?? (await readFile(TOKEN_FILE, "utf8")).trim();
  const response = await fetch(new URL(path, apiUrl()), {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Kubernetes API answered ${response.status} for ${path.split("?")[0]}`, { cause: response.status });
  return response;
};

const list = async <T extends z.ZodType>(path: string, item: T): Promise<z.infer<T>[]> => {
  const body = await (await request(path)).json();
  return z.object({ items: z.array(item) }).parse(body).items;
};

export const readKube = async (): Promise<KubeState> => {
  const [pods, nodes, deployments, replicaSets, statefulSets, daemonSets, events] = await Promise.all([
    list("/api/v1/pods", pod),
    list("/api/v1/nodes", node),
    list("/apis/apps/v1/deployments", replicated),
    list("/apis/apps/v1/replicasets", z.object({ metadata })),
    list("/apis/apps/v1/statefulsets", replicated),
    list("/apis/apps/v1/daemonsets", daemonSet),
    list("/api/v1/events?fieldSelector=type%3DWarning", event),
  ]);
  return { pods, nodes, deployments, replicaSets, statefulSets, daemonSets, events };
};

const label = z.string().max(63).regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);
const logTarget = z.object({
  namespace: label,
  pod: z.string().max(253).regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/),
  container: label,
  previous: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
});

export const parseLogTarget = (params: URLSearchParams): LogTarget | null =>
  logTarget.safeParse(Object.fromEntries(params)).data ?? null;

export type LogResult = { text: string; run: "current" | "previous" };

// Kubernetes' own limitBytes cuts from the end, which would drop the lines that explain a crash.
const newest = (text: string): string => {
  if (text.length <= LOG_CHARACTERS) return text;
  const tail = text.slice(-LOG_CHARACTERS);
  return `[Earlier output left out]\n${tail.slice(tail.indexOf("\n") + 1)}`;
};

export const readLogs = async (target: LogTarget): Promise<LogResult> => {
  const query = new URLSearchParams({
    container: target.container,
    previous: String(target.previous),
    tailLines: String(LOG_LINES),
    timestamps: "true",
  });
  try {
    const response = await request(`/api/v1/namespaces/${target.namespace}/pods/${target.pod}/log?${query}`);
    return { text: newest(await response.text()), run: target.previous ? "previous" : "current" };
  } catch (error) {
    // Kubernetes answers 400 once the previous run's log has been cleaned up.
    if (target.previous && error instanceof Error && error.cause === 400) return readLogs({ ...target, previous: false });
    throw error;
  }
};
