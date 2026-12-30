"use client";

import { LogOut } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/supabase/auth";
import { performSignOutTransition } from "@/lib/supabase/session-isolation";

export function SignOutButton() {
  const [signingOut, setSigningOut] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleSignOut() {
    setError(null);
    setSigningOut(true);
    try {
      const outcome = await performSignOutTransition({
        signOutFn: () => signOut(),
        // Full-page navigation wipes React state, Next.js Router Cache, and
        // in-memory Supabase browser client state across account boundaries.
        navigate: (url) => {
          window.location.assign(url);
        },
      });
      if (!outcome.ok) {
        setError(
          outcome.error ?? "Unable to sign out right now. Please try again.",
        );
      }
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleSignOut}
        disabled={signingOut}
        className="gap-1.5"
      >
        <LogOut className="size-3.5" aria-hidden="true" />
        {signingOut ? "Signing out..." : "Sign out"}
      </Button>
      {error ? (
        <p role="alert" className="text-[11px] font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
