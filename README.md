# SUBMITSAFE

AI-powered application document readiness platform.

## Architecture

SUBMITSAFE uses a monorepo with strict separation between frontend UI and serverless backend execution:

- **Frontend (`frontend/`)**: Next.js (App Router), TypeScript, Tailwind CSS, `shadcn/ui`.
- **Backend (`supabase/functions/`)**: Supabase Edge Functions running on Deno and TypeScript.
- **Database, Auth & Storage (`supabase/`)**: Supabase PostgreSQL, Supabase Auth, Supabase Storage.
- **AI Processing**: Google Gemini API invoked exclusively from Supabase Edge Functions.

> **Important:** There is **no** FastAPI backend, **no** separate backend server, and **no** separate database.

See [docs/architecture.md](./docs/architecture.md) for responsibility boundaries and [contracts/README.md](./contracts/README.md) for HTTP/payload contracts.

## Project Structure

```text
SUBMITSAFE/
├── frontend/                  # Next.js + TypeScript + Tailwind CSS + shadcn/ui
│   ├── src/app/
│   ├── src/components/ui/
│   ├── .env.example
│   └── package.json
├── supabase/
│   ├── config.jsonc           # Supabase CLI v3 local stack & Edge Function config
│   ├── functions/
│   │   ├── _shared/           # Shared CORS, JSON response, and env status helpers
│   │   ├── health/            # Health check Edge Function + Deno unit tests
│   │   └── .env.example
│   └── migrations/            # PostgreSQL schema & RLS migrations
├── contracts/                 # API contracts, OpenAPI spec, and shared TS types
├── docs/                      # Architecture and engineering documentation
├── .env.example               # Root environment variable reference
├── .gitignore
├── package.json               # Monorepo convenience scripts
└── README.md
```

> **Note on Supabase CLI configuration:** Supabase CLI `v3.8.0` initializes projects with `supabase/config.jsonc` (the modern JSONC replacement for `config.toml`).

## Prerequisites

- **Node.js** >= 20 and **npm**
- **Docker** (required when running the full local Supabase stack via `supabase start`)
- **Supabase CLI** (invoked via `npx supabase`)
- **Deno** (invoked via `npx deno` or installed locally for Edge Function checks/tests)

## Local Setup

1. **Install frontend dependencies** (if not already installed):

   ```bash
   npm --prefix frontend install
   ```

2. **Configure environment templates** (do not commit real `.env` files):

   ```bash
   cp frontend/.env.example frontend/.env.local
   cp supabase/functions/.env.example supabase/functions/.env
   ```

   Populate the values from your local `supabase start` output or a real Supabase project and Google Gemini API key when ready.

## Running Locally

### Frontend

```bash
npm run dev:frontend
```

The Next.js app starts on `http://localhost:3000`.

### Supabase Local Stack & Edge Functions

Requires Docker running locally:

```bash
npm run supabase:start
npm run functions:serve
```

Invoke the `health` Edge Function locally:

```bash
curl -i http://127.0.0.1:54321/functions/v1/health
```

## Verification Checks

### Frontend

```bash
npm run lint:frontend
npm run typecheck:frontend
npm run build:frontend
```

### Edge Functions

```bash
npm run functions:check
npm run functions:lint
npm run functions:fmt
npm run functions:test
```
