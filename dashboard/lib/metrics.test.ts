import assert from "node:assert/strict";
import { test } from "node:test";
import { groupHistory, parseMatrix, parseRange, parseVector, rangeTimes } from "./metrics.ts";

const TIMES = [1000, 2000];
const APPS = [
  { name: "api", namespace: "default", system: false },
  { name: "api-web", namespace: "default", system: false },
  { name: "traefik", namespace: "kube-system", system: true },
];
const series = (pod: string, values: (number | null)[], namespace = "default") => ({ namespace, pod, values });

test("only the three ranges parse", () => {
  assert.deepEqual(["1h", "24h", "7d"].map(parseRange), ["1h", "24h", "7d"]);
  for (const bad of [null, "", "30d", "1H", "1h&query=up", "toString"]) assert.equal(parseRange(bad), null);
});

test("reads a vector and drops values that are not numbers", () => {
  const body = {
    status: "success",
    data: { resultType: "vector", result: [
      { metric: { node: "pi-1" }, value: [1, "0.5"] },
      { metric: { node: "pi-2" }, value: [1, "NaN"] },
    ] },
  };
  assert.deepEqual(parseVector(body), [{ labels: { node: "pi-1" }, value: 0.5 }]);
});

test("a malformed or failed answer throws", () => {
  assert.throws(() => parseVector({ status: "error", error: "bad query" }));
  assert.throws(() => parseVector({ status: "success", data: { result: [{ metric: {}, value: "5" }] } }));
});

test("gaps in a range become null", () => {
  const body = { status: "success", data: { result: [{ metric: { namespace: "default", pod: "api-1" }, values: [[2, "7"]] }] } };
  assert.deepEqual(parseMatrix(body, TIMES), [{ namespace: "default", pod: "api-1", values: [null, 7] }]);
});

test("pods join the longest matching app name", () => {
  const history = groupHistory("1h", TIMES, [], [series("api-7d9f5-bcdfg", [1, 2]), series("api-web-7d9f5-bcdfg", [10, 20]), series("api-7d9f5-x2x9k", [null, 3])], APPS);
  const memory = Object.fromEntries(history.series.map(({ name, memory }) => [name, memory]));
  assert.deepEqual(memory, { api: [1, 5], "api-web": [10, 20] });
});

test("deleted apps and apps past the fifth go into Other apps, system pods into System", () => {
  const many = Array.from({ length: 6 }, (_, index) => ({ name: `app${index}`, namespace: "default", system: false }));
  const history = groupHistory(
    "1h",
    TIMES,
    [],
    [
      ...many.map(({ name }, index) => series(`${name}-0`, [index + 1, index + 1])),
      series("gone-7d9f5-bcdfg", [100, null]),
      series("traefik-7d9f-a", [50, 50], "kube-system"),
    ],
    many,
  );
  assert.deepEqual(history.series.map(({ name }) => name), ["app1", "app2", "app3", "app4", "app5", "Other apps", "System"]);
  assert.deepEqual(history.series.at(-2)?.memory, [101, 1]);
  assert.deepEqual(history.series.at(-1)?.memory, [50, 50]);
  assert.deepEqual(history.series.at(-1)?.cpu, [null, null]);
});

test("a deleted app's pods don't join a live app whose name starts the same", () => {
  const live = [{ name: "api", namespace: "default", system: false }];
  const names = ["api", "api-0", "api-x2x9k", "api-7f5bc6c4cf-n57l8", "api-worker-7d9f5-bcdfg", "api-proxy-x2x9k", "api-worker-0"];
  const history = groupHistory("1h", [1000], [], names.map((name) => series(name, [1])), live);
  assert.deepEqual(history.series.map(({ name, memory }) => [name, memory[0]]), [["api", 4], ["Other apps", 3]]);
});

test("every range ends at the latest reading, not a whole step ago", () => {
  const now = Date.parse("2026-12-24T12:08:10Z");
  for (const range of ["1h", "24h", "7d"] as const) assert.equal(rangeTimes(range, now).at(-1), Date.parse("2026-12-24T12:08:00Z"));
  assert.equal(rangeTimes("24h", now).length, 145);
});
