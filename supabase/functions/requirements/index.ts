import "@supabase/functions-js/edge-runtime.d.ts";
import { handleRequirementsRequest } from "./handler.ts";

Deno.serve((req: Request) => handleRequirementsRequest(req));
