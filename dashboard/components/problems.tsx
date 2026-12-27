import { CircleCheck, OctagonAlert, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Age } from "@/components/age";
import { ProblemLog } from "@/components/problem-log";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import type { Problem } from "@/lib/types.ts";

const LOOK = {
  critical: { Icon: OctagonAlert, label: "Critical", icon: "text-critical", surface: "bg-critical-surface" },
  warning: { Icon: TriangleAlert, label: "Warning", icon: "text-warning", surface: "bg-warning-surface" },
} as const;

const ProblemRow = ({ problem }: { problem: Problem }) => {
  const [open, setOpen] = useState(false);
  const { Icon, label, icon, surface } = LOOK[problem.severity];
  const [first, ...rest] = problem.reasons;
  const logId = `log-${problem.id}`;
  const showObject = problem.object !== `pod ${problem.subject}`;
  return (
    <li className={cn("px-4 py-3.5 sm:px-5", surface)}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <Icon aria-hidden className={cn("mt-0.5 size-5", icon)} />
        <div className="min-w-0">
          <p className="wrap-anywhere">
            <span className="sr-only">{label}: </span>
            <span className="font-medium">{problem.subject}</span>
            {showObject ? <span className="ml-2 text-sm text-muted-foreground">{problem.object}</span> : null}
          </p>
          <p className="mt-0.5 text-sm wrap-anywhere">
            {first}
            {problem.at ? (
              <span className="text-muted-foreground">
                , <Age since={Date.parse(problem.at)} />
              </span>
            ) : null}
          </p>
          {rest.map((reason) => (
            <p key={reason} className="mt-1 max-w-[90ch] text-sm wrap-anywhere text-muted-foreground">
              {reason}
            </p>
          ))}
        </div>
        {problem.logs ? (
          <Button
            variant="outline"
            size="sm"
            className="col-start-2 justify-self-start max-sm:h-11 sm:col-start-3 sm:justify-self-end"
            aria-expanded={open}
            aria-controls={open ? logId : undefined}
            aria-label={`${open ? "Hide" : "Show"} log for ${problem.subject}`}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Hide log" : "Show log"}
          </Button>
        ) : null}
      </div>
      {open && problem.logs ? <ProblemLog id={logId} target={problem.logs} /> : null}
    </li>
  );
};

type ProblemsProps = { problems: Problem[]; metricsAvailable: boolean };

export const Problems = ({ problems, metricsAvailable }: ProblemsProps) => (
  <Section id="problems" title="Problems">
    {problems.length === 0 ? (
      <p className="flex items-start gap-3 bg-surface px-4 py-3.5 text-sm sm:px-5">
        <CircleCheck aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        {metricsAvailable
          ? "Nothing needs attention. Pods, nodes, the hard drive and the past hour of warnings are all clear."
          : "Pods, nodes and the past hour of warnings are clear. Memory, disk and temperature can't be checked right now."}
      </p>
    ) : (
      <ul className="grid gap-0.5">
        {problems.map((problem) => (
          <ProblemRow key={problem.id} problem={problem} />
        ))}
      </ul>
    )}
  </Section>
);
