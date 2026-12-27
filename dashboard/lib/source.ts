import { buildApps, buildOverview } from "./cluster.ts";
import { type LogResult, readKube, readLogs } from "./kube.ts";
import { readHistory, readUsage } from "./metrics.ts";
import { sampleHistory, sampleKube, sampleLogs, sampleUsage } from "./sample.ts";
import type { History, LogTarget, Overview, Range } from "./types.ts";

const isSample = () => process.env.FIREFLY_SOURCE === "sample";

export const getOverview = async (): Promise<Overview> => {
  const now = Date.now();
  if (isSample()) return buildOverview(sampleKube(now), sampleUsage(), now, "sample");
  const [state, usage] = await Promise.all([
    readKube(),
    // The page still works without metrics, so say so and carry on.
    readUsage().catch((error: unknown) => {
      console.error("Could not read VictoriaMetrics:", error);
      return null;
    }),
  ]);
  return buildOverview(state, usage, now, "live");
};

export const getHistory = async (range: Range): Promise<History> => {
  const now = Date.now();
  if (isSample()) return sampleHistory(range, buildApps(sampleKube(now), null), now);
  return readHistory(range, buildApps(await readKube(), null), now);
};

export const getLogs = async (target: LogTarget): Promise<LogResult> => (isSample() ? sampleLogs(Date.now()) : readLogs(target));
