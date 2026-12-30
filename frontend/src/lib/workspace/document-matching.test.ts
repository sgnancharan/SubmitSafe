import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTHENTICITY_DISCLAIMER,
  LIFECYCLE_STAGES,
  lifecycleStageIndex,
  matchStatusMeta,
  resolveInitialUploadDestination,
} from "./document-matching";

describe("honest 6-stage document lifecycle & matching metadata", () => {
  it("defines strictly ordered lifecycle stages separating upload from verification", () => {
    assert.deepEqual(
      LIFECYCLE_STAGES.map((s) => s.key),
      ["uploaded", "classified", "extracted", "matched", "checked", "verified"],
    );
    assert.ok(lifecycleStageIndex("uploaded") < lifecycleStageIndex("verified"));
    assert.ok(lifecycleStageIndex("matched") < lifecycleStageIndex("checked"));
  });

  it("maps every explicit match status and keeps authenticity disclaimer clear", () => {
    assert.equal(matchStatusMeta("MATCHED").tone, "ok");
    assert.equal(matchStatusMeta("POSSIBLE_MATCH").tone, "warn");
    assert.equal(matchStatusMeta("NEEDS_USER_CONFIRMATION").tone, "warn");
    assert.equal(matchStatusMeta("NEEDS_REVIEW").tone, "bad");
    assert.equal(matchStatusMeta("NOT_MATCHED").tone, "bad");
    assert.match(AUTHENTICITY_DISCLAIMER, /do not prove government authenticity/i);
  });
});

describe("resolveInitialUploadDestination (cross-application isolation)", () => {
  const APPS = [
    { id: "nsrit-app", title: "NSRIT Scholarship" },
    { id: "pan-app", title: "PAN Card" },
  ];

  it("A: standalone PAN Card research with NSRIT Scholarship present does NOT auto-select NSRIT Scholarship", () => {
    const dest = resolveInitialUploadDestination({
      linkedApplicationId: null,
      applications: APPS,
    });
    assert.equal(dest.selectedAppId, "");
    assert.equal(dest.isLocked, false);
    assert.equal(dest.requiresExplicitSelection, true);
  });

  it("E: switching between PAN Card and NSRIT Scholarship locks to each linked app without leaking stale selection", () => {
    const pan = resolveInitialUploadDestination({
      linkedApplicationId: "pan-app",
      applications: APPS,
    });
    assert.equal(pan.selectedAppId, "pan-app");
    assert.equal(pan.isLocked, true);
    assert.equal(pan.requiresExplicitSelection, false);

    const nsrit = resolveInitialUploadDestination({
      linkedApplicationId: "nsrit-app",
      applications: APPS,
    });
    assert.equal(nsrit.selectedAppId, "nsrit-app");
    assert.equal(nsrit.isLocked, true);
    assert.equal(nsrit.requiresExplicitSelection, false);
  });

  it("blocks upload when linkedApplicationId is not in the user's application list", () => {
    const missing = resolveInitialUploadDestination({
      linkedApplicationId: "other-users-app",
      applications: APPS,
    });
    assert.equal(missing.selectedAppId, "");
    assert.equal(missing.isLocked, true);
    assert.equal(missing.requiresExplicitSelection, true);
  });
});
