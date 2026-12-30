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
});
