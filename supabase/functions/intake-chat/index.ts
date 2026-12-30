import "@supabase/functions-js/edge-runtime.d.ts";
import { handleIntakeChatRequest } from "./handler.ts";

Deno.serve((req: Request) => handleIntakeChatRequest(req));
