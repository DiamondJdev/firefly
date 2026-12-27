import { parseRange } from "@/lib/metrics.ts";
import { respond } from "@/lib/respond.ts";
import { getHistory } from "@/lib/source.ts";

export const GET = (request: Request) =>
  respond("Usage history can't be read.", async () => {
    const range = parseRange(new URL(request.url).searchParams.get("range"));
    return range ? Response.json(await getHistory(range)) : Response.json({ error: "Range must be 1h, 24h or 7d." }, { status: 400 });
  });
