import { respond } from "@/lib/respond.ts";
import { getOverview } from "@/lib/source.ts";

export const GET = () => respond("The Kubernetes API can't be read.", async () => Response.json(await getOverview()));
