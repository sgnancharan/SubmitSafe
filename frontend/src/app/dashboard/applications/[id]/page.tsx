import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { BrandMark } from "@/components/design-system";
import { Button } from "@/components/ui/button";
import { ApplicationWorkspace } from "@/components/workspace/application-workspace";
import { getVerifiedUser } from "@/lib/supabase/server";
import { loadApplicationWorkspaceData } from "@/lib/workspace/server-queries";

export const metadata: Metadata = {
  title: "Application Workspace — SUBMITSAFE",
  description:
    "Upload documents, confirm checklist requirements, and review readiness.",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function WorkspaceContent({
  paramsPromise,
}: {
  paramsPromise: Promise<{ id: string }>;
}) {
  // Opt this authenticated dynamic Suspense boundary into request-time rendering
  // so @supabase/auth-js Date.now() token-expiry checks do not fail Cache Components prerendering.
  await connection();
  const { id } = await paramsPromise;

  const user = await getVerifiedUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/dashboard/applications/${id}`)}`);
  }

  if (!UUID_REGEX.test(id)) {
    notFound();
  }

  const data = await loadApplicationWorkspaceData(user.id, id);
  if (!data) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
        <h1 className="text-xl font-semibold">Application not found</h1>
        <p className="text-sm text-muted-foreground">
          This application does not exist or belongs to another account.
        </p>
        <Button
          nativeButton={false}
          render={<Link href="/dashboard" />}
          variant="secondary"
        >
          Return to Dashboard
        </Button>
      </div>
    );
  }

  const metadataName =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "";
  const userLabel = metadataName || user.email || "Applicant";

  return (
    <ApplicationWorkspace
      key={user.id}
      userId={user.id}
      data={data}
      userLabel={userLabel}
      userEmail={user.email ?? null}
    />
  );
}

export default function ApplicationWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense
        fallback={
          <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-sm text-muted-foreground">
            <BrandMark size="md" showWordmark />
            <span>Loading application workspace...</span>
          </div>
        }
      >
        <WorkspaceContent paramsPromise={params} />
      </Suspense>
    </main>
  );
}
