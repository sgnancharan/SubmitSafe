We are continuing my existing project called SUBMITSAFE. Read this entire handoff carefully and continue from the exact current state. Do not restart the project or ask me to repeat completed setup.

PROJECT:
SUBMITSAFE — "Check everything. Miss nothing."

An AI-assisted scholarship/application document readiness checker. Students select an application type, upload documents, Gemini extracts structured information, the system compares documents against verified requirements, and produces an evidence-backed readiness report.

LOCKED ARCHITECTURE:
- Frontend: Next.js + TypeScript + React + Tailwind CSS v4 + shadcn/ui
- Backend: Supabase Edge Functions (Deno)
- Database: Supabase PostgreSQL
- Auth: Supabase Auth
- Storage: Private Supabase Storage
- AI: Gemini API, called only from Edge Functions
- Hosting: Vercel frontend, Supabase backend
- No FastAPI, no separate backend server, no separate database.
- We chose REMOTE Supabase development. Do not require Docker.

LOCAL REPOSITORY:
D:\Build To Ship\SUBMITSAFE

SUPABASE PROJECT:
- Project name: sgnancharan's Project
- Project ref: qhhsoqvzfavzzzxxipki
- Region: ap-northeast-2
- PostgreSQL: 17.12
- Project is ACTIVE_HEALTHY and already linked through Supabase CLI.
- For remote database commands, this installed CLI requires --remote.
- For function deployment, use the Dockerless --use-api option.

COMPLETED DATABASE WORK:
Three migrations have successfully been applied remotely:
1. 202612290001_initial_schema.sql
2. 202612290002_rls_policies.sql
3. 202612290003_storage_buckets_and_policies.sql

Confirmed by:
npx supabase migration list --remote

Eight tables exist and all have RLS enabled:
- profiles
- application_types
- requirement_templates
- applications
- documents
- extraction_results
- verification_runs
- verification_findings

Database RLS policies and grants were inspected remotely.
- Applications and documents have owner-scoped CRUD.
- Profiles are owner-scoped.
- Catalog tables are read-only.
- AI-derived tables have SELECT-only authenticated grants and owner-scoped SELECT policies.
- Storage has four owner-scoped policies.

STORAGE:
Bucket: application-documents
Private: true
File size limit: 52,428,800 bytes (50 MiB)
Allowed MIME types: application/pdf, image/jpeg, image/png, image/webp
Path format: {user_id}/{application_id}/{filename}
Storage policy inspection passed structurally.

IMPORTANT: Configuration has been inspected, but live two-user database and Storage isolation tests are still pending.

BACKEND FOUNDATION:
Existing shared files:
- supabase/functions/_shared/auth.ts
- supabase/functions/_shared/cors.ts
- supabase/functions/_shared/env.ts
- supabase/functions/_shared/gemini.ts
- supabase/functions/_shared/response.ts
- supabase/functions/_shared/service_client.ts

Existing public health function:
- supabase/functions/health/index.ts
- verify_jwt=false only for health.

Auth helper validates Bearer JWT with Supabase Auth getUser(token), creates user-scoped client, and derives user ID from verified Auth response.
Ownership helpers include assertOwnedApplication and assertOwnedDocument.
AI-derived writes must authenticate and verify ownership with the user-scoped client before using the service-role client.
Never expose service-role credentials to frontend.

GEMINI:
Selected model: gemini-3.5-flash-lite
Shared helper: supabase/functions/_shared/gemini.ts
Exports DEFAULT_GEMINI_MODEL, getGeminiModel(), getGeminiConfig().
Reads GEMINI_MODEL from environment with gemini-3.5-flash-lite fallback.
Requires GEMINI_API_KEY.
Do not hardcode model in individual functions.

LOCAL ENVIRONMENT:
supabase/functions/.env contains locally configured Gemini API key, model and ALLOWED_ORIGINS. Do not print or expose values.
frontend/.env.local is configured for the remote Supabase project.
Frontend contains no GEMINI_* or SERVICE_ROLE variables.
Supabase hosted Edge Runtime automatically injects SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY.

REMOTE SECRETS STATUS:
A previous read-only inspection reported zero custom remote Edge Function secrets.
Need to configure:
- GEMINI_API_KEY
- GEMINI_MODEL
- ALLOWED_ORIGINS
Do not configure SUPABASE_* manually.
The immediately previous instruction was to ask Antigravity to inspect the local env, check the secrets command syntax, confirm values are non-placeholder without printing them, and prepare the exact remote secrets command. That inspection has not yet been reported back.

VERIFICATION:
Deno fmt/check/lint passed.
Deno tests: 15 passed, 0 failed.
Frontend ESLint, TypeScript typecheck and Next.js production build passed.
No remote Edge Functions deployed.
No Vercel deployment.
No GitHub remote push.
No production frontend deployment.

NEXT ACTION:
Continue with the remote secrets preparation report. Do not assume secrets are configured. Once the command is confirmed and I approve, configure the three remote secrets. Then deploy health with:
npx supabase functions deploy health --use-api
Test the endpoint. After that, configure Auth redirects, perform live two-user RLS/Storage tests, and build document upload, Gemini extraction, verification and reports.

STRICT RULES:
- Never ask me to repeat completed setup.
- Do not suggest Docker.
- Do not recreate the Supabase project.
- Do not reapply the three existing migrations.
- Do not print secrets or credentials.
- Do not deploy or modify remote resources without explicit approval.
- Do not push to GitHub or deploy Vercel without my explicit approval.
- Preserve the agreed architecture and Gemini model.
- Give me practical, manageable Antigravity prompts and proceed step by step.
- Talk casually in English, like a helpful technical teammate. I prefer being called bro.
- I want to build locally in the repository but use remote Supabase services.
- Be careful with sensitive scholarship documents and never claim official document validity.

First acknowledge that you understand the handoff, then continue from the exact next action. Do not restart from the beginning.