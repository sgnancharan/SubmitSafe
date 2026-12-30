export const DEMO_REGISTRATION_CODE = "000000";

export const DEMO_CODE_DIALOG_COPY = {
  triggerLabel: "Demo code?",
  title: "Demo registration code",
  fullHeading: `Demo registration code: ${DEMO_REGISTRATION_CODE}`,
  usage: "Use this code to create a demo account.",
  disclaimer: "Demo only — this does not verify email ownership.",
  copyButton: "Copy code",
  copiedButton: "Copied",
  copiedStatus: `Copied ${DEMO_REGISTRATION_CODE} to your clipboard.`,
  copyFailedStatus: `Could not copy automatically. Select and copy ${DEMO_REGISTRATION_CODE} manually.`,
  closeButton: "Close",
  closeAriaLabel: "Close demo code dialog",
} as const;

export type DemoCodeCopyStatus = "idle" | "copied" | "failed";

export interface DemoCodeDialogState {
  open: boolean;
  copyStatus: DemoCodeCopyStatus;
}

export function createInitialDemoCodeDialogState(): DemoCodeDialogState {
  return { open: false, copyStatus: "idle" };
}

export function openDemoCodeDialog(): DemoCodeDialogState {
  return { open: true, copyStatus: "idle" };
}

export function closeDemoCodeDialog(): DemoCodeDialogState {
  return { open: false, copyStatus: "idle" };
}

export function reduceDemoCodeDialogKeyDown(
  state: DemoCodeDialogState,
  key: string,
): DemoCodeDialogState {
  if (state.open && key === "Escape") {
    return closeDemoCodeDialog();
  }
  return state;
}

export function getNextFocusTrapIndex(params: {
  currentIndex: number;
  totalItems: number;
  shiftKey: boolean;
}): number | null {
  const { currentIndex, totalItems, shiftKey } = params;
  if (totalItems <= 0) {
    return null;
  }

  if (shiftKey) {
    return currentIndex <= 0 ? totalItems - 1 : currentIndex - 1;
  }

  return currentIndex < 0 || currentIndex >= totalItems - 1
    ? 0
    : currentIndex + 1;
}

export interface ClipboardLike {
  writeText: (text: string) => Promise<void>;
}

export interface CopyFallbackDocLike {
  body: {
    appendChild: (node: unknown) => unknown;
    removeChild: (node: unknown) => unknown;
  };
  createElement: (tag: string) => {
    value: string;
    setAttribute: (name: string, value: string) => void;
    style: Record<string, string>;
    focus: () => void;
    select: () => void;
  };
  execCommand: (commandId: string) => boolean;
}

export async function copyDemoCodeToClipboard(
  code: string = DEMO_REGISTRATION_CODE,
  deps: {
    clipboard?: ClipboardLike | null;
    fallbackDoc?: CopyFallbackDocLike | null;
  } = {},
): Promise<boolean> {
  const clipboard =
    deps.clipboard !== undefined
      ? deps.clipboard
      : typeof navigator !== "undefined" && navigator.clipboard
        ? navigator.clipboard
        : null;

  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(code);
      return true;
    } catch {
      // Fall through to legacy execCommand fallback when available.
    }
  }

  const fallbackDoc =
    deps.fallbackDoc !== undefined
      ? deps.fallbackDoc
      : typeof document !== "undefined" &&
          typeof document.execCommand === "function"
        ? (document as unknown as CopyFallbackDocLike)
        : null;

  if (!fallbackDoc) {
    return false;
  }

  let textarea: ReturnType<CopyFallbackDocLike["createElement"]> | null = null;
  try {
    textarea = fallbackDoc.createElement("textarea");
    textarea.value = code;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.opacity = "0";
    fallbackDoc.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    return Boolean(fallbackDoc.execCommand("copy"));
  } catch {
    return false;
  } finally {
    if (textarea) {
      try {
        fallbackDoc.body.removeChild(textarea);
      } catch {
        // Ignore cleanup errors.
      }
    }
  }
}
