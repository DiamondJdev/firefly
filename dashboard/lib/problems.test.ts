import assert from "node:assert/strict";
import { test } from "node:test";
import { makeDeployment, makeNode, makePod, makeReplicaSet, makeState, type PodOptions } from "./fixtures.ts";
import type { KubeState } from "./kube.ts";
import { findProblems } from "./problems.ts";
import type { Usage } from "./types.ts";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const find = (state: Partial<KubeState>, usage: Usage | null = null) => findProblems(makeState(state), usage, NOW);
const podProblems = (options: Partial<PodOptions>) => find({ pods: [makePod({ name: "web-1", ...options })] });
const crashed = (minutes: number, exitCode = 137) => ({ terminated: { exitCode, reason: "OOMKilled", finishedAt: ago(minutes) } });

test("a healthy cluster has no problems", () => {
  assert.deepEqual(find({ nodes: [makeNode("pi-1")], pods: [makePod({ name: "web-1" })] }), []);
});

for (const reason of ["CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull", "ErrImageNeverPull", "InvalidImageName", "CreateContainerConfigError", "CreateContainerError", "RunContainerError"]) {
  test(`${reason} is critical`, () => {
    const [problem] = podProblems({ status: { ready: false, state: { waiting: { reason } } } });
    assert.equal(problem.severity, "critical");
    assert.match(problem.reasons[0], new RegExp(reason));
  });
}

test("a container that is just starting is not a problem", () => {
  assert.deepEqual(podProblems({ status: { ready: false, state: { waiting: { reason: "ContainerCreating" } } } }), []);
});

test("a crash counts for 24 hours and links to the previous run's log", () => {
  const status = (minutes: number) => ({ restartCount: 1, lastState: crashed(minutes) });
  const [problem] = podProblems({ status: status(23 * 60) });
  assert.equal(problem.severity, "warning");
  assert.match(problem.reasons[0], /OOMKilled.*137/);
  assert.equal(problem.at, ago(23 * 60));
  assert.deepEqual(problem.logs, { namespace: "default", pod: "web-1", container: "app", previous: true });
  assert.deepEqual(podProblems({ status: status(25 * 60) }), []);
});

test("a clean exit is not a problem", () => {
  assert.deepEqual(podProblems({ status: { restartCount: 1, lastState: crashed(1, 0) } }), []);
});

test("a container that crashed and has not restarted links to its current log", () => {
  const [problem] = podProblems({ status: { ready: false, state: crashed(1) } });
  assert.equal(problem.logs?.previous, false);
  assert.equal(problem.severity, "critical");
});

test("an image that will not pull has no log", () => {
  const [problem] = podProblems({ status: { ready: false, state: { waiting: { reason: "ErrImagePull" } } } });
  assert.equal(problem.logs, null);
});

test("an unschedulable pod counts after a minute", () => {
  const waiting = (minutes: number) =>
    podProblems({
      node: null,
      phase: "Pending",
      conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "Insufficient memory", lastTransitionTime: ago(minutes) }],
    });
  assert.deepEqual(waiting(0.5), []);
  assert.match(waiting(2)[0].reasons[0], /Insufficient memory/);
});

test("warning events count for an hour and join the pod's row", () => {
  const event = (minutes: number, name = "web-1") => ({
    reason: "Unhealthy",
    message: "Readiness probe failed",
    lastTimestamp: ago(minutes),
    involvedObject: { kind: "Pod", namespace: "default", name },
  });
  assert.equal(find({ events: [event(59)] }).length, 1);
  assert.deepEqual(find({ events: [event(61)] }), []);

  const state = {
    deployments: [makeDeployment("web")],
    replicaSets: [makeReplicaSet("web-rs", "web")],
    pods: [makePod({ name: "web-1", owner: { kind: "ReplicaSet", name: "web-rs" }, status: { state: { waiting: { reason: "CrashLoopBackOff" } } } })],
    events: [event(5), event(3)],
  };
  const [problem, ...rest] = find(state);
  assert.equal(rest.length, 0);
  assert.equal(problem.subject, "web");
  assert.equal(problem.object, "pod web-1");
  assert.equal(problem.reasons.length, 2);
  assert.equal(problem.at, ago(3));
});

test("warnings about a completed pod are left out", () => {
  const events = [{ reason: "FailedMount", lastTimestamp: ago(1), involvedObject: { kind: "Pod", namespace: "default", name: "web-1" } }];
  assert.deepEqual(find({ pods: [makePod({ name: "web-1", phase: "Succeeded" })], events }), []);
});

test("nodes that are down or under pressure are problems", () => {
  const problems = find({ nodes: [makeNode("pi-1", false), makeNode("pi-2", true, ["DiskPressure"])] });
  assert.deepEqual(problems.map((problem) => problem.subject), ["pi-1", "pi-2"]);
  assert.match(problems[1].reasons[0], /disk/i);
});

test("memory, disk and heat thresholds", () => {
  const usage = (memory: number, disk: number, drive: number, temperature: number): Usage => ({
    pods: { "default/web-1": { cpu: 0, memory } },
    nodes: { "pi-1": { cpu: 0, memory: { used: 1, total: 100 }, disk: { used: disk, total: 100 }, temperature } },
    drive: { used: drive, total: 100 },
  });
  const state = { nodes: [makeNode("pi-1")], pods: [makePod({ name: "web-1", limits: ["1000"] })] };
  assert.deepEqual(find(state, usage(899, 84, 84, 79)), []);
  const problems = find(state, usage(900, 85, 85, 80));
  assert.deepEqual(problems.map((problem) => [problem.subject, problem.reasons.length]), [["Hard drive", 1], ["pi-1", 2], ["web-1", 1]]);
});

test("figures that go missing while metrics work are a problem", () => {
  const usage: Usage = { pods: {}, nodes: {}, drive: null };
  assert.deepEqual(find({ nodes: [makeNode("pi-1")] }, usage).map((problem) => problem.subject), ["Hard drive", "pi-1"]);
});

test("a pod being shut down on purpose has not crashed", () => {
  const pod = makePod({ name: "web-1", status: { ready: false, state: crashed(1, 143) } });
  assert.deepEqual(find({ pods: [{ ...pod, metadata: { ...pod.metadata, deletionTimestamp: ago(0) } }] }), []);
});

test("critical problems come first", () => {
  const problems = find({
    nodes: [makeNode("z-node", false)],
    pods: [makePod({ name: "a-pod", status: { restartCount: 1, lastState: crashed(1) } })],
  });
  assert.deepEqual(problems.map((problem) => problem.severity), ["critical", "warning"]);
});

test("a failed pod is critical when nothing replaces it", () => {
  const evicted = (owner?: PodOptions["owner"]) => {
    const pod = makePod({ name: "web-1", phase: "Failed", reason: "Evicted", owner });
    return find({ pods: [{ ...pod, status: { ...pod.status, containerStatuses: undefined } }] });
  };
  assert.deepEqual(evicted().map((problem) => problem.severity), ["critical"]);
  assert.match(evicted()[0].reasons[0], /Evicted/);
  assert.deepEqual(evicted({ kind: "StatefulSet", name: "web" }), []);

  const exited = (owner?: PodOptions["owner"]) => podProblems({ phase: "Failed", owner, status: { ready: false, state: crashed(1, 1) } });
  assert.equal(exited()[0].severity, "critical");
  // The Job may have succeeded on a later try, and the dashboard doesn't read Jobs.
  assert.equal(exited({ kind: "Job", name: "web" })[0].severity, "warning");
});

test("a node whose pods report no usage is a problem, even while its own load arrives", () => {
  const meter = { used: 1, total: 100 };
  const usage = (pods: Usage["pods"]): Usage => ({ pods, nodes: { "pi-1": { cpu: 0, memory: meter, disk: meter, temperature: 40 } }, drive: meter });
  const state = { nodes: [makeNode("pi-1")], pods: [makePod({ name: "web-1" }), makePod({ name: "web-2" })] };
  assert.match(find(state, usage({}))[0]?.reasons[0] ?? "", /pods/);
  assert.deepEqual(find(state, usage({ "default/web-1": { cpu: 0, memory: 1 } })), []);
  assert.deepEqual(find({ nodes: state.nodes }, usage({})), []);
});
