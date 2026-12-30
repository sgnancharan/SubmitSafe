import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  closeDemoCodeDialog,
  copyDemoCodeToClipboard,
  createInitialDemoCodeDialogState,
  DEMO_CODE_DIALOG_COPY,
  DEMO_REGISTRATION_CODE,
  getNextFocusTrapIndex,
  openDemoCodeDialog,
  reduceDemoCodeDialogKeyDown,
} from "./demo-code-helpers";

const SRC_ROOT = path.resolve(__dirname, "../../../../src");

describe("demo-code dialog state and copy helpers", () => {
  it("exposes the required demo registration code and copy", () => {
    assert.equal(DEMO_REGISTRATION_CODE, "000000");
    assert.equal(DEMO_CODE_DIALOG_COPY.triggerLabel, "Demo code?");
    assert.equal(
      DEMO_CODE_DIALOG_COPY.fullHeading,
      "Demo registration code: 000000",
    );
    assert.equal(
      DEMO_CODE_DIALOG_COPY.usage,
      "Use this code to create a demo account.",
    );
    assert.equal(
      DEMO_CODE_DIALOG_COPY.disclaimer,
      "Demo only — this does not verify email ownership.",
    );
    assert.equal(DEMO_CODE_DIALOG_COPY.copyButton, "Copy code");
    assert.equal(DEMO_CODE_DIALOG_COPY.closeButton, "Close");
  });

  it("opens, closes, and dismisses cleanly on Escape", () => {
    const initial = createInitialDemoCodeDialogState();
    assert.deepEqual(initial, { open: false, copyStatus: "idle" });

    // Escape while closed is a no-op.
    assert.deepEqual(reduceDemoCodeDialogKeyDown(initial, "Escape"), initial);

    const opened = openDemoCodeDialog();
    assert.deepEqual(opened, { open: true, copyStatus: "idle" });

    // Non-Escape keys keep dialog open.
    assert.deepEqual(reduceDemoCodeDialogKeyDown(opened, "Enter"), opened);
    assert.deepEqual(reduceDemoCodeDialogKeyDown(opened, "Tab"), opened);

    // Escape closes and resets copy feedback.
    assert.deepEqual(
      reduceDemoCodeDialogKeyDown({ open: true, copyStatus: "copied" }, "Escape"),
      { open: false, copyStatus: "idle" },
    );

    // Explicit close resets copy feedback.
    assert.deepEqual(closeDemoCodeDialog(), { open: false, copyStatus: "idle" });
  });

  it("wraps keyboard focus cleanly forward and backward", () => {
    assert.equal(
      getNextFocusTrapIndex({ currentIndex: 0, totalItems: 3, shiftKey: false }),
      1,
    );
    assert.equal(
      getNextFocusTrapIndex({ currentIndex: 2, totalItems: 3, shiftKey: false }),
      0,
    );
    assert.equal(
      getNextFocusTrapIndex({ currentIndex: 0, totalItems: 3, shiftKey: true }),
      2,
    );
    assert.equal(
      getNextFocusTrapIndex({ currentIndex: -1, totalItems: 3, shiftKey: false }),
      0,
    );
    assert.equal(
      getNextFocusTrapIndex({ currentIndex: 0, totalItems: 0, shiftKey: false }),
      null,
    );
  });

  it("copies 000000 using the Clipboard API when available", async () => {
    let copiedText: string | null = null;
    const ok = await copyDemoCodeToClipboard(DEMO_REGISTRATION_CODE, {
      clipboard: {
        async writeText(text) {
          copiedText = text;
        },
      },
      fallbackDoc: null,
    });
    assert.equal(ok, true);
    assert.equal(copiedText, "000000");
  });

  it("falls back to execCommand when Clipboard API throws and returns false if all fail", async () => {
    let removed = false;
    let selected = false;
    let createdValue = "";
    const fallbackOk = await copyDemoCodeToClipboard(DEMO_REGISTRATION_CODE, {
      clipboard: {
        async writeText() {
          throw new Error("Permission denied");
        },
      },
      fallbackDoc: {
        body: {
          appendChild: () => undefined,
          removeChild: () => {
            removed = true;
          },
        },
        createElement: () => ({
          get value() {
            return createdValue;
          },
          set value(next: string) {
            createdValue = next;
          },
          setAttribute: () => undefined,
          style: {},
          focus: () => undefined,
          select: () => {
            selected = true;
          },
        }),
        execCommand: (cmd) => cmd === "copy",
      },
    });
    assert.equal(fallbackOk, true);
    assert.equal(createdValue, "000000");
    assert.equal(selected, true);
    assert.equal(removed, true);

    const bothFailed = await copyDemoCodeToClipboard(DEMO_REGISTRATION_CODE, {
      clipboard: null,
      fallbackDoc: null,
    });
    assert.equal(bothFailed, false);
  });
});

describe("demo-code UI placement and OTP isolation", () => {
  it("keeps the inline demo banner and mounts the Demo code? trigger + dialog on SignupForm", () => {
    const signupSource = readFileSync(
      path.join(SRC_ROOT, "components/auth/signup-form.tsx"),
      "utf8",
    );
    assert.match(signupSource, /role="note"/);
    assert.match(signupSource, /Demo code\?/);
    assert.match(signupSource, /aria-haspopup="dialog"/);
    assert.match(signupSource, /<DemoCodeDialog/);
    assert.match(signupSource, /registerWithPreviewCode/);

    const dialogSource = readFileSync(
      path.join(SRC_ROOT, "components/auth/demo-code-dialog.tsx"),
      "utf8",
    );
    assert.match(dialogSource, /role="dialog"/);
    assert.match(dialogSource, /aria-modal="true"/);
    assert.match(dialogSource, /event\.key === "Escape"/);
    assert.match(dialogSource, /copyDemoCodeToClipboard/);
    assert.match(dialogSource, /triggerRef\.current\?\.focus\(\)/);
  });

  it("never exposes 000000 or DemoCodeDialog in normal email OTP verification", () => {
    const verifyFormSource = readFileSync(
      path.join(SRC_ROOT, "components/auth/verify-email-form.tsx"),
      "utf8",
    );
    const verifyPageSource = readFileSync(
      path.join(SRC_ROOT, "app/verify-email/page.tsx"),
      "utf8",
    );
    for (const source of [verifyFormSource, verifyPageSource]) {
      assert.doesNotMatch(source, /000000/);
      assert.doesNotMatch(source, /DemoCodeDialog/);
      assert.doesNotMatch(source, /Demo code\?/i);
      assert.doesNotMatch(source, /demo-code-helpers/);
    }
  });
});
