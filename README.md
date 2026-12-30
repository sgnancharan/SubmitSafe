<div align="center">

<br />

<img src="frontend/public/brand/submitsafe-logo-transparent.png" alt="SUBMITSAFE Official Logo" width="108" />

# SUBMITSAFE

### *Small mistakes. Big consequences.*

**An AI-powered application research, requirements verification & document readiness platform — built so you never get rejected for a missing certificate, wrong marksheet, or mismatched name again.**

<br />

<p>
  <a href="https://submitsafe.coded.in.net/">
    <img src="https://img.shields.io/badge/LAUNCH%20LIVE%20APP-submitsafe.coded.in.net-283DF5?style=for-the-badge&logo=vercel&logoColor=white" alt="Launch Live App" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Next.js-16.5%20%28Turbopack%29-191A22?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16.5" />
  <img src="https://img.shields.io/badge/React-19.3-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19.3" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Supabase-Edge%20Functions%20%2B%20RLS-3ECF8E?style=flat-square&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Gemini-3.5%20Flash%20Lite-4285F4?style=flat-square&logo=googlegemini&logoColor=white" alt="Google Gemini" />
</p>

<p>
  <img src="https://img.shields.io/badge/Edge%20Functions-11%20Active-059669?style=flat-square" alt="11 Edge Functions Active" />
  <img src="https://img.shields.io/badge/Migrations-15%20Applied-0284C7?style=flat-square" alt="15 Migrations Applied" />
  <img src="https://img.shields.io/badge/Backend%20Tests-162%20Passing-16A34A?style=flat-square" alt="162 Backend Tests Passing" />
  <img src="https://img.shields.io/badge/Frontend%20Tests-147%20Passing-16A34A?style=flat-square" alt="147 Frontend Tests Passing" />
</p>

<p>
  <a href="#the-difference">The Difference</a> •
  <a href="#feature-highlights">Features</a> •
  <a href="#how-it-works">How It Works</a> •
  <a href="#scoring-model">Scoring</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#security-by-design">Security</a> •
  <a href="#local-setup">Run Locally</a>
</p>

<br />

</div>

---

## The Difference

Every year, strong applications get delayed or rejected over preventable paperwork errors.

| Without SUBMITSAFE | With SUBMITSAFE |
| :--- | :--- |
| Hunting across outdated blogs & broken portal links | **Live SerpApi + ScraperAPI research** ranked by official authority |
| Guessing whether Class 10 or Class 12 marksheet is needed | **Subtype-aware classification & matching** (`Class 12 ≠ Class 10`) |
| AI chatbots inventing fees, deadlines & fake URLs | **Zero-hallucination verification** — strips unverified URLs, preserves conflicts |
| Uploading documents into messy folders with no status | **Honest 6-stage lifecycle** + private owner-scoped Storage |
| Losing old files when re-uploading a corrected copy | **Non-destructive replacement chains** with full audit history |
| Opaque "looks good!" AI opinions | **Deterministic 40 / 30 / 30 scoring** — Gemini *never* decides pass/fail |

---

## Feature Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>AI Intake Assistant</h3>
      Chat naturally about what you're applying for — scholarships, visas, universities, or government certificates. Extracts structured context automatically and uses an <strong>AI-controlled readiness gate</strong> so research only unlocks once enough details exist.
    </td>
    <td width="50%" valign="top">
      <h3>Anti-Hallucination Research</h3>
      Discovers sources via <strong>SerpApi</strong> and extracts pages via SSRF-safe <strong>ScraperAPI</strong> in resumable <code>202</code> steps. Every claim and URL is verified against <em>scraped text only</em> — missing fees or deadlines stay explicitly marked <em>"Not confirmed"</em>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Actionable Acquisition Guides</h3>
      Every requirement expands into a practical <strong>How to obtain</strong> guide: issuing authority, online/offline steps, prerequisites, verified fees/processing times, alternatives, and labeled official vs. informational links.
    </td>
    <td width="50%" valign="top">
      <h3>Auto-Import &amp; Smart Matching</h3>
      Creating an application workspace from research automatically binds the job and idempotently imports eligible requirements as <code>proposed</code> drafts. Uploads validate MIME + magic bytes and map to explicit states like <code>MATCHED</code>, <code>POSSIBLE_MATCH</code>, or <code>NEEDS_USER_CONFIRMATION</code>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Same-App Isolation &amp; History</h3>
      Composite PostgreSQL foreign keys guarantee documents and requirements always belong to the <strong>exact same application and user</strong>. Replacing a document keeps historical rows, Storage objects, and cycle-safe replacement chains intact.
    </td>
    <td width="50%" valign="top">
      <h3>Smart Fix Center &amp; Grounded Q&amp;A</h3>
      Flags missing, expired, unreadable, and cross-document identity mismatches with clear remediation steps. Critical/error findings cannot be manually dismissed — they clear only after successful revalidation. Workspace assistant separates confirmed facts from suggestions.
    </td>
  </tr>
</table>

---

## How It Works

<div align="center">

`UPLOADED` &nbsp;→&nbsp; `CLASSIFIED` &nbsp;→&nbsp; `EXTRACTED` &nbsp;→&nbsp; `MATCHED` &nbsp;→&nbsp; `CHECKED` &nbsp;→&nbsp; `VERIFIED`

<sub><i>Every document moves honestly through each stage — an uploaded file never falsely counts as verified.</i></sub>

</div>

```mermaid
sequenceDiagram
    actor User as Applicant
    participant UI as Next.js 16 App
    participant Edge as Supabase Edge Functions
    participant Web as SerpApi + ScraperAPI
    participant AI as Gemini 3.5 Flash Lite
    participant DB as PostgreSQL + RLS

    User->>UI: "I want to apply for a PAN Card"
    UI->>Edge: POST /intake-chat (Bearer JWT)
    Edge->>AI: Extract context + readiness gate
    AI-->>UI: ready_for_research: true
    User->>UI: Click "Research requirements"
    UI->>Edge: POST /research/start & /step (202 continuation)
    Edge->>Web: Discover official sources & scrape safely
    Edge->>AI: Analyze scraped content only
    Edge->>DB: Persist verified claims, conflicts & guides
    User->>UI: Create workspace → Auto-import requirements
    User->>UI: Upload docs directly to private Storage
    UI->>Edge: POST /documents + /research/match + /analyze
    Edge->>DB: Fenced write + deterministic 40/30/30 score
    Edge-->>UI: Honest readiness report & Smart Fix findings
```

> **Authenticity Disclaimer:** Automated checks compare extracted text and metadata against configured rules only. They do **not** verify government authenticity, physical seals, or official acceptance by an institution.

---

## Scoring Model

Readiness scoring is **100% deterministic and reproducible** — Gemini extracts structured facts, while TypeScript rule engines compute the score:

```text
READINESS SCORE (100 PTS)
├── Completeness            ████████████████░░░░  40 pts  (mandatory confirmed requirements covered)
├── Validity & Quality      ████████████░░░░░░░░  30 pts  (non-expired, readable, format-compliant)
└── Identity Consistency    ████████████░░░░░░░░  30 pts  (cross-document name & key field match)
```

- Starter templates (`starter_unverified`) **never** penalize your score or generate false missing-document errors.
- User match confirmations are strictly separated from official document verification.
- Historical verification runs are marked `is_stale` whenever confirmed rules or documents change — never silently overwritten.

---

## Architecture

Zero FastAPI. Zero Python server. Zero Docker API hosting. **100% Next.js + Supabase Edge Functions.**

```mermaid
flowchart LR
    U["Applicant Browser<br/>Next.js 16 · React 19 · Tailwind v4"]
    AUTH["Supabase Auth<br/>PKCE · SSR Cookies"]
    STG["Private Storage<br/>application-documents"]
    EDGE["11 Edge Functions<br/>Deno · TypeScript"]
    DB[("PostgreSQL + RLS<br/>Migrations 0001–0015")]
    GEM["Google Gemini<br/>gemini-3.5-flash-lite"]
    EXT["SerpApi & ScraperAPI<br/>SSRF-Guarded"]

    U -->|PKCE session| AUTH
    U -->|Direct upload| STG
    U -->|JWT + strict CORS| EDGE
    AUTH -->|Verify JWT| EDGE
    EDGE -->|RLS reads & fenced RPCs| DB
    EDGE -->|Stream + magic bytes| STG
    EDGE -->|Structured JSON| GEM
    EDGE -->|Search & scrape| EXT
```

### Electric Porcelain Design System

<p>
  <img src="https://img.shields.io/badge/Porcelain-%23FAF9F6-FAF9F6?style=flat-square&labelColor=FAF9F6" alt="Porcelain #FAF9F6" />
  <img src="https://img.shields.io/badge/Electric%20Blue-%23283DF5-283DF5?style=flat-square" alt="Electric Blue #283DF5" />
  <img src="https://img.shields.io/badge/Deep%20Ink-%23191A22-191A22?style=flat-square" alt="Deep Ink #191A22" />
  <img src="https://img.shields.io/badge/Soft%20Tint-%23DCE3FF-DCE3FF?style=flat-square" alt="Soft Tint #DCE3FF" />
</p>

Paired with **Plus Jakarta Sans** (UI), **Instrument Serif** (editorial italic accents), and **IBM Plex Mono** (codes, IDs & lifecycle badges).

---

## Security by Design

| Guarantee | What We Enforce |
| :--- | :--- |
| **Strict RLS Everywhere** | Every user-owned table restricts reads to `user_id = (SELECT auth.uid())`. Sensitive tables block direct client `INSERT`/`UPDATE`/`DELETE`. |
| **Cross-Account Session Isolation** | Full-page navigation on sign-in/sign-out (blocks redirect if `signOut()` fails), `user.id` component keying, `onAuthStateChange` resets (including `null` sessions), multi-request `AbortController` set tracking, and epoch fencing on async chat/research responses. |
| **Zero-Cache Auth Responses** | All authenticated Edge Functions emit `Cache-Control: no-store, private` and deduplicated `Vary: Origin, Authorization`. |
| **Same-App DB Constraints** | Migration `0015` adds composite foreign keys ensuring `document_id`, `application_requirement_id`, and `application_id` share the exact same application and owner. |
| **Hardened File & AI Pipelines** | 15 MiB Edge streaming limit (50 MiB Storage cap), magic-byte signature verification (`415` on spoofing), durable `deleting` state fencing, `AbortController` timeouts on Gemini & Storage, SSRF guards, and atomic PostgreSQL Gemini rate limits. |
| **Server-Only Secrets** | Only `NEXT_PUBLIC_*` public config ships to `frontend/`. All API keys and `SUPABASE_SERVICE_ROLE_KEY` stay strictly inside Supabase Edge Functions. |

### What SUBMITSAFE Never Does

- Never trusts client-supplied `user_id`, roles, `app_metadata`, or storage paths
- Never invents official URLs, fees, deadlines, or government eligibility rules
- Never lets Gemini independently declare an application "pass" or "approved"
- Never suggests altering official identity documents or certificates
- Never exposes the temporary demo code (`000000`) on the normal 8-digit `/verify-email` flow

---

## Deep Dive Reference

<details>
<summary><b>API Surface — All 11 Deployed Edge Functions (<code>qhhsoqvzfavzzzxxipki</code>)</b></summary>

<br />

| Function | Live Version | Auth | Responsibility |
| :--- | :---: | :---: | :--- |
| `intake-chat` | `v3` | JWT | Natural-language intake extraction & AI-controlled structured readiness gate |
| `research` | `v3` | JWT | Job start/step (`202` continuation), status tracking, auto-import (`promote`), matching, confirmations & replacement history |
| `documents` | `v8` | JWT | Classification, bounded streaming extraction, magic-byte validation, safe replacement & durable deletion |
| `requirements` | `v9` | JWT | Extract proposed requirements from official text/PDFs with literal URL verification |
| `templates` | `v8` | JWT | Read templates/requirements & confirm/edit/reject rules (invalidates stale runs) |
| `analyze` | `v10` | JWT | Per-app locked, resumable (`202`) extraction + deterministic verification & scoring |
| `revalidate` | `v10` | JWT | Re-run deterministic checks after updates/replacements while preserving history |
| `findings` | `v8` | JWT | Acknowledge/resolve Smart Fix findings (`error`/`critical` require revalidation) |
| `assistant` | `v8` | JWT | Grounded workspace Q&A separating confirmed facts, official guidance, starter drafts & suggestions |
| `preview-register` | `v7` | Kill-switch | Temporary demo registration shortcut (`PREVIEW_REGISTRATION_ENABLED`) |
| `health` | `v6` | Public | Public health check (`ACAO: *`, `Cache-Control: no-store`) |

</details>

<details>
<summary><b>Database Schema — All 15 Applied Migrations (<code>0001</code>–<code>0015</code>)</b></summary>

<br />

- **`0001`–`0003`** — Core schema (`profiles`, `application_types`, `requirement_templates`, `applications`, `documents`, `extraction_results`, `verification_runs`, `verification_findings`), RLS policies & private Storage bucket policies
- **`0004`** — Persistent `application_requirements` & deterministic score breakdowns (SELECT-only for `authenticated`)
- **`0005`–`0007`** — Atomic per-application analysis locks, document processing leases & stale-worker token fencing
- **`0008`** — Smart checklist metadata, provenance statuses & `accepted_formats` invariants
- **`0009`–`0010`** — `public.documents` column-level DML lockdown & durable `deleting` lifecycle state
- **`0011`** — Atomic PostgreSQL per-user Gemini rate limiting (`consume_gemini_rate_limits`)
- **`0012`–`0014`** — Research workspace tables, `requirement_document_matches` & non-destructive document replacement history
- **`0015`** — Composite foreign keys enforcing strict same-application & same-user isolation on `requirement_document_matches`

</details>

<details>
<summary><b>Repository Structure</b></summary>

<br />

```text
SUBMITSAFE/
├── frontend/                     # Next.js 16 App Router app
│   ├── public/brand/             # Official S-ribbon logo assets
│   └── src/
│       ├── app/                  # Routes (/, /login, /signup, /verify-email, /dashboard, /dashboard/applications/[id])
│       ├── components/
│       │   ├── auth/             # Auth forms + dismissible DemoCodeDialog
│       │   ├── dashboard/        # Dashboard overview, CreateApplicationFlow, SignOutButton
│       │   ├── design-system/    # BrandMark, StatusPill & Electric Porcelain primitives
│       │   ├── marketing/        # Landing & auth split-screen shells
│       │   ├── research/         # Intake chat, research workspace, acquisition cards & upload drawer
│       │   └── workspace/        # Checklist, documents, requirements, analysis, Smart Fix & AI assistant
│       └── lib/                  # Typed Edge client, Supabase SSR/auth, session isolation, matching & helpers
├── supabase/
│   ├── functions/                # 11 Deno/TypeScript Edge Functions + _shared/ modules & tests
│   ├── migrations/               # 15 additive PostgreSQL migrations (0001–0015)
│   ├── config.jsonc              # Supabase Auth, Storage & Edge Function configuration
│   └── seed.sql                  # Idempotent starter catalog & unverified templates
├── INTEGRATION.md                # Frontend/backend Edge API contract guide
└── INTEGRATION-AUDIT.md          # Integration audit snapshot
```

</details>

---

## Local Setup

```bash
# 1. Install frontend dependencies
npm --prefix frontend install

# 2. Copy environment templates (never commit real secrets)
cp frontend/.env.example frontend/.env.local
cp supabase/functions/.env.example supabase/functions/.env

# 3. Start the Next.js dev server
npm run dev:frontend
```

### Verification Suite

```bash
# Frontend (147 tests across 56 suites · 15/15 Next.js routes)
npm run typecheck:frontend
npm run lint:frontend
npm run test:frontend
npm run build:frontend

# Edge Functions (162 Deno tests · 67 linted files)
npm run functions:fmt
npm run functions:check
npm run functions:lint
npm run functions:test
```

---

## Live Rollout Status

- **Production:** [`https://submitsafe.coded.in.net/`](https://submitsafe.coded.in.net/) (deployed from `main`), migrations `0001`–`0015`, all 11 Edge Functions `ACTIVE`.
- **Demo Access Notice:** Temporary preview registration (`PREVIEW_REGISTRATION_ENABLED=true`, code `000000`) is active via the dismissible **Demo code?** modal on `/signup` for the hackathon demo — disable immediately afterward.
- **Pending Manual Check:** Controlled same-browser **Account A → sign out → Account B → sign out → Account A** live smoke test with two dedicated test accounts.

---

<div align="center">

<br />

<img src="frontend/public/brand/submitsafe-logo-transparent.png" alt="SUBMITSAFE" width="42" />

**Built with care to help every applicant _submit with confidence._**

<sub>© 2026 SUBMITSAFE · Powered by Next.js, Supabase & Google Gemini</sub>

</div>
