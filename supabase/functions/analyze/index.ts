import "@supabase/functions-js/edge-runtime.d.ts";
import { handleAnalyzeRequest } from "./handler.ts";

Deno.serve((req: Request) => handleAnalyzeRequest(req));
