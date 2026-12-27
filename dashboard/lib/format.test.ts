import assert from "node:assert/strict";
import { test } from "node:test";
import { axisTicks, formatAge, formatBytes, formatCores, latestReading } from "./format.ts";

const MiB = 1024 ** 2;

test("bytes", () => {
  assert.equal(formatBytes(84 * MiB), "84 MiB");
  assert.equal(formatBytes(1.5 * 1024 * MiB), "1.5 GiB");
  assert.equal(formatBytes(1863 * 1024 * MiB), "1.8 TiB");
  assert.equal(formatBytes(1023.9 * MiB), "1.0 GiB");
  assert.equal(formatBytes(0), "0 MiB");
  assert.equal(formatBytes(300 * 1024), "<1 MiB");
});

test("cores", () => {
  assert.equal(formatCores(0), "0");
  assert.equal(formatCores(0.0002), "<0.001");
  assert.equal(formatCores(0.004), "0.004");
  assert.equal(formatCores(0.812), "0.81");
});

test("ages", () => {
  assert.equal(formatAge(0), "just now");
  assert.equal(formatAge(-5000), "just now");
  assert.equal(formatAge(12_000), "12 s ago");
  assert.equal(formatAge(3 * 60_000), "3 min ago");
  assert.equal(formatAge(3.2 * 3_600_000), "3 h ago");
  assert.equal(formatAge(50 * 3_600_000), "2 days ago");
});

test("axis ticks land on round figures and cover the highest value", () => {
  assert.deepEqual(axisTicks(740 * MiB, "memory").map((tick) => tick / MiB), [0, 256, 512, 768]);
  assert.deepEqual(axisTicks(768 * MiB, "memory").map((tick) => tick / MiB), [0, 256, 512, 768]);
  assert.deepEqual(axisTicks(1.24, "cpu"), [0, 0.5, 1, 1.5]);
  assert.deepEqual(axisTicks(0.004, "cpu"), [0, 0.001, 0.002, 0.003, 0.004]);
  assert.deepEqual(axisTicks(0, "cpu"), [0, 0.001]);
});

test("the latest reading may be one step late, but not older", () => {
  assert.equal(latestReading([1, 2, 3]), 3);
  assert.equal(latestReading([1, 2, null]), 2);
  assert.equal(latestReading([1, null, null]), null);
  assert.equal(latestReading([]), null);
});
