// A made-up cluster for `npm run dev:sample`. It goes through the same functions as live data.
import { makeDaemonSet, makeDeployment, makeNode, makePod, makeReplicaSet, makeState } from "./fixtures.ts";
import type { KubeState, LogResult } from "./kube.ts";
import { groupHistory, type AppName, type PodSeries, rangeTimes } from "./metrics.ts";
import { type History, podKey, type Range, type Usage } from "./types.ts";

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;

type SamplePod = { namespace: string; name: string; cpu: number; memory: number };
const POD_FIGURES: readonly SamplePod[] = [
  { namespace: "default", name: "landing-7d9f8c6b5-x2x9k", cpu: 0.004, memory: 84 * MiB },
  { namespace: "default", name: "notes-api-6c4b7d9f8-4kq2m", cpu: 0.062, memory: 212 * MiB },
  { namespace: "default", name: "notes-api-6c4b7d9f8-p8v7z", cpu: 0.055, memory: 198 * MiB },
  { namespace: "default", name: "photo-indexer-with-a-long-name-5f6d7c8b9-lw4tn", cpu: 0.81, memory: 473 * MiB },
  { namespace: "default", name: "bt", cpu: 0.12, memory: 690 * MiB },
  { namespace: "monitoring", name: "victoria-metrics-58d6c9b7f-r5t8w", cpu: 0.021, memory: 121 * MiB },
  { namespace: "kube-system", name: "traefik-6d5f7b8c9-h2j4k", cpu: 0.009, memory: 71 * MiB },
  { namespace: "kube-system", name: "coredns-7b9c8d6f5-m3n6p", cpu: 0.006, memory: 32 * MiB },
];

const SAMPLE_NODES: Usage["nodes"] = {
  "firefly-pi": { cpu: 0.34, memory: { used: 4.6 * GiB, total: 7.9 * GiB }, disk: { used: 17 * GiB, total: 28 * GiB }, temperature: 58 },
  "firefly-pi-2": { cpu: 0.06, memory: { used: 1.1 * GiB, total: 7.9 * GiB }, disk: { used: 9 * GiB, total: 28 * GiB }, temperature: 47 },
};

const APPS: readonly { name: string; hash: string; namespace?: string; copies?: number; ready?: number }[] = [
  { name: "landing", hash: "7d9f8c6b5" },
  { name: "notes-api", hash: "6c4b7d9f8", copies: 2 },
  { name: "photo-indexer-with-a-long-name", hash: "5f6d7c8b9" },
  { name: "recipes", hash: "84f5b6c7d", ready: 0 },
  { name: "victoria-metrics", hash: "58d6c9b7f", namespace: "monitoring" },
  { name: "traefik", hash: "6d5f7b8c9", namespace: "kube-system" },
  { name: "coredns", hash: "7b9c8d6f5", namespace: "kube-system" },
];

export const sampleKube = (now: number): KubeState => {
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const owned = (rs: string) => ({ kind: "ReplicaSet", name: rs });
  return makeState({
    nodes: [makeNode("firefly-pi"), makeNode("firefly-pi-2")],
    deployments: APPS.map(({ name, namespace, copies = 1, ready }) => makeDeployment(name, copies, ready, namespace)),
    replicaSets: APPS.map(({ name, namespace, hash }) => makeReplicaSet(`${name}-${hash}`, name, namespace)),
    daemonSets: [makeDaemonSet("svclb-traefik", 2, "kube-system")],
    pods: [
      makePod({ name: "landing-7d9f8c6b5-x2x9k", owner: owned("landing-7d9f8c6b5"), node: "firefly-pi" }),
      makePod({ name: "notes-api-6c4b7d9f8-4kq2m", owner: owned("notes-api-6c4b7d9f8"), node: "firefly-pi", limits: ["384Mi"] }),
      makePod({
        name: "notes-api-6c4b7d9f8-p8v7z",
        owner: owned("notes-api-6c4b7d9f8"),
        node: "firefly-pi-2",
        limits: ["384Mi"],
        container: "api",
        status: { restartCount: 1, lastState: { terminated: { exitCode: 137, reason: "OOMKilled", finishedAt: ago(192) } } },
      }),
      makePod({
        name: "photo-indexer-with-a-long-name-5f6d7c8b9-lw4tn",
        owner: owned("photo-indexer-with-a-long-name-5f6d7c8b9"),
        node: "firefly-pi",
        limits: ["512Mi"],
      }),
      makePod({
        name: "recipes-84f5b6c7d-9zx3c",
        owner: owned("recipes-84f5b6c7d"),
        node: "firefly-pi",
        container: "recipes",
        status: {
          ready: false,
          restartCount: 14,
          state: { waiting: { reason: "CrashLoopBackOff" } },
          lastState: { terminated: { exitCode: 1, reason: "Error", finishedAt: ago(3) } },
        },
      }),
      makePod({ name: "bt", node: "firefly-pi", limits: [null] }),
      makePod({ name: "victoria-metrics-58d6c9b7f-r5t8w", namespace: "monitoring", owner: owned("victoria-metrics-58d6c9b7f"), node: "firefly-pi", limits: ["384Mi"] }),
      makePod({ name: "traefik-6d5f7b8c9-h2j4k", namespace: "kube-system", owner: owned("traefik-6d5f7b8c9"), node: "firefly-pi", limits: [null] }),
      makePod({ name: "coredns-7b9c8d6f5-m3n6p", namespace: "kube-system", owner: owned("coredns-7b9c8d6f5"), node: "firefly-pi", limits: ["170Mi"] }),
      ...["firefly-pi", "firefly-pi-2"].map((node, index) =>
        makePod({ name: `svclb-traefik-${index}`, namespace: "kube-system", owner: { kind: "DaemonSet", name: "svclb-traefik" }, node, limits: [null] }),
      ),
    ],
    events: [
      {
        reason: "Unhealthy",
        message: "Readiness probe failed: Get \"http://10.42.0.31:3000/\": dial tcp 10.42.0.31:3000: connect: connection refused",
        lastTimestamp: ago(3),
        involvedObject: { kind: "Pod", namespace: "default", name: "recipes-84f5b6c7d-9zx3c" },
      },
    ],
  });
};

export const sampleUsage = (): Usage => ({
  pods: Object.fromEntries(POD_FIGURES.map(({ namespace, name, cpu, memory }) => [podKey(namespace, name), { cpu, memory }])),
  nodes: SAMPLE_NODES,
  drive: { used: 412 * GiB, total: 1863 * GiB },
});

/** A repeatable wobble around 1. */
const wobble = (time: number, seed: number) =>
  1 + 0.18 * Math.sin(time / 1.7e6 + seed * 2.1) + 0.09 * Math.sin(time / 3.1e5 + seed * 5.3) + 0.04 * Math.sin(time / 4.3e4 + seed);

export const sampleHistory = (range: Range, apps: AppName[], now: number): History => {
  const times = rangeTimes(range, now);
  const series = (figure: "cpu" | "memory", strength: number): PodSeries[] =>
    POD_FIGURES.map((pod, seed) => ({
      namespace: pod.namespace,
      pod: pod.name,
      values: times.map((time) => pod[figure] * (1 + (wobble(time, seed) - wobble(times[times.length - 1], seed)) * strength)),
    }));
  return groupHistory(range, times, series("cpu", 2), series("memory", 0.4), apps);
};

export const sampleLogs = (now: number): LogResult => ({
  run: "previous",
  text: [
    "recipes 1.4.0 starting on port 3000",
    "loading configuration from /app/config.json",
    "connecting to database at recipes-db:5432",
    "Error: getaddrinfo ENOTFOUND recipes-db",
    "    at GetAddrInfoReqWrap.onlookupall [as oncomplete] (node:dns:122:26)",
    "    at async connect (file:///app/server/db.js:31:3)",
    "exiting with code 1",
  ]
    .map((line, index) => `${new Date(now - 190_000 + index * 340).toISOString()} ${line}`)
    .join("\n"),
});
