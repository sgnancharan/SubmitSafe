import "@supabase/functions-js/edge-runtime.d.ts";
import { handlePreviewRegisterRequest } from "./handler.ts";

Deno.serve((req: Request) => handlePreviewRegisterRequest(req));
