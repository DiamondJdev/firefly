// Builders for Kubernetes objects, shared by the tests and the sample cluster.
import type { KubeState, Pod } from "./kube.ts";

type ContainerStatus = NonNullable<NonNullable<Pod["status"]>["containerStatuses"]>[number];
type Owner = { kind: string; name: string };

export type PodOptions = {
  name: string;
  namespace?: string;
  owner?: Owner;
  node?: string | null;
  phase?: string;
  reason?: string;
  limits?: (string | null)[];
  container?: string;
  status?: Partial<ContainerStatus>;
  conditions?: { type: string; status: string; reason?: string; message?: string; lastTransitionTime?: string }[];
};

export const makePod = (options: PodOptions): Pod => {
  const container = options.container ?? "app";
  const limits = options.limits ?? ["256Mi"];
  const containers = limits.map((memory, index) => ({
    name: index === 0 ? container : `${container}-${index}`,
    resources: memory === null ? {} : { limits: { memory } },
  }));
  return {
    metadata: {
      name: options.name,
      namespace: options.namespace ?? "default",
      ownerReferences: options.owner ? [{ ...options.owner, controller: true }] : undefined,
    },
    spec: { nodeName: options.node === null ? undefined : (options.node ?? "pi-1"), containers },
    status: {
      phase: options.phase ?? "Running",
      reason: options.reason,
      conditions: [{ type: "Ready", status: options.status?.ready === false || options.phase === "Failed" ? "False" : "True" }, ...(options.conditions ?? [])],
      containerStatuses: containers.map(({ name }, index) => ({
        name,
        ready: true,
        restartCount: 0,
        ...(index === 0 ? options.status : {}),
      })),
    },
  };
};

export const makeDeployment = (name: string, desired = 1, ready = desired, namespace = "default") => ({
  metadata: { name, namespace },
  spec: { replicas: desired },
  status: { readyReplicas: ready },
});

export const makeReplicaSet = (name: string, deployment: string, namespace = "default") => ({
  metadata: { name, namespace, ownerReferences: [{ kind: "Deployment", name: deployment, controller: true }] },
});

export const makeDaemonSet = (name: string, count: number, namespace = "default") => ({
  metadata: { name, namespace },
  status: { desiredNumberScheduled: count, numberReady: count },
});

export const makeNode = (name: string, ready = true, pressure: string[] = []) => ({
  metadata: { name },
  status: {
    conditions: [
      { type: "Ready", status: ready ? "True" : "Unknown" },
      ...pressure.map((type) => ({ type, status: "True" })),
    ],
  },
});

export const makeState = (parts: Partial<KubeState> = {}): KubeState => ({
  pods: [],
  nodes: [],
  deployments: [],
  replicaSets: [],
  statefulSets: [],
  daemonSets: [],
  events: [],
  ...parts,
});
