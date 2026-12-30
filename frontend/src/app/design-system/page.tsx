import type { Metadata } from "next";
import { DesignSystemShowcase } from "@/components/design-system/design-system-showcase";

export const metadata: Metadata = {
  title: "Design System (Electric Porcelain) — SUBMITSAFE",
  description:
    "Phase 02A reusable Electric Porcelain design tokens, primitives, checklist patterns, and verification UI preview.",
};

export default function DesignSystemPage() {
  return <DesignSystemShowcase />;
}
