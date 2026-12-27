import { formatPercent } from "@/lib/format.ts";

type MeterProps = { ratio: number; label: string; color: string; warnAt: number };

/** A bar for a share of a known total. The figure always sits beside it as text. */
export const Meter = ({ ratio, label, color, warnAt }: MeterProps) => {
  const share = Math.min(Math.max(ratio, 0), 1);
  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      aria-valuetext={formatPercent(ratio)}
      className="block h-2.5 w-full"
      style={{ background: `color-mix(in oklab, ${ratio >= warnAt ? "var(--warning)" : color} 22%, var(--surface))` }}
    >
      <span className="block h-full" style={{ width: `${share * 100}%`, background: ratio >= warnAt ? "var(--warning)" : color }} />
    </span>
  );
};

export const Unavailable = () => <span className="text-muted-foreground">No data</span>;
