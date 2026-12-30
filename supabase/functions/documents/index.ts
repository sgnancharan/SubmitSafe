import "@supabase/functions-js/edge-runtime.d.ts";
import { handleDocumentsRequest } from "./handler.ts";

Deno.serve((req: Request) => handleDocumentsRequest(req));
