import "@supabase/functions-js/edge-runtime.d.ts";
import { handleRevalidateRequest } from "./handler.ts";

Deno.serve((req: Request) => handleRevalidateRequest(req));
