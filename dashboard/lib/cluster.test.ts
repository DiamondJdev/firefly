import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApps, buildOverview, parseQuantity, podMemoryLimit } from "./cluster.ts";
import { makeDaemonSet, makeDeployment, makeNode, makePod, makeReplicaSet, makeState } from "./fixtures.ts";
import type { Usage } from "./types.ts";

const MiB = 1024 ** 2;
const usage = (pods: Usage["pods"]): Usage => ({ pods, nodes: {}, drive: null });
const rs = (name: string) => ({ kind: "ReplicaSet", name });

test("parses Kubernetes quantities", () => {
  assert.equal(parseQuantity("256Mi"), 268435456);
  assert.equal(parseQuantity("1.5Gi"), 1.5 * 1024 ** 3);
  assert.equal(parseQuantity("128M"), 128e6);
  assert.equal(parseQuantity("100m"), 0.1);
  assert.equal(parseQuantity("1000"), 1000);
  assert.equal(parseQuantity("1e3"), 1000);
  assert.throws(() => parseQuantity("lots"), /quantity/);
});

test("pods from two ReplicaSets join one app and share its nodes", () => {
  const [app, ...rest] = buildApps(
    makeState({
      deployments: [makeDeployment("web", 3, 2)],
      replicaSets: [makeReplicaSet("web-old", "web"), makeReplicaSet("web-new", "web")],
      pods: [
        makePod({ name: "web-old-a", owner: rs("web-old"), node: "pi-1", status: { restartCount: 2 } }),
        makePod({ name: "web-new-b", owner: rs("web-new"), node: "pi-1" }),
        makePod({ name: "web-new-c", owner: rs("web-new"), node: "pi-2", status: { restartCount: 1 } }),
      ],
    }),
    usage({ "default/web-old-a": { cpu: 0.1, memory: 10 }, "default/web-new-b": { cpu: 0.2, memory: 20 } }),
  );
  assert.equal(rest.length, 0);
  assert.equal(app.name, "web");
  assert.deepEqual(app.nodes, ["pi-1", "pi-2"]);
  assert.deepEqual([app.ready, app.desired, app.restarts], [2, 3, 3]);
  assert.equal(app.memory, 30);
  assert.equal(app.memoryLimit, 768 * MiB);
  // The third pod is too new for metrics.
  assert.equal(app.pods.find((pod) => pod.name === "web-new-c")?.cpu, null);
});

test("same-named apps in two namespaces stay apart", () => {
  const apps = buildApps(
    makeState({
      deployments: [makeDeployment("web"), makeDeployment("web", 1, 1, "blog")],
      replicaSets: [makeReplicaSet("web-1", "web"), makeReplicaSet("web-1", "web", "blog")],
      pods: [makePod({ name: "web-1-a", owner: rs("web-1") }), makePod({ name: "web-1-b", namespace: "blog", owner: rs("web-1") })],
    }),
    null,
  );
  assert.deepEqual(apps.map((app) => [app.namespace, app.pods.length]), [["blog", 1], ["default", 1]]);
});

test("one container without a limit makes the app unlimited", () => {
  const [app] = buildApps(makeState({ pods: [makePod({ name: "solo", limits: ["64Mi", null] })] }), null);
  assert.equal(app.memoryLimit, null);
  assert.equal(app.pods[0].memoryLimit, null);
});

test("without metrics, usage is null rather than zero", () => {
  const [app] = buildApps(makeState({ pods: [makePod({ name: "solo" })] }), null);
  assert.equal(app.cpu, null);
  assert.equal(app.memory, null);
});

test("completed pods are left out and ownerless pods get a row", () => {
  const apps = buildApps(
    makeState({ pods: [makePod({ name: "done", phase: "Succeeded" }), makePod({ name: "solo" })] }),
    null,
  );
  assert.deepEqual(apps.map((app) => [app.name, app.ready, app.desired]), [["solo", 1, 1]]);
});

test("evicted pods don't raise an app's limit or counts", () => {
  const [app] = buildApps(
    makeState({
      deployments: [makeDeployment("web")],
      replicaSets: [makeReplicaSet("web-rs", "web")],
      pods: [makePod({ name: "web-1", owner: rs("web-rs"), phase: "Failed", reason: "Evicted", node: "pi-2" }), makePod({ name: "web-2", owner: rs("web-rs") })],
    }),
    null,
  );
  assert.deepEqual([app.memoryLimit, app.nodes, app.pods.length], [256 * MiB, ["pi-1"], 1]);
});

test("an app with no pods still shows", () => {
  const [app] = buildApps(makeState({ deployments: [makeDeployment("web", 2, 0)] }), null);
  assert.deepEqual([app.ready, app.desired, app.nodes, app.memoryLimit], [0, 2, [], null]);
});

test("kube-system and monitoring are system apps", () => {
  const apps = buildApps(
    makeState({ daemonSets: [makeDaemonSet("svclb", 2, "kube-system")], deployments: [makeDeployment("web"), makeDeployment("vm", 1, 1, "monitoring")] }),
    null,
  );
  assert.deepEqual(apps.map((app) => [app.name, app.system]), [["web", false], ["svclb", true], ["vm", true]]);
});

test("a node that is down shows no usage, even if old figures linger", () => {
  const figures = { cpu: 0.5, memory: null, disk: null, temperature: 50 };
  const overview = buildOverview(
    makeState({ nodes: [makeNode("pi-1"), makeNode("pi-2", false)] }),
    { pods: {}, nodes: { "pi-1": figures, "pi-2": figures }, drive: null },
    Date.now(),
    "live",
  );
  assert.deepEqual(overview.nodes.map((node) => [node.name, node.ready, node.cpu]), [["pi-1", true, 0.5], ["pi-2", false, null]]);
});

test("a sidecar's limit counts towards its pod, and a finished init container's doesn't", () => {
  const pod = makePod({ name: "web", limits: ["256Mi"] });
  const init = (memory: string, restartPolicy?: string) => ({ restartPolicy, resources: { limits: { memory } } });
  const withInit = { ...pod, spec: { ...pod.spec, initContainers: [init("64Mi", "Always"), init("512Mi")] } };
  assert.equal(podMemoryLimit(withInit), 320 * MiB);
});

test("a pod on a node that dropped off isn't ready, though its containers' last word was that they were", () => {
  const pod = makePod({ name: "solo" });
  const lost = { ...pod, status: { ...pod.status, conditions: [{ type: "Ready", status: "False" }] } };
  const stopping = { ...pod, metadata: { ...pod.metadata, name: "stopping", deletionTimestamp: "2026-12-24T12:00:00Z" } };
  const apps = buildApps(makeState({ pods: [lost, stopping] }), null);
  assert.deepEqual(apps.map((app) => [app.ready, app.pods[0].ready]), [[0, false], [0, false]]);
});

test("pods left over from a deleted app share one row", () => {
  const owner = { kind: "StatefulSet", name: "db" };
  const apps = buildApps(makeState({ pods: [makePod({ name: "db-0", owner }), makePod({ name: "db-1", owner, status: { ready: false } })] }), null);
  assert.deepEqual(apps.map((app) => [app.name, app.ready, app.desired, app.pods.length]), [["db", 1, 2, 2]]);
});

test("a failed pod that nothing replaces keeps its row", () => {
  const apps = buildApps(
    makeState({ pods: [makePod({ name: "solo", phase: "Failed" }), makePod({ name: "job-x", phase: "Failed", owner: { kind: "Job", name: "job" } })] }),
    null,
  );
  assert.deepEqual(apps.map((app) => [app.name, app.ready, app.desired]), [["solo", 0, 1]]);
});
