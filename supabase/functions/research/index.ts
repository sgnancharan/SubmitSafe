import "@supabase/functions-js/edge-runtime.d.ts";
import { handleResearchRequest } from "./handler.ts";

Deno.serve((req: Request) => handleResearchRequest(req));
