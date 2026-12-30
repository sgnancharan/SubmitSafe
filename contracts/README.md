# SUBMITSAFE API Contracts

This directory is the single source of truth for the HTTP, database, and payload contracts between the Next.js frontend (`frontend/`) and Supabase (`supabase/functions/` and `supabase/migrations/`).

## Design Principles

1. **Contract-first boundary**: Frontend clients and Supabase Edge Functions must agree on request/response shapes defined here before implementation.
2. **No separate backend server**: All server-side API endpoints live in `supabase/functions/` (Deno + TypeScript) and are invoked under `/functions/v1/<function-name>`.
3. **Authentication boundary**:
   - Only `/functions/v1/health` is public and unauthenticated (`verify_jwt: false`).
   - All future application, document, verification, and report Edge Functions MUST require a valid Supabase Auth `Authorization: Bearer <JWT>` token verified via `supabase/functions/_shared/auth.ts`, and MUST derive user identity exclusively from the verified JWT (`user.id`), never from request payloads.
4. **Consistent error envelope**: Every non-2xx Edge Function response uses the shared `ApiErrorResponse` shape.
5. **No secret or internal posture leakage**: Public endpoints must never expose credentials, service-role keys, or internal secret configuration flags.

## Current Contracts

| Area / Endpoint | Method | Auth | Specification |
| --- | --- | --- | --- |
| `/functions/v1/health` | `GET` | Public (`verify_jwt: false`) | [health.contract.md](./health.contract.md) |
| P0 Analysis, Templates, Documents & Smart Fix | `GET`/`POST`/`PATCH`/`DELETE` | Bearer JWT (`requireAuthenticatedUser`) | [p0-api.contract.md](./p0-api.contract.md) |
| Database, RLS & Storage | PostgreSQL / Storage | `authenticated` (`auth.uid()`) | [database.contract.md](./database.contract.md) |

## Supporting Artifacts

- [openapi.yaml](./openapi.yaml) — Initial OpenAPI 3.1 specification for implemented Edge Functions.
- [types.ts](./types.ts) — Shared TypeScript contract interfaces for frontend, database records, and Edge Function consumers.
