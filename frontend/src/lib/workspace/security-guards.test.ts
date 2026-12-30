import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canPreviewDocument,
  isDocumentDeleting,
  isSafeExternalHttpsUrl,
  resolveTrustedStorageOrigin,
  validateDocumentPreviewUrl,
} from "./security-guards";

describe("validateDocumentPreviewUrl (SEC-004)", () => {
  const trusted = "https://abcproj.supabase.co";

  it("allows valid signed HTTPS URL matching exact trusted storage origin", () => {
    const res = validateDocumentPreviewUrl(
      "https://abcproj.supabase.co/storage/v1/object/sign/application-documents/u/a/file.pdf?token=secret-tok",
      { trustedOrigin: trusted, requireTrustedOrigin: true },
    );
    assert.equal(res.valid, true);
    if (res.valid) {
      assert.equal(res.origin, trusted);
    }
  });

  it("blocks substring/prefix hostname spoofing against trusted origin", () => {
    const res = validateDocumentPreviewUrl(
      "https://abcproj.supabase.co.attacker.example/storage/v1/file.pdf",
      { trustedOrigin: trusted, requireTrustedOrigin: true },
    );
    assert.equal(res.valid, false);
    if (!res.valid) {
      assert.equal(res.reason.includes("attacker"), false);
      assert.equal(res.reason.includes("token"), false);
    }
  });

  it("rejects javascript:, data:, file:, vbscript:, non-local http:, and embedded credentials", () => {
    const blocked = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "vbscript:msgbox(1)",
      "http://evil.example/file.pdf",
      "https://user:pass@abcproj.supabase.co/file.pdf?token=leak",
      "not-a-url",
      "",
    ];
    for (const raw of blocked) {
      const res = validateDocumentPreviewUrl(raw, { trustedOrigin: trusted });
      assert.equal(res.valid, false, `Expected blocked: ${raw}`);
      if (!res.valid) {
        assert.equal(res.reason.includes("leak"), false);
        assert.equal(res.reason.includes("secret"), false);
      }
    }
  });

  it("allows localhost HTTP origin only when explicitly configured as trusted local Supabase", () => {
    assert.equal(
      resolveTrustedStorageOrigin("http://127.0.0.1:54321"),
      "http://127.0.0.1:54321",
    );
    const localOk = validateDocumentPreviewUrl(
      "http://127.0.0.1:54321/storage/v1/object/sign/doc.pdf",
      { trustedOrigin: "http://127.0.0.1:54321", requireTrustedOrigin: true },
    );
    assert.equal(localOk.valid, true);
  });

  it("allows blob: URLs only when explicitly opted in", () => {
    assert.equal(
      validateDocumentPreviewUrl("blob:https://example.com/123").valid,
      false,
    );
    assert.equal(
      validateDocumentPreviewUrl("blob:https://example.com/123", {
        allowBlob: true,
      }).valid,
      true,
    );
  });
});

describe("isSafeExternalHttpsUrl", () => {
  it("permits clean https URLs and rejects http, javascript, data, and credentials", () => {
    assert.equal(isSafeExternalHttpsUrl("https://scholarships.gov.in"), true);
    assert.equal(isSafeExternalHttpsUrl("http://scholarships.gov.in"), false);
    assert.equal(isSafeExternalHttpsUrl("javascript:alert(1)"), false);
    assert.equal(isSafeExternalHttpsUrl("https://a:b@example.com"), false);
  });
});

describe("document deletion lifecycle guard (SEC-005)", () => {
  it("blocks preview requests while processing_status is deleting", () => {
    assert.equal(isDocumentDeleting({ processing_status: "deleting" }), true);
    assert.equal(isDocumentDeleting({ processing_status: "uploaded" }), false);
    const blocked = canPreviewDocument({ processing_status: "deleting" });
    assert.equal(blocked.allowed, false);
    assert.equal(canPreviewDocument({ processing_status: "extracted" }).allowed, true);
    assert.equal(canPreviewDocument(null).allowed, false);
  });
});
