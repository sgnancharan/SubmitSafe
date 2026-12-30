"use client";

import { AlertTriangle, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { cn } from "cn";
import { StatusPill } from "@/components/design-system";
import { AiAssistantPanel } from "@/components/workspace/ai-assistant-panel";
import { AnalysisPanel } from "@/components/workspace/analysis-panel";
import { DocumentsPanel } from "@/components/workspace/documents-panel";
import { OperationToastHost } from "@/components/workspace/operation-toast-host";
import { RequirementsPanel } from "@/components/workspace/requirements-panel";
import { SmartDocumentChecklist } from "@/components/workspace/smart-document-checklist";
import { SmartFixCenter } from "@/components/workspace/smart-fix-center";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import { createClient } from "@/lib/supabase/client";
import {
  shouldResetOnAuthStateChange,
  shouldResetScopedChatState,
} from "@/lib/supabase/session-isolation";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import { EdgeFunctionError } from "@/lib/api/edge-client";
import {
  type AssistantConversationTurn,
  type AssistantServiceState,
  toAssistantProvenanceViewModel,
} from "@/lib/workspace/assistant-types";
import { buildChecklistViewModel } from "@/lib/workspace/checklist-adapter";
import {
  buildAssistantRequestHistory,
  isAssistantResponseForActiveApp,
} from "@/lib/workspace/contextual-assistant";
import { deriveApplicationJourney } from "@/lib/workspace/journey-state";
import {
  formatOperationErrorFeedback,
  type OperationFeedbackItem,
} from "@/lib/workspace/operation-feedback";
import type { WorkspaceBootstrapData } from "@/lib/workspace/server-queries";

type WorkspaceTab =
  | "checklist"
  | "documents"
  | "requirements"
  | "analysis"
  | "fixes"
  | "settings";

export function ApplicationWorkspace({
  userId,
  data,
  userLabel = "Applicant",
  userEmail = null,
}: {
  userId?: string;
  data: WorkspaceBootstrapData;
  userLabel?: string;
  userEmail?: string | null;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>("checklist");
  const [assistantOpen, setAssistantOpen] = React.useState(true);
  const [mobileAssistantOpen, setMobileAssistantOpen] = React.useState(false);
  const [assistantPrefill, setAssistantPrefill] = React.useState<{
    id: number;
    text: string;
  } | null>(null);
  const [assistantConversation, setAssistantConversation] = React.useState<
    AssistantConversationTurn[]
  >([]);
  const [assistantState, setAssistantState] =
    React.useState<AssistantServiceState>("idle");
  const lastAssistantQuestionRef = React.useRef<string | null>(null);
  const assistantInFlightRef = React.useRef(false);
  const activeAppIdRef = React.useRef(data.application.id);
  const activeUserIdRef = React.useRef<string | null>(userId ?? null);
  const assistantRequestSeqRef = React.useRef(0);
  const [trackedScope, setTrackedScope] = React.useState<{
    userId: string | null;
    scopeId: string;
  }>({
    userId: userId ?? null,
    scopeId: data.application.id,
  });

  // Reset controlled assistant state cleanly when switching users or applications.
  if (
    shouldResetScopedChatState(trackedScope, {
      userId: userId ?? null,
      scopeId: data.application.id,
    })
  ) {
    setTrackedScope({
      userId: userId ?? null,
      scopeId: data.application.id,
    });
    setAssistantConversation([]);
    setAssistantState("idle");
    setAssistantPrefill(null);
  }

  React.useEffect(() => {
    activeAppIdRef.current = data.application.id;
    activeUserIdRef.current = userId ?? null;
    assistantRequestSeqRef.current += 1;
    lastAssistantQuestionRef.current = null;
    assistantInFlightRef.current = false;
  }, [data.application.id, userId]);

  React.useEffect(() => {
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user?.id ?? null;
      if (
        shouldResetOnAuthStateChange({
          event,
          activeUserId: activeUserIdRef.current,
          nextUserId,
        })
      ) {
        activeUserIdRef.current = nextUserId;
        assistantRequestSeqRef.current += 1;
        lastAssistantQuestionRef.current = null;
        assistantInFlightRef.current = false;
        setAssistantConversation([]);
        setAssistantState("idle");
        setAssistantPrefill(null);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);
  const [notifications, setNotifications] = React.useState<
    OperationFeedbackItem[]
  >([]);

  // Hydration-safe sync of `?tab=` query param from Resume Application Journey
  React.useEffect(() => {
    function syncTabFromUrl() {
      const param = new URLSearchParams(window.location.search).get("tab");
      if (
        param === "checklist" ||
        param === "documents" ||
        param === "requirements" ||
        param === "analysis" ||
        param === "fixes"
      ) {
        setActiveTab(param);
      } else {
        setActiveTab("checklist");
      }
    }
    const raf = window.requestAnimationFrame(syncTabFromUrl);
    window.addEventListener("popstate", syncTabFromUrl);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("popstate", syncTabFromUrl);
    };
  }, []);

  const dismissNotification = React.useCallback((id: string) => {
    setNotifications((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = React.useCallback(
    (item: Omit<OperationFeedbackItem, "id">) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setNotifications((prev) => {
        const deduped = prev.filter((existing) =>
          item.key
            ? existing.key !== item.key
            : !(existing.title === item.title && existing.message === item.message),
        );
        return [{ ...item, id }, ...deduped].slice(0, 3);
      });
      if (!item.persistent) {
        window.setTimeout(() => {
          dismissNotification(id);
        }, 5000);
      }
    },
    [dismissNotification],
  );

  const handleAskAi = React.useCallback((question: string) => {
    setAssistantPrefill({ id: Date.now(), text: question });
    if (window.innerWidth < 1280) {
      setMobileAssistantOpen(true);
    } else {
      setAssistantOpen(true);
    }
  }, []);

  const sendAssistantQuestion = React.useCallback(
    async (question: string, options?: { isRetry?: boolean }) => {
      const trimmed = question.trim();
      if (!trimmed || assistantInFlightRef.current) {
        return;
      }

      const requestAppId = data.application.id;
      const requestId = ++assistantRequestSeqRef.current;
      assistantInFlightRef.current = true;
      lastAssistantQuestionRef.current = trimmed;
      const priorHistory = buildAssistantRequestHistory(assistantConversation, {
        isRetry: options?.isRetry,
      });

      if (!options?.isRetry) {
        setAssistantConversation((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: "user", userText: trimmed },
        ]);
      }
      setAssistantState("loading");

      try {
        const client = getBrowserEdgeClient();
        const dto = await client.askAssistant({
          applicationId: requestAppId,
          question: trimmed,
          ...(priorHistory.length > 0
            ? { conversationHistory: priorHistory }
            : {}),
        });

        if (
          !isAssistantResponseForActiveApp(
            activeAppIdRef.current,
            requestAppId,
            assistantRequestSeqRef.current,
            requestId,
          )
        ) {
          return;
        }

        if (!dto || typeof dto.answer !== "string" || !dto.answer.trim()) {
          setAssistantState("error");
          notify({
            key: "assistant_empty",
            tone: "warn",
            title: "Empty assistant reply",
            message:
              "The assistant returned an incomplete response. Please retry your question.",
            persistent: true,
          });
          return;
        }

        const viewModel = toAssistantProvenanceViewModel(
          dto,
          `a-${Date.now()}`,
        );
        setAssistantConversation((prev) => [
          ...prev,
          { id: viewModel.id, role: "assistant", assistantResponse: viewModel },
        ]);
        setAssistantState("idle");
      } catch (err) {
        if (
          !isAssistantResponseForActiveApp(
            activeAppIdRef.current,
            requestAppId,
            assistantRequestSeqRef.current,
            requestId,
          )
        ) {
          return;
        }
        const isUnavailable =
          err instanceof EdgeFunctionError &&
          (err.code === "AI_NOT_CONFIGURED" ||
            err.code === "SERVICE_UNAVAILABLE" ||
            err.status === 404);
        setAssistantState(isUnavailable ? "backend_unavailable" : "error");
        notify(
          formatOperationErrorFeedback(
            err,
            "Unable to reach the assistant right now. Try again shortly.",
          ),
        );
      } finally {
        if (
          isAssistantResponseForActiveApp(
            activeAppIdRef.current,
            requestAppId,
            assistantRequestSeqRef.current,
            requestId,
          )
        ) {
          assistantInFlightRef.current = false;
        }
      }
    },
    [assistantConversation, data.application.id, notify],
  );

  const handleRetryAssistant = React.useCallback(() => {
    const last = lastAssistantQuestionRef.current;
    if (last) {
      void sendAssistantQuestion(last, { isRetry: true });
    } else {
      setAssistantState("idle");
    }
  }, [sendAssistantQuestion]);

  const checklistSummary = React.useMemo(
    () =>
      buildChecklistViewModel({
        systemTemplates: data.systemTemplates,
        applicationRequirements: data.applicationRequirements,
        documents: data.documents,
        verificationRuns: data.verificationRuns,
        latestFindings: data.latestFindings,
      }),
    [
      data.systemTemplates,
      data.applicationRequirements,
      data.documents,
      data.verificationRuns,
      data.latestFindings,
    ],
  );

  const activeRun =
    data.verificationRuns.find((r) => !r.is_stale) ??
    data.verificationRuns[0] ??
    null;

  const unresolvedBlockingCount = activeRun
    ? data.latestFindings.filter(
        (f) =>
          f.user_review_status !== "resolved" &&
          f.user_review_status !== "dismissed" &&
          (f.severity === "critical" || f.severity === "error"),
      ).length
    : 0;

  const unresolvedWarningCount = activeRun
    ? data.latestFindings.filter(
        (f) =>
          f.user_review_status !== "resolved" &&
          f.user_review_status !== "dismissed" &&
          f.severity === "warning",
      ).length
    : 0;

  const journey = React.useMemo(
    () =>
      deriveApplicationJourney({
        totalConfirmed: checklistSummary.totalConfirmed,
        missingRequiredCount: checklistSummary.confirmedItems.filter(
          (i) => i.status === "not_uploaded" && i.mandatoryStatus === "required",
        ).length,
        hasAnyCompletedRun: Boolean(activeRun && activeRun.status === "completed"),
        isRunStale: Boolean(activeRun?.is_stale),
        overallReadiness: activeRun?.overall_readiness ?? null,
        unresolvedBlockingCount,
        unresolvedWarningCount,
        hasUnreadableDocument: checklistSummary.confirmedItems.some(
          (i) => i.status === "unable_to_verify",
        ),
      }),
    [
      checklistSummary.totalConfirmed,
      checklistSummary.confirmedItems,
      activeRun,
      unresolvedBlockingCount,
      unresolvedWarningCount,
    ],
  );

  function refreshWorkspace() {
    router.refresh();
  }

  const tabs: Array<{ id: WorkspaceTab; label: string; count?: number }> = [
    {
      id: "checklist",
      label: "Checklist",
      count: checklistSummary.totalConfirmed,
    },
    { id: "documents", label: "Documents", count: data.documents.length },
    {
      id: "requirements",
      label: "Requirements",
      count:
        checklistSummary.totalConfirmed + checklistSummary.proposedItems.length,
    },
    { id: "analysis", label: "Readiness Report" },
    {
      id: "fixes",
      label: "Smart Fix",
      count: data.latestFindings.filter(
        (f) => f.user_review_status !== "resolved" && f.user_review_status !== "dismissed",
      ).length,
    },
  ];

  const assistantRailElement = (
    <AiAssistantPanel
      applicationTitle={data.application.title}
      missingCount={checklistSummary.missingConfirmed}
      needsActionCount={checklistSummary.needsActionConfirmed}
      currentUploadedCount={data.documents.length}
      currentConfirmedCount={checklistSummary.totalConfirmed}
      prefilledDraft={assistantPrefill}
      conversation={assistantConversation}
      serviceState={assistantState}
      onSendMessage={(text) => void sendAssistantQuestion(text)}
      onRetry={handleRetryAssistant}
      variant="rail"
      onCollapse={() => setAssistantOpen(false)}
      onCloseSheet={() => setMobileAssistantOpen(false)}
    />
  );

  const assistantSheetElement = (
    <AiAssistantPanel
      applicationTitle={data.application.title}
      missingCount={checklistSummary.missingConfirmed}
      needsActionCount={checklistSummary.needsActionConfirmed}
      currentUploadedCount={data.documents.length}
      currentConfirmedCount={checklistSummary.totalConfirmed}
      prefilledDraft={assistantPrefill}
      conversation={assistantConversation}
      serviceState={assistantState}
      onSendMessage={(text) => void sendAssistantQuestion(text)}
      onRetry={handleRetryAssistant}
      variant="sheet"
      onCollapse={() => setAssistantOpen(false)}
      onCloseSheet={() => setMobileAssistantOpen(false)}
    />
  );

  return (
    <WorkspaceShell
      activeNav="applications"
      userLabel={userLabel}
      userEmail={userEmail}
      assistantPanel={assistantRailElement}
      assistantSheetPanel={assistantSheetElement}
      assistantOpen={assistantOpen}
      onToggleAssistant={setAssistantOpen}
      mobileAssistantOpen={mobileAssistantOpen}
      onToggleMobileAssistant={setMobileAssistantOpen}
    >
      <div className="space-y-6">
        {data.migration0004Pending ? (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-sm text-ink"
          >
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-semibold text-warning">
                Database migration 202612290004 is pending remote application
              </p>
              <p className="text-xs leading-relaxed text-ink-muted">
                Direct private document uploads work now, while proposed
                requirement persistence and persisted readiness score breakdowns
                require applying{" "}
                <code className="font-mono text-[11px] text-ink">
                  202612290004_application_requirements_and_scores.sql
                </code>{" "}
                and deploying the Edge Functions.
              </p>
            </div>
          </div>
        ) : null}

        {/* Workspace View Switcher */}
        {activeTab !== "settings" ? (
          <nav
            aria-label="Application workspace views"
            className="flex flex-wrap gap-1.5 border-b border-rule pb-3"
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-semibold ss-transition",
                    isActive
                      ? "bg-ink text-porcelain"
                      : "text-ink-muted hover:bg-porcelain-recessed hover:text-ink",
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.count !== undefined ? (
                    <span
                      className={cn(
                        "rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                        isActive
                          ? "bg-white/15 text-porcelain"
                          : "bg-porcelain-recessed text-ink-muted",
                      )}
                    >
                      {tab.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        ) : null}

        {activeTab === "checklist" ? (
          <SmartDocumentChecklist
            applicationId={data.application.id}
            applicationTitle={data.application.title}
            applicationTypeName={data.application.application_type_name}
            applicationStatus={data.application.status}
            summary={checklistSummary}
            latestScore={activeRun?.readiness_score ?? null}
            isRunStale={Boolean(activeRun?.is_stale)}
            hasActiveRun={Boolean(activeRun)}
            blockingFindingsCount={
              activeRun && !activeRun.is_stale ? unresolvedBlockingCount : 0
            }
            journey={journey}
            onRefresh={refreshWorkspace}
            onNavigateTab={(t) => setActiveTab(t)}
            onOpenMobileAssistant={() => setMobileAssistantOpen(true)}
            onAskAi={handleAskAi}
            onNotify={notify}
          />
        ) : null}

        {activeTab === "documents" ? (
          <DocumentsPanel
            applicationId={data.application.id}
            documents={data.documents}
            onRefresh={refreshWorkspace}
            onApplicationStatusChanged={refreshWorkspace}
          />
        ) : null}

        {activeTab === "requirements" ? (
          <RequirementsPanel
            applicationId={data.application.id}
            systemTemplates={data.systemTemplates}
            applicationRequirements={data.applicationRequirements}
            documents={data.documents}
            migration0004Pending={data.migration0004Pending}
            onRefresh={refreshWorkspace}
          />
        ) : null}

        {activeTab === "analysis" ? (
          <AnalysisPanel
            applicationId={data.application.id}
            applicationTitle={data.application.title}
            runs={data.verificationRuns}
            findings={data.latestFindings}
            documents={data.documents}
            checklistSummary={checklistSummary}
            hasConfirmedRequirements={checklistSummary.totalConfirmed > 0}
            onAnalysisComplete={refreshWorkspace}
            onNavigateTab={(t) => setActiveTab(t)}
          />
        ) : null}

        {activeTab === "fixes" ? (
          <SmartFixCenter
            applicationId={data.application.id}
            findings={data.latestFindings}
            documents={data.documents}
            activeRun={activeRun}
            hasConfirmedRequirements={checklistSummary.totalConfirmed > 0}
            onRefresh={refreshWorkspace}
            onNavigateTab={(t) => setActiveTab(t)}
            onAskAi={handleAskAi}
          />
        ) : null}

        <OperationToastHost
          items={notifications}
          onDismiss={dismissNotification}
        />

        {activeTab === "settings" ? (
          <section className="space-y-5">
            <div className="space-y-1">
              <h1 className="text-2xl font-bold tracking-tight text-ink">
                Workspace settings
              </h1>
              <p className="text-sm text-ink-muted">
                Supported account and privacy controls for your active session.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-rule-strong bg-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-ink">Account</h2>
                  <StatusPill tone="ok">Verified session</StatusPill>
                </div>
                <p className="text-sm font-medium text-ink">{userLabel}</p>
                {userEmail ? (
                  <p className="font-mono text-xs text-ink-subtle">
                    {userEmail}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2 rounded-xl border border-rule-strong bg-card p-5">
                <div className="flex items-center gap-2 text-sm font-bold text-ink">
                  <ShieldCheck
                    className="size-4 text-electric"
                    aria-hidden="true"
                  />
                  <span>Storage &amp; privacy scope</span>
                </div>
                <p className="text-xs leading-relaxed text-ink-muted">
                  Documents are stored in your private{" "}
                  <code className="font-mono text-[11px] text-ink">
                    application-documents
                  </code>{" "}
                  bucket with short-lived signed preview URLs. Deletion removes
                  both the storage object and database record.
                </p>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </WorkspaceShell>
  );
}
