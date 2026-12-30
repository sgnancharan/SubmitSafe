import { CheckCircle2, Lock, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandMark, StatusPill } from "@/components/design-system";

interface AuthPorcelainShellProps {
  title: string;
  description: string;
  badge?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Frontend-owned Electric Porcelain split-screen authentication shell.
 *
 * Wraps the existing untouched `frontend/src/components/auth/*` forms so
 * Supabase PKCE, OTP, password validation, and route guards remain completely
 * unmodified while bringing the authentication experience into alignment with
 * the Signature landing page.
 */
export function AuthPorcelainShell({
  title,
  description,
  badge,
  children,
  footer,
}: AuthPorcelainShellProps) {
  return (
    <div className="grid min-h-screen w-full bg-background text-foreground lg:grid-cols-[0.95fr_1.05fr]">
      {/* Desktop Editorial Brand Panel */}
      <aside className="hidden flex-col justify-between bg-ink p-10 text-porcelain lg:flex xl:p-14">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.04em] text-white"
          >
            <BrandMark size="md" inverted showWordmark={false} />
            <span>
              submitsafe<span className="text-electric-tint">.</span>
            </span>
          </Link>
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-porcelain/65">
            Submit with confidence.
          </span>
        </div>

        <div className="max-w-md space-y-6">
          <h2 className="text-4xl font-bold leading-[1.08] tracking-[-0.03em] text-white">
            Small mistakes.{" "}
            <span className="block font-serif text-[1.12em] font-normal italic text-electric-tint">
              Big consequences.
            </span>
          </h2>
          <p className="text-sm leading-relaxed text-porcelain/78">
            Verify required documents, confirm official rules, and spot
            cross-document mismatches before you submit an application.
          </p>

          <ul className="space-y-3 border-t border-white/12 pt-6 text-xs text-porcelain/85">
            <li className="flex items-start gap-2.5">
              <CheckCircle2
                className="mt-0.5 size-4 shrink-0 text-electric-tint"
                aria-hidden="true"
              />
              <span>
                Smart Document Checklist separating confirmed rules from starter
                guidance.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-electric-tint"
                aria-hidden="true"
              />
              <span>
                Deterministic readiness checks — never a probability of
                application acceptance.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Lock
                className="mt-0.5 size-4 shrink-0 text-electric-tint"
                aria-hidden="true"
              />
              <span>
                Authenticated access with owner-scoped private document storage
                where supported.
              </span>
            </li>
          </ul>
        </div>

        <p className="text-xs text-porcelain/60">
          SUBMITSAFE never suggests altering official identity documents or
          certificates.
        </p>
      </aside>

      {/* Form Column */}
      <main className="flex flex-col justify-center px-5 py-10 sm:px-8 lg:px-14">
        <div className="mx-auto w-full max-w-[440px] space-y-6">
          {/* Compact mobile brand link + badge */}
          <div className="flex items-center justify-between gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-2 text-[20px] font-bold tracking-[-0.04em] text-ink lg:hidden"
            >
              <BrandMark size="sm" showWordmark={false} />
              <span>
                submitsafe<span className="text-electric">.</span>
              </span>
            </Link>
            <Link
              href="/"
              className="hidden text-xs font-medium text-ink-subtle ss-transition hover:text-ink lg:inline-flex"
            >
              ← Back to home
            </Link>
            {badge ? (
              <StatusPill tone="neutral" className="bg-card">
                {badge}
              </StatusPill>
            ) : null}
          </div>

          <div className="space-y-5 rounded-2xl border border-rule-strong bg-card p-6 shadow-[var(--shadow-paper)] sm:p-8">
            <div className="space-y-1.5">
              <h1 className="text-2xl font-bold tracking-[-0.025em] text-ink">
                {title}
              </h1>
              <p className="text-sm leading-relaxed text-ink-muted">
                {description}
              </p>
            </div>
            <div className="space-y-4">{children}</div>
          </div>

          {footer ? (
            <p className="text-center text-xs leading-relaxed text-ink-subtle">
              {footer}
            </p>
          ) : null}
        </div>
      </main>
    </div>
  );
}
