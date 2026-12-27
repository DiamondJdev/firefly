import { parseLogTarget } from "@/lib/kube.ts";
import { respond } from "@/lib/respond.ts";
import { getLogs } from "@/lib/source.ts";

export const GET = (request: Request) =>
  respond("This log can't be read. The pod may be gone.", async () => {
    const target = parseLogTarget(new URL(request.url).searchParams);
    if (!target) return Response.json({ error: "Not a valid pod or container name." }, { status: 400 });
    const { text, run } = await getLogs(target);
    return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Log-Run": run } });
  });
