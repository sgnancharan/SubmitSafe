# SUBMITSAFE

**Tell us what you're applying for. We'll find out what you need, show you how to get it, and help you prepare every document.**

SUBMITSAFE is an AI-powered application research, requirements verification, document acquisition, and packet readiness platform designed to help students, applicants, and founders catch missing, mismatched, expired, or unreadable documents *before* submission.

---

## The Problem & Target Users

Official applications fail or get delayed every day because applicants miss a state-specific certificate, upload a Class 10 marksheet instead of a Class 12 marks statement, submit an expired income certificate, or have mismatched applicant names across files.

**Who it serves:**
- College & university applicants
- Scholarship & fellowship applicants
- Government scheme & certificate applicants (e.g., income, caste, domicile)
- Job, internship, hackathon, grant, tender, and visa applicants

---

## Core Features

1. **AI Application Intake Chatbot (`intake-chat`):** Natural-language conversation that extracts structured context (program, organization, country, state/region, education level, cycle, official link), asks only missing relevant questions, and lets users correct details.
2. **Evidence-Based Research Pipeline (`research`):** Dynamically discovers official sources via SerpApi (ranked government → institution → portal → issuing authority → organization → supplementary) and extracts page content via SSRF-safe ScraperAPI.
3. **Anti-Hallucination Verification Engine:** Uses Gemini over *scraped content only*, deterministically verifying cited URLs and excerpts. Strips fabricated links, downgrades unsupported claims, preserves conflicting/outdated states, and leaves fees/processing times explicitly marked *"not confirmed"* when absent.
4. **Document Acquisition Guides:** Expandable cards showing issuing authority, online/offline procedures, supporting documents needed, official fees/processing times (when verified), alternatives, and labeled official vs. informational links.
5. **Intelligent Upload, Classification & Matching:** Connects researched requirements directly to private Supabase Storage (`application-documents`), validates MIME types & magic bytes (`415` on mismatch), classifies document subtypes (distinguishing Class 12 Marks Statement Cum Certificate vs. Class 10 marksheet, provisional, transfer, bonafide, income, and caste certificates), matches requirements (`MATCHED`, `POSSIBLE_MATCH`, `NOT_MATCHED`, `NEEDS_USER_CONFIRMATION`, `NEEDS_REVIEW`), and supports explicit **confirm / reject / revert** controls.
6. **Non-Destructive Replacement History:** Atomically replaces documents while keeping historical DB rows and Storage objects intact, with cycle-safe chain reconstruction and concurrent race protection.
7. **Deterministic Readiness & Smart Fix Center:** Reproducible **`40 / 30 / 30`** scoring (Completeness / Validity & Quality / Cross-Document Identity) strictly separated from user-confirmed matches and optional items, plus actionable Smart Fix findings and a grounded workspace AI assistant.

---

## Complete User Workflow

1. Describe the application in the dashboard intake chatbot.
2. Review extracted details and run official source research (resumable pipeline with `202` continuation).
3. Inspect source-verified requirements and step-by-step **How to obtain** acquisition guides.
4. Promote applicable requirements into an application workspace (`proposed` until explicitly confirmed).
5. Upload documents directly into owner-scoped private storage against each requirement.
6. Watch honest 6-stage progress: **Uploaded → Classified → Extracted → Matched → Checked → Verified**.
7. Confirm, reject, or revert uncertain matches; replace documents safely without losing history.
8. Run deterministic `/analyze` or `/revalidate` checks, fix flagged findings, and track real readiness.

> **Authenticity disclaimer:** Automated checks verify extracted text and metadata against configured rules only. They do **not** prove government authenticity, seal validity, or official acceptance by an institution.

---

## Architecture & Tech Stack

- **Frontend (`frontend/`):** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS v4, `shadcn/ui`.
- **Backend (`supabase/functions/`):** Supabase Edge Functions on Deno + TypeScript (no FastAPI, Docker backend, or separate server).
- **Database, Auth & Storage (`supabase/`):** Supabase PostgreSQL with Row Level Security (RLS), Supabase Auth (PKCE + cookie-backed SSR), private Supabase Storage (`application-documents`).
- **AI & Research (server-side only):** Google Gemini API (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`), SerpApi (`SERPAPI_API_KEY`), ScraperAPI (`SCRAPERAPI_API_KEY`).

---

## Security & Privacy Protections

- Strict RLS on every table scoped to `user_id = (SELECT auth.uid())`.
- Column-level DML lockdown on `public.documents` (direct authenticated `UPDATE`/`DELETE` revoked; internal lock tokens hidden).
- Server-only `service_role` mutations run exclusively inside authenticated Edge Functions after JWT + ownership verification.
- Private Storage with short-lived signed URLs, 15 MiB Edge ceiling (50 MiB bucket cap), magic-byte signature verification, and durable `deleting` state fencing.
- SSRF guard in `scraper_client.ts` blocking loopback, RFC1918, metadata, and non-HTTP schemes.
- Atomic per-user Gemini rate limiting (`consume_gemini_rate_limits`).
- Zero external API keys or `service_role` credentials exposed in `frontend/` bundles.

---

## Current Deployment Status (Honest Distinction)

- **Deployed remotely on `qhhsoqvzfavzzzxxipki`:** migrations `0001`–`0011`, Edge Functions (`health`, `documents`, `requirements`, `templates`, `analyze`, `revalidate`, `findings`, `assistant`, `preview-register`), `GEMINI_API_KEY`, `GEMINI_MODEL`, and `ALLOWED_ORIGINS` (including `https://submitsafe.coded.in.net`).
- **Local / pending approval before live research rollout:**
  - Additive migrations `202612310012_research_workspace.sql`, `202612310013_requirement_document_matches.sql`, and `202612310014_document_replacement_history.sql`.
  - Server-side Edge Function secrets: `SERPAPI_API_KEY` and `SCRAPERAPI_API_KEY`.
  - Deploying `intake-chat`, `research`, and updated `documents`, `analyze`, and `revalidate` Edge Functions.
  - Disabling temporary demo signup shortcut (`PREVIEW_REGISTRATION_ENABLED=false`) after demo testing.

---

## Local Setup & Verification

```bash
# Install frontend dependencies
npm --prefix frontend install

# Copy env templates (never commit real secrets)
cp frontend/.env.example frontend/.env.local
cp supabase/functions/.env.example supabase/functions/.env

# Run frontend locally
npm run dev:frontend
```

### Verification Commands

```bash
# Frontend
npm run typecheck:frontend
npm run lint:frontend
npm run test:frontend
npm run build:frontend

# Edge Functions
npm run functions:fmt
npm run functions:check
npm run functions:lint
npm run functions:test
```
