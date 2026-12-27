import { appFinder, failedForGood, nodeReady, podMemoryLimit } from "./cluster.ts";
import { formatPercent } from "./format.ts";
import type { KubeEvent, KubeState, Pod } from "./kube.ts";
import { CRASH_WINDOW, DISK_RATIO, EVENT_WINDOW, HOT_CELSIUS, MEMORY_LIMIT_RATIO, UNSCHEDULABLE_AFTER } from "./limits.ts";
import { type LogTarget, type Meter, type Problem, podKey, type Usage } from "./types.ts";

type Sign = Pick<Problem, "id" | "subject" | "object" | "severity"> & { reason: string; at?: string | null; logs?: LogTarget };

const WAITING: Readonly<Record<string, string>> = {
  CrashLoopBackOff: "Keeps crashing (CrashLoopBackOff)",
  ImagePullBackOff: "Can't pull its image (ImagePullBackOff)",
  ErrImagePull: "Can't pull its image (ErrImagePull)",
  ErrImageNeverPull: "Its image isn't on the node (ErrImageNeverPull)",
  InvalidImageName: "Its image name is not valid (InvalidImageName)",
  CreateContainerConfigError: "Its configuration is broken (CreateContainerConfigError)",
  CreateContainerError: "Its container can't be created (CreateContainerError)",
  RunContainerError: "Its container can't start (RunContainerError)",
};

const PRESSURE: Readonly<Record<string, string>> = {
  DiskPressure: "Low on disk space (DiskPressure)",
  MemoryPressure: "Low on memory (MemoryPressure)",
  PIDPressure: "Too many processes (PIDPressure)",
};

const within = (time: string | null | undefined, window: number, now: number) =>
  time != null && now - Date.parse(time) <= window;

const podSigns = (pod: Pod, subject: string, usage: Usage | null, now: number): Sign[] => {
  const { namespace, name } = pod.metadata;
  const base = { id: `Pod/${podKey(namespace, name)}`, subject, object: `pod ${name}` };
  const statuses = [...(pod.status?.initContainerStatuses ?? []), ...(pod.status?.containerStatuses ?? [])];

  const stopping = pod.metadata.deletionTimestamp !== undefined;
  const abandoned = !stopping && failedForGood(pod);
  const replaced = pod.status?.phase === "Failed" && !abandoned;

  const containers = statuses.flatMap((status): Sign[] => {
    const waiting = status.state?.waiting?.reason;
    const last = status.lastState?.terminated;
    const exit = status.state?.terminated ?? last;
    const crashed = !stopping && exit !== undefined && exit.exitCode !== 0 && within(exit.finishedAt, CRASH_WINDOW, now);
    const logs = { namespace, pod: name, container: status.name, previous: status.state?.terminated === undefined && last !== undefined };
    return [
      ...(waiting && WAITING[waiting]
        ? [{ ...base, severity: "critical" as const, reason: WAITING[waiting], logs: waiting === "CrashLoopBackOff" ? logs : undefined }]
        : []),
      ...(crashed
        ? [{ ...base, severity: status.state?.terminated && !replaced ? ("critical" as const) : ("warning" as const), reason: `${exit.reason ?? "Error"}, exit code ${exit.exitCode}`, at: exit.finishedAt, logs }]
        : []),
    ];
  });

  const unscheduled = pod.status?.conditions?.find(
    (condition) => condition.type === "PodScheduled" && condition.status === "False" && condition.reason === "Unschedulable",
  );
  const waitedLong = unscheduled?.lastTransitionTime != null && now - Date.parse(unscheduled.lastTransitionTime) > UNSCHEDULABLE_AFTER;

  const limit = podMemoryLimit(pod);
  const memory = usage?.pods[podKey(namespace, name)]?.memory;
  const nearLimit = limit !== null && limit > 0 && memory != null && memory / limit >= MEMORY_LIMIT_RATIO;

  return [
    ...containers,
    ...(abandoned ? [{ ...base, severity: "critical" as const, reason: `Stopped, and nothing will restart it (${pod.status?.reason ?? "Failed"})` }] : []),
    ...(waitedLong
      ? [{ ...base, severity: "critical" as const, reason: `No node can run it: ${unscheduled.message ?? "unschedulable"}`, at: unscheduled.lastTransitionTime }]
      : []),
    ...(nearLimit ? [{ ...base, severity: "warning" as const, reason: `Using ${formatPercent(memory / limit)} of its memory limit` }] : []),
  ];
};

const eventTime = (event: KubeEvent) => event.series?.lastObservedTime ?? event.lastTimestamp ?? event.eventTime ?? null;

const fullDisk = (disk: Meter) => disk.used / disk.total >= DISK_RATIO;

const nodeSigns = (state: KubeState, usage: Usage | null): Sign[] =>
  state.nodes.flatMap((node): Sign[] => {
    const { name } = node.metadata;
    const base = { id: `Node//${name}`, subject: name, object: "node" };
    if (!nodeReady(node)) return [{ ...base, severity: "critical", reason: "Not ready. Its pods may be down" }];
    const figures = usage?.nodes[name];
    const silent = usage !== null && (!figures?.memory || !figures.disk);
    const running = state.pods.filter((pod) => pod.spec.nodeName === name && pod.status?.phase === "Running");
    // Pod figures come from the kubelet, which can fail while the node's own figures still arrive.
    const podsSilent = usage !== null && running.length > 0 && running.every(({ metadata }) => usage.pods[podKey(metadata.namespace, metadata.name)]?.memory == null);
    return [
      ...(silent ? [{ ...base, severity: "warning" as const, reason: "Not reporting its load, so its memory and SD card can't be checked" }] : []),
      ...(podsSilent ? [{ ...base, severity: "warning" as const, reason: "Not reporting its pods' usage, so their memory limits can't be checked" }] : []),
      ...node.status.conditions
        .filter((condition) => condition.status === "True" && PRESSURE[condition.type])
        .map((condition) => ({ ...base, severity: "critical" as const, reason: PRESSURE[condition.type] })),
      ...(figures?.disk && fullDisk(figures.disk)
        ? [{ ...base, severity: "warning" as const, reason: `SD card is ${formatPercent(figures.disk.used / figures.disk.total)} full` }]
        : []),
      ...(figures?.temperature != null && figures.temperature >= HOT_CELSIUS
        ? [{ ...base, severity: "warning" as const, reason: `Running hot at ${Math.round(figures.temperature)} °C` }]
        : []),
    ];
  });

const driveSigns = (usage: Usage | null): Sign[] => {
  if (usage === null) return [];
  const base = { id: "Drive", subject: "Hard drive", object: "firefly-pi", severity: "warning" as const };
  if (usage.drive === null) return [{ ...base, reason: "Not reporting its free space" }];
  return fullDisk(usage.drive) ? [{ ...base, reason: `${formatPercent(usage.drive.used / usage.drive.total)} full` }] : [];
};

const latest = (times: (string | null | undefined)[]) =>
  times.filter((time) => time != null).toSorted((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;

const toProblem = (signs: Sign[]): Problem => ({
  id: signs[0].id,
  subject: signs[0].subject,
  object: signs[0].object,
  severity: signs.some((sign) => sign.severity === "critical") ? "critical" : "warning",
  reasons: [...new Set(signs.map((sign) => sign.reason))],
  at: latest(signs.map((sign) => sign.at)),
  logs: signs.find((sign) => sign.logs)?.logs ?? null,
});

export const findProblems = (state: KubeState, usage: Usage | null, now: number): Problem[] => {
  const appOf = appFinder(state);
  const pods = state.pods.filter((pod) => pod.status?.phase !== "Succeeded");
  const podsById = new Map(state.pods.map((pod) => [`Pod/${podKey(pod.metadata.namespace, pod.metadata.name)}`, pod]));

  const events = state.events.flatMap((event): Sign[] => {
    const { kind, namespace = "", name } = event.involvedObject;
    const id = `${kind}/${podKey(namespace, name)}`;
    const pod = podsById.get(id);
    const at = eventTime(event);
    if (!within(at, EVENT_WINDOW, now) || pod?.status?.phase === "Succeeded") return [];
    const reason = [event.reason, event.message].filter(Boolean).join(": ") || "Warning event";
    return [{ id, subject: pod ? appOf(pod).name : name, object: kind === "Pod" ? `pod ${name}` : kind.toLowerCase(), severity: "warning", reason, at }];
  });

  const signs = [
    ...pods.flatMap((pod) => podSigns(pod, appOf(pod).name, usage, now)),
    ...nodeSigns(state, usage),
    ...driveSigns(usage),
    ...events,
  ];
  const time = (problem: Problem) => (problem.at ? Date.parse(problem.at) : 0);
  return [...Map.groupBy(signs, (sign) => sign.id).values()]
    .map(toProblem)
    .toSorted(
      (a, b) =>
        Number(b.severity === "critical") - Number(a.severity === "critical") || time(b) - time(a) || a.subject.localeCompare(b.subject),
    );
};
