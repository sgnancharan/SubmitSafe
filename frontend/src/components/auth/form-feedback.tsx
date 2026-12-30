import { AlertCircle, CheckCircle2 } from "lucide-react";

export function FieldError({
  id,
  message,
}: {
  id: string;
  message?: string;
}) {
  if (!message) {
    return null;
  }

  return (
    <p id={id} className="text-xs font-medium text-destructive" role="alert">
      {message}
    </p>
  );
}

export function FormStatusBanner({
  variant,
  message,
}: {
  variant: "error" | "success" | "info";
  message?: string;
}) {
  if (!message) {
    return null;
  }

  const styles =
    variant === "error"
      ? "border-destructive/40 bg-destructive/10 text-destructive"
      : variant === "success"
        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
        : "border-primary/35 bg-primary/10 text-blue-200";

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed ${styles}`}
    >
      {variant === "error" ? (
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      )}
      <span>{message}</span>
    </div>
  );
}
