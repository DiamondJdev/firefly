import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseLogTarget, readLogs } from "./kube.ts";

const parse = (query: string) => parseLogTarget(new URLSearchParams(query));
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("accepts Kubernetes names", () => {
  assert.deepEqual(parse("namespace=default&pod=web-7d9f.a&container=app&previous=true"), {
    namespace: "default", pod: "web-7d9f.a", container: "app", previous: true,
  });
  assert.equal(parse("namespace=default&pod=web&container=app")?.previous, false);
});

test("refuses names that could change the request path", () => {
  for (const bad of ["../secrets", "a/b", "..", "Web", "a%2Fb", "", "a?x=1", "a\n"]) {
    const name = encodeURIComponent(bad);
    assert.equal(parse(`namespace=${name}&pod=web&container=app`), null, `namespace ${bad}`);
    assert.equal(parse(`namespace=default&pod=${name}&container=app`), null, `pod ${bad}`);
    assert.equal(parse(`namespace=default&pod=web&container=${name}`), null, `container ${bad}`);
  }
  assert.equal(parse("namespace=default&pod=web"), null);
});

test("falls back to the current log when the previous one is gone", async () => {
  process.env.KUBE_API_URL = "https://cluster.test";
  process.env.KUBE_TOKEN = "test-token";
  globalThis.fetch = async (url) =>
    String(url).includes("previous=true") ? new Response("gone", { status: 400 }) : new Response("line");
  assert.deepEqual(await readLogs({ namespace: "default", pod: "web", container: "app", previous: true }), { text: "line", run: "current" });
});

test("a long log keeps its newest lines and says it was shortened", async () => {
  process.env.KUBE_API_URL = "https://cluster.test";
  process.env.KUBE_TOKEN = "test-token";
  let asked = "";
  globalThis.fetch = async (url) => {
    asked = String(url);
    return new Response(`${"x".repeat(60_000)}\n${"y".repeat(60_000)}\nthe real error`);
  };
  const { text } = await readLogs({ namespace: "default", pod: "web", container: "app", previous: false });
  assert.doesNotMatch(asked, /limitBytes/);
  assert.match(text, /^\[Earlier output left out\]\ny+\nthe real error$/);
});
