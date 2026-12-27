import type { KubeState, Pod } from "./kube.ts";
import { SYSTEM_NAMESPACES } from "./limits.ts";
import { findProblems } from "./problems.ts";
import { type AppRow, type NodeRow, type Overview, type PodRow, podKey, type Usage } from "./types.ts";

const UNITS: Readonly<Record<string, number>> = {
  "": 1, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18,
  Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50, Ei: 2 ** 60,
};

export const parseQuantity = (text: string): number => {
  const match = /^([+-]?[\d.]+(?:[eE][+-]?\d+)?)([a-zA-Z]*)$/.exec(text);
  const unit = match ? UNITS[match[2]] : undefined;
  const value = match ? Number(match[1]) : NaN;
  if (unit === undefined || Number.isNaN(value)) throw new Error(`Not a Kubernetes quantity: ${text}`);
  return value * unit;
};

/** Null when any value is null, for limits: one unlimited part makes the whole unlimited. */
const sumAll = (values: (number | null)[]): number | null => (values.includes(null) ? null : sumKnown(values));

/** Null only when every value is null, for usage: a new pod shouldn't hide its siblings. */
export const sumKnown = (values: (number | null)[]): number | null => {
  const known = values.filter((value) => value !== null);
  return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0);
};

export const podMemoryLimit = (pod: Pod): number | null => {
  // Usage counts sidecars, so the limit has to as well.
  const sidecars = (pod.spec.initContainers ?? []).filter((container) => container.restartPolicy === "Always");
  return sumAll(
    [...pod.spec.containers, ...sidecars].map((container) => {
      const limit = container.resources?.limits?.memory;
      return limit === undefined ? null : parseQuantity(limit);
    }),
  );
};

type AppRef = { kind: string; namespace: string; name: string };
const appId = ({ kind, namespace, name }: AppRef) => `${namespace}/${kind}/${name}`;
const APP_KINDS: readonly string[] = ["Deployment", "StatefulSet", "DaemonSet"];

/** Returns a function that follows a pod's owner references up to its app. */
export const appFinder = (state: KubeState) => {
  const replicaSets = new Map(state.replicaSets.map((rs) => [podKey(rs.metadata.namespace, rs.metadata.name), rs]));
  return (pod: Pod): AppRef => {
    const { namespace, name } = pod.metadata;
    const controller = (owners: Pod["metadata"]["ownerReferences"]) => owners?.find((owner) => owner.controller);
    const owner = controller(pod.metadata.ownerReferences);
    const top =
      owner?.kind === "ReplicaSet"
        ? controller(replicaSets.get(podKey(namespace, owner.name))?.metadata.ownerReferences)
        : owner;
    return top && APP_KINDS.includes(top.kind) ? { kind: top.kind, namespace, name: top.name } : { kind: "Pod", namespace, name };
  };
};

/** True when a pod failed and no controller will start another. */
export const failedForGood = (pod: Pod): boolean =>
  pod.status?.phase === "Failed" && !pod.metadata.ownerReferences?.some((owner) => owner.controller);

// The kubelet reports each container, so those go stale when its node drops off. Kubernetes itself
// then turns the pod's Ready condition off.
const podReady = (pod: Pod): boolean =>
  !pod.metadata.deletionTimestamp && (pod.status?.conditions ?? []).some(({ type, status }) => type === "Ready" && status === "True");

const podStatus = (pod: Pod): string => {
  if (pod.metadata.deletionTimestamp) return "Terminating";
  const statuses = [...(pod.status?.initContainerStatuses ?? []), ...(pod.status?.containerStatuses ?? [])];
  const waiting = statuses.find((status) => status.state?.waiting?.reason)?.state?.waiting?.reason;
  return waiting ?? pod.status?.reason ?? pod.status?.phase ?? "Unknown";
};

const toPodRow = (pod: Pod, usage: Usage | null): PodRow => {
  const statuses = pod.status?.containerStatuses ?? [];
  const figures = usage?.pods[podKey(pod.metadata.namespace, pod.metadata.name)];
  return {
    name: pod.metadata.name,
    node: pod.spec.nodeName ?? null,
    status: podStatus(pod),
    ready: podReady(pod),
    restarts: statuses.reduce((sum, status) => sum + status.restartCount, 0),
    cpu: figures?.cpu ?? null,
    memory: figures?.memory ?? null,
    memoryLimit: podMemoryLimit(pod),
  };
};

type Copies = { ready: number; desired: number };

const workloads = (state: KubeState): (AppRef & Copies)[] => [
  ...[
    ["Deployment", state.deployments] as const,
    ["StatefulSet", state.statefulSets] as const,
  ].flatMap(([kind, items]) =>
    items.map(({ metadata, spec, status }) => ({
      kind, namespace: metadata.namespace, name: metadata.name, ready: status.readyReplicas, desired: spec.replicas,
    })),
  ),
  ...state.daemonSets.map(({ metadata, status }) => ({
    kind: "DaemonSet", namespace: metadata.namespace, name: metadata.name, ready: status.numberReady, desired: status.desiredNumberScheduled,
  })),
];

export const buildApps = (state: KubeState, usage: Usage | null): AppRow[] => {
  const appOf = appFinder(state);
  const pods = state.pods
    // Kubernetes keeps finished and evicted pods around long after a replacement is running.
    .filter((pod) => pod.status?.phase !== "Succeeded" && (pod.status?.phase !== "Failed" || failedForGood(pod)))
    .map((pod) => ({ app: appOf(pod), row: toPodRow(pod, usage) }));
  const podsByApp = Map.groupBy(pods, ({ app }) => appId(app));

  const known = workloads(state);
  const knownIds = new Set(known.map(appId));
  const loose = [...podsByApp]
    .filter(([id]) => !knownIds.has(id))
    .map(([, group]) => ({ ...group[0].app, ready: group.filter(({ row }) => row.ready).length, desired: group.length }));

  return [...known, ...loose]
    .map(({ ready, desired, ...app }) => {
      const rows = (podsByApp.get(appId(app)) ?? []).map(({ row }) => row).toSorted((a, b) => a.name.localeCompare(b.name));
      return {
        id: appId(app),
        name: app.name,
        namespace: app.namespace,
        system: SYSTEM_NAMESPACES.includes(app.namespace),
        ready,
        desired,
        nodes: [...new Set(rows.map((row) => row.node).filter((node) => node !== null))].toSorted(),
        restarts: rows.reduce((sum, row) => sum + row.restarts, 0),
        cpu: sumKnown(rows.map((row) => row.cpu)),
        memory: sumKnown(rows.map((row) => row.memory)),
        memoryLimit: sumAll(rows.map((row) => row.memoryLimit)),
        pods: rows,
      };
    })
    .toSorted((a, b) => Number(a.system) - Number(b.system) || a.name.localeCompare(b.name) || a.namespace.localeCompare(b.namespace));
};

const NO_USAGE = { cpu: null, memory: null, disk: null, temperature: null };

export const nodeReady = (node: KubeState["nodes"][number]) =>
  node.status.conditions.some((condition) => condition.type === "Ready" && condition.status === "True");

const buildNodes = (state: KubeState, usage: Usage | null): NodeRow[] =>
  state.nodes
    .map((node) => {
      const ready = nodeReady(node);
      // The metrics store repeats a node's last figures for a while after it goes down.
      return { name: node.metadata.name, ready, ...((ready && usage?.nodes[node.metadata.name]) || NO_USAGE) };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));

export const buildOverview = (state: KubeState, usage: Usage | null, now: number, source: Overview["source"]): Overview => ({
  source,
  metricsAvailable: usage !== null,
  apps: buildApps(state, usage),
  nodes: buildNodes(state, usage),
  drive: usage?.drive ?? null,
  problems: findProblems(state, usage, now),
});
