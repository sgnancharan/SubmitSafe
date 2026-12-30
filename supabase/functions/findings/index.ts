import "@supabase/functions-js/edge-runtime.d.ts";
import { handleFindingsRequest } from "./handler.ts";

Deno.serve((req: Request) => handleFindingsRequest(req));
