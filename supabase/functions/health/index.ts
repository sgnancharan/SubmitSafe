// Setup type definitions for built-in Supabase Runtime APIs
import "@supabase/functions-js/edge-runtime.d.ts";
import { handleHealthRequest } from "./handler.ts";

Deno.serve((req: Request) => handleHealthRequest(req));

/* To invoke locally:

  1. Run `supabase start` (or `supabase functions serve health --no-verify-jwt`)
  2. Make an HTTP request:

  curl -i --location 'http://127.0.0.1:54321/functions/v1/health'

*/
