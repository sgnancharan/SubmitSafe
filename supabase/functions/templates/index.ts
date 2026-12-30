import "@supabase/functions-js/edge-runtime.d.ts";
import { handleTemplatesRequest } from "./handler.ts";

Deno.serve((req: Request) => handleTemplatesRequest(req));
