import "@supabase/functions-js/edge-runtime.d.ts";
import { handleAssistantRequest } from "./handler.ts";

Deno.serve((req: Request) => handleAssistantRequest(req));
