import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = path.resolve(__dirname, "../../../../..");

function readRepoFile(relPath: string): string {
  const absPath = path.join(REPO_ROOT, relPath);
  assert.equal(
    fs.existsSync(absPath),
    true,
    `Expected file to exist: ${relPath}`,
  );
  return fs.readFileSync(absPath, "utf8");
}

describe("Migration 0004 security and frontend read-only guarantees", () => {
  it("grants SELECT only to authenticated on application_requirements and denies direct PostgREST writes", () => {
    const sql = readRepoFile(
      "supabase/migrations/202612290004_application_requirements_and_scores.sql",
    );

    assert.match(
      sql,
      /ALTER TABLE public\.application_requirements ENABLE ROW LEVEL SECURITY;/i,
    );
    assert.match(
      sql,
      /REVOKE ALL ON public\.application_requirements FROM PUBLIC,\s*anon,\s*authenticated;/i,
    );
    assert.match(
      sql,
      /GRANT SELECT ON public\.application_requirements TO authenticated;/i,
    );

    assert.doesNotMatch(
      sql,
      /GRANT\s+(?:ALL|[^;]*\b(?:INSERT|UPDATE|DELETE)\b)[^;]*ON\s+public\.application_requirements\s+TO\s+(?:PUBLIC|anon|authenticated)/i,
    );
    assert.doesNotMatch(
      sql,
      /ON\s+public\.application_requirements\s+FOR\s+(?:INSERT|UPDATE|DELETE)\b/i,
    );
    assert.match(
      sql,
      /ON\s+public\.application_requirements\s+FOR\s+SELECT\s+TO\s+authenticated/i,
    );
    assert.match(
      sql,
      /\(status = 'confirmed' AND confirmed_at IS NOT NULL\)/i,
    );
  });

  it("keeps frontend application_requirements access strictly SELECT-only while routing writes via Edge Functions", () => {
    const serverQueries = readRepoFile(
      "frontend/src/lib/workspace/server-queries.ts",
    );
    assert.match(
      serverQueries,
      /\.from\("application_requirements"\)\s*\.select\(/,
    );
    assert.doesNotMatch(
      serverQueries,
      /\.from\("application_requirements"\)[\s\S]*?\.(?:insert|update|upsert|delete)\(/,
    );

    const requirementsPanel = readRepoFile(
      "frontend/src/components/workspace/requirements-panel.tsx",
    );
    assert.doesNotMatch(
      requirementsPanel,
      /\.from\("application_requirements"\)/,
    );
    assert.match(requirementsPanel, /\.extractRequirements\(/);
    assert.match(requirementsPanel, /\.confirmRequirements\(/);
  });

  it("enforces Stage 2 application analysis lock RPC restrictions in migration 0005", () => {
    const sql = readRepoFile(
      "supabase/migrations/202612300005_application_analysis_locks.sql",
    );

    assert.match(
      sql,
      /ALTER TABLE public\.application_analysis_locks ENABLE ROW LEVEL SECURITY;/i,
    );
    assert.match(
      sql,
      /REVOKE ALL ON public\.application_analysis_locks FROM PUBLIC,\s*anon,\s*authenticated;/i,
    );
    assert.match(
      sql,
      /SECURITY DEFINER[\s\S]*SET search_path = ''/i,
    );
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.acquire_application_analysis_lock[\s\S]*FROM PUBLIC,\s*anon,\s*authenticated;/i,
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.acquire_application_analysis_lock[\s\S]*TO service_role;/i,
    );
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.release_application_analysis_lock[\s\S]*FROM PUBLIC,\s*anon,\s*authenticated;/i,
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.release_application_analysis_lock[\s\S]*TO service_role;/i,
    );
  });

  it("defines additive document processing lease column in 0006 and idempotent starter seed.sql", () => {
    const sql0006 = readRepoFile(
      "supabase/migrations/202612300006_document_processing_lease.sql",
    );
    assert.match(
      sql0006,
      /ALTER TABLE public\.documents\s+ADD COLUMN processing_started_at timestamptz;/i,
    );

    const seedSql = readRepoFile("supabase/seed.sql");
    assert.match(seedSql, /INSERT INTO public\.application_types/i);
    assert.match(seedSql, /ON CONFLICT \(slug\) DO NOTHING;/i);
    assert.match(seedSql, /INSERT INTO public\.requirement_templates/i);
    assert.match(
      seedSql,
      /ON CONFLICT \(application_type_id, code\) DO NOTHING;/i,
    );
  });

  it("restricts all Stage 3 lock fencing RPCs strictly to service_role in migration 0007", () => {
    const sql0007 = readRepoFile(
      "supabase/migrations/202612300007_lock_fencing.sql",
    );

    for (const fnName of [
      "acquire_application_analysis_lock",
      "renew_application_analysis_lock",
      "persist_fenced_verification_run",
      "claim_document_extraction_lock",
      "renew_document_extraction_lock",
      "complete_document_extraction_fenced",
      "fail_document_extraction_fenced",
    ]) {
      assert.match(
        sql0007,
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${fnName}[\\s\\S]*?FROM PUBLIC,\\s*anon,\\s*authenticated;`,
          "i",
        ),
      );
      assert.match(
        sql0007,
        new RegExp(
          `GRANT EXECUTE ON FUNCTION public\\.${fnName}[\\s\\S]*?TO service_role;`,
          "i",
        ),
      );
    }

    assert.match(sql0007, /FOR UPDATE/i);
  });
});
