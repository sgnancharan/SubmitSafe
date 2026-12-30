"use client";

import {
  Check,
  FileCheck2,
  FolderOpen,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import type { JourneyStageKey, JourneyStateResult } from "@/lib/workspace/journey-state";

const STAGE_ICONS: Record<JourneyStageKey, typeof FolderOpen> = {
  prepare: FolderOpen,
  verify: FileCheck2,
  correct: Wrench,
  ready: ShieldCheck,
};

/**
 * Compact 4-stage preparation journey (`Prepare → Verify → Correct → Ready`).
 *
 * Reflects actual backend state only; never frames `Ready` as application
 * acceptance probability or marks unverified uploads as `Ready`.
 */
export function JourneyIndicator({
  journey,
  className,
}: {
  journey: JourneyStateResult;
  className?: string;
}) {
  return (
    <ol
      aria-label="Application preparation progress"
      className={cn(
        "flex flex-wrap items-center gap-x-1.5 gap-y-2 text-[11.5px] sm:gap-x-2",
        className,
      )}
    >
      {journey.steps.map((step, idx) => {
        const Icon = step.state === "done" ? Check : STAGE_ICONS[step.key];
        const isCurrent = step.state === "current";
        const isDone = step.state === "done";
        const isSkipped = step.state === "skipped";
        const isReadyCurrent = isCurrent && step.key === "ready";
        const isCorrectCurrent = isCurrent && step.key === "correct";

        return (
          <li
            key={step.key}
            aria-current={isCurrent ? "step" : undefined}
            className="flex items-center gap-1.5 sm:gap-2"
          >
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ss-transition",
                isReadyCurrent
                  ? "bg-success-bg text-success ring-1 ring-inset ring-success-border"
                  : isCorrectCurrent
                    ? "bg-warning-bg text-warning ring-1 ring-inset ring-warning-border"
                    : isCurrent
                      ? "bg-electric-tint text-electric ring-1 ring-inset ring-info-border"
                      : isDone
                        ? "text-success"
                        : isSkipped
                          ? "text-ink-subtle/60 line-through decoration-rule-strong"
                          : "text-ink-subtle",
              )}
            >
              <Icon
                className={cn("size-3 shrink-0", isCurrent && "stroke-[2.25]")}
                aria-hidden="true"
              />
              <span>{step.label}</span>
            </span>

            {idx < journey.steps.length - 1 ? (
              <span
                aria-hidden="true"
                className={cn(
                  "hidden h-px w-4 sm:inline-block",
                  isDone ? "bg-success-border" : "bg-rule-strong",
                )}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
