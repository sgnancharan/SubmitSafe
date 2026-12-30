import Link from "next/link";
import { ArrowRight, Lock, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const architectureModules = [
  {
    icon: Lock,
    title: "Private by Default",
    badge: "RLS + Private Storage",
    description:
      "Every application, document, and readiness report is strictly scoped to your verified account.",
  },
  {
    icon: ShieldCheck,
    title: "Checklist-Driven Verification",
    badge: "Structured Rules",
    description:
      "Validate document completeness, expiry dates, and cross-document consistency before submission.",
  },
  {
    icon: Sparkles,
    title: "AI Document Readiness",
    badge: "Edge + Gemini",
    description:
      "Server-side Edge Functions extract and cross-check requirements without exposing credentials.",
  },
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center gap-10 px-6 py-16">
      <section className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>SUBMITSAFE</Badge>
          <Badge variant="outline">Document Readiness Platform</Badge>
        </div>

        <h1 className="max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">
          Verify your application documents before you submit.
        </h1>

        <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">
          Catch missing requirements, expired records, and identity mismatches
          early in a private workspace backed by Supabase Auth and PostgreSQL.
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button
            nativeButton={false}
            render={<Link href="/signup" />}
            size="lg"
            className="gap-2"
          >
            Create account
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
          <Button
            nativeButton={false}
            render={<Link href="/login" />}
            variant="outline"
            size="lg"
          >
            Sign in
          </Button>
          <Button
            nativeButton={false}
            render={<Link href="/dashboard" />}
            variant="ghost"
            size="lg"
          >
            Workspace
          </Button>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {architectureModules.map((mod) => {
          const Icon = mod.icon;
          return (
            <Card
              key={mod.title}
              className="border border-border/80 bg-card/85 backdrop-blur-sm"
            >
              <CardHeader className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex size-8 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <Badge variant="secondary">{mod.badge}</Badge>
                </div>
                <CardTitle className="pt-1 text-base">{mod.title}</CardTitle>
                <CardDescription className="text-xs leading-relaxed">
                  {mod.description}
                </CardDescription>
              </CardHeader>
              <CardContent />
            </Card>
          );
        })}
      </section>
    </main>
  );
}
