import { Badge } from "@/components/ui/badge";

export function ApplicationStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "ready":
      return (
        <Badge className="border-emerald-500/35 bg-emerald-500/15 text-emerald-300">
          Ready
        </Badge>
      );
    case "needs_attention":
    case "not_ready":
      return (
        <Badge className="border-amber-500/35 bg-amber-500/15 text-amber-300">
          Needs Attention
        </Badge>
      );
    case "verifying":
      return (
        <Badge className="border-primary/40 bg-primary/15 text-blue-200">
          Verifying
        </Badge>
      );
    case "collecting_documents":
      return (
        <Badge variant="secondary">Collecting Documents</Badge>
      );
    case "incomplete":
      return <Badge variant="outline">Incomplete</Badge>;
    default:
      return (
        <Badge variant="outline" className="capitalize">
          {status.replace(/_/g, " ")}
        </Badge>
      );
  }
}

export function SeverityBadge({ severity }: { severity: string }) {
  switch (severity) {
    case "critical":
      return (
        <Badge className="border-red-500/40 bg-red-500/15 text-red-300">
          Critical
        </Badge>
      );
    case "error":
      return (
        <Badge className="border-orange-500/40 bg-orange-500/15 text-orange-300">
          Error
        </Badge>
      );
    case "warning":
      return (
        <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-300">
          Warning
        </Badge>
      );
    default:
      return (
        <Badge className="border-primary/35 bg-primary/15 text-blue-200">
          Info
        </Badge>
      );
  }
}

export function ReviewStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "resolved":
      return (
        <Badge className="border-emerald-500/35 bg-emerald-500/15 text-emerald-300">
          Resolved
        </Badge>
      );
    case "acknowledged":
      return (
        <Badge className="border-primary/35 bg-primary/15 text-blue-200">
          Acknowledged
        </Badge>
      );
    case "dismissed":
      return <Badge variant="outline">Dismissed</Badge>;
    default:
      return <Badge variant="secondary">Pending Review</Badge>;
  }
}
