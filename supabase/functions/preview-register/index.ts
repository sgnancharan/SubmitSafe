import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handlePreviewRegister } from "./handler.ts";
Deno.serve((req: Request) => handlePreviewRegister(req));
