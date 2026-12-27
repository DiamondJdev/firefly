import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { LogTarget } from "@/lib/types.ts";

type LogState = { status: "loading" } | { status: "failed" } | { status: "ready"; text: string; run: string | null };

const fetchLog = async (query: string, signal: AbortSignal): Promise<LogState> => {
  const response = await fetch(`/api/logs?${query}`, { signal });
  return response.ok ? { status: "ready", text: await response.text(), run: response.headers.get("X-Log-Run") } : { status: "failed" };
};

export const ProblemLog = ({ id, target }: { id: string; target: LogTarget }) => {
  const [state, setState] = useState<LogState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const query = new URLSearchParams({ ...target, previous: String(target.previous) }).toString();

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    fetchLog(query, controller.signal)
      .catch((): LogState => ({ status: "failed" }))
      .then((next) => {
        if (!controller.signal.aborted) setState(next);
      });
    return () => controller.abort();
  }, [query, attempt]);

  return (
    <div id={id} className="mt-4 bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {state.status === "ready" && state.run === "previous" ? "Last 50 lines from the run that crashed" : "Last 50 lines from the current run"}, container{" "}
          {target.container}
        </p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((count) => count + 1)} disabled={state.status === "loading"}>
          Reload log
        </Button>
      </div>
      {state.status === "loading" ? <Skeleton className="mt-3 h-24" /> : null}
      {state.status === "failed" ? <p className="mt-3 text-sm">This log can&apos;t be read. The pod may be gone.</p> : null}
      {state.status === "ready" && state.text.trim() === "" ? <p className="mt-3 text-sm">The container wrote nothing to its log.</p> : null}
      {state.status === "ready" && state.text.trim() !== "" ? (
        <pre tabIndex={0} aria-label={`Log for ${target.pod}`} className="mt-3 max-h-80 overflow-auto font-mono text-xs leading-relaxed">
          {state.text}
        </pre>
      ) : null}
    </div>
  );
};
