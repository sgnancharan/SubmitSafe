import Image from "next/image";
import { cn } from "cn";

interface BrandMarkProps {
  size?: "sm" | "md";
  inverted?: boolean;
  showWordmark?: boolean;
  className?: string;
}

/**
 * Official SUBMITSAFE brand mark rendering the approved S-ribbon logo asset
 * (`/brand/submitsafe-logo.png`) with separate typographic wordmark.
 */
export function BrandMark({
  size = "md",
  inverted = false,
  showWordmark = true,
  className,
}: BrandMarkProps) {
  const dimension = size === "sm" ? 26 : 30;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-2.5 font-bold tracking-[0.08em] whitespace-nowrap",
        size === "sm" ? "text-[13px]" : "text-[14px]",
        inverted ? "text-porcelain" : "text-ink",
        className,
      )}
    >
      <Image
        src="/brand/submitsafe-logo.png"
        alt="SUBMITSAFE"
        width={dimension}
        height={dimension}
        priority
        className={cn(
          "shrink-0 object-cover ring-1",
          size === "sm" ? "size-[26px] rounded-[6px]" : "size-[30px] rounded-[7px]",
          inverted ? "ring-white/20" : "ring-ink/10",
        )}
      />
      {showWordmark ? <span>SUBMITSAFE</span> : null}
    </span>
  );
}
