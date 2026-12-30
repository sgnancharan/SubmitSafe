import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPrivateStoragePath,
  EDGE_PROCESSING_MAX_BYTES,
  sanitizeStorageFilename,
  STORAGE_BUCKET_MAX_BYTES,
  validateDocumentFileForUpload,
} from "./document-helpers";

describe("validateDocumentFileForUpload", () => {
  it("accepts valid PDF and image documents under the 15 MiB Edge ceiling", () => {
    assert.deepEqual(
      validateDocumentFileForUpload({
        name: "passport.pdf",
        type: "application/pdf",
        size: 1024 * 1024,
      }),
      { valid: true },
    );

    assert.deepEqual(
      validateDocumentFileForUpload({
        name: "transcript.png",
        type: "image/png",
        size: EDGE_PROCESSING_MAX_BYTES,
      }),
      { valid: true },
    );
  });

  it("rejects unsupported MIME types", () => {
    const result = validateDocumentFileForUpload({
      name: "malware.exe",
      type: "application/x-msdownload",
      size: 1024,
    });
    assert.equal(result.valid, false);
    assert.match(result.error ?? "", /Unsupported file type/i);
  });

  it("rejects empty files", () => {
    const result = validateDocumentFileForUpload({
      name: "blank.pdf",
      type: "application/pdf",
      size: 0,
    });
    assert.equal(result.valid, false);
    assert.match(result.error ?? "", /empty/i);
  });

  it("enforces the 15 MiB Edge processing limit while acknowledging the 50 MiB bucket cap", () => {
    const overEdge = validateDocumentFileForUpload({
      name: "large.pdf",
      type: "application/pdf",
      size: EDGE_PROCESSING_MAX_BYTES + 1,
    });
    assert.equal(overEdge.valid, false);
    assert.match(overEdge.error ?? "", /15 MiB/i);

    const overBucket = validateDocumentFileForUpload({
      name: "huge.pdf",
      type: "application/pdf",
      size: STORAGE_BUCKET_MAX_BYTES + 1,
    });
    assert.equal(overBucket.valid, false);
    assert.match(overBucket.error ?? "", /50 MiB/i);
  });
});

describe("sanitizeStorageFilename and buildPrivateStoragePath", () => {
  it("strips directory traversal and path separators", () => {
    assert.equal(
      sanitizeStorageFilename("../../etc/passwd"),
      "passwd",
    );
    assert.equal(
      sanitizeStorageFilename("C:\\Users\\alice\\My Passport (1).pdf"),
      "My_Passport__1_.pdf",
    );
    assert.equal(sanitizeStorageFilename("../.."), "document");
  });

  it("formats a 3-segment owner/application storage path", () => {
    const path = buildPrivateStoragePath(
      "user-123",
      "app-456",
      "bank statement.pdf",
      "abc123",
    );
    assert.equal(path, "user-123/app-456/abc123-bank_statement.pdf");
  });
});
