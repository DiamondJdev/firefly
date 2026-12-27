import { useEffect, useState } from "react";
import { formatAge } from "@/lib/format.ts";

/** How long ago `since` was, kept current. It owns the timer so the rest of the page doesn't redraw every second. */
export const Age = ({ since }: { since: number }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return formatAge(now - since);
};
