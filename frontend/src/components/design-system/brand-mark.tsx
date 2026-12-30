import { cn } from "cn";

interface BrandMarkProps {
  size?: "sm" | "md";
  inverted?: boolean;
  showWordmark?: boolean;
  className?: string;
}

export function BrandMark({
  size = "md",
  inverted = false,
  showWordmark = true,
  className,
}: BrandMarkProps) {
  const iconBox = size === "sm" ? "size-6 rounded-[6px]" : "size-7 rounded-[7px]";
  const svgSize = size === "sm" ? 13 : 16;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-2.5 font-bold tracking-[0.08em] whitespace-nowrap",
        size === "sm" ? "text-[13px]" : "text-[14px]",
        inverted ? "text-porcelain" : "text-ink",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid shrink-0 place-items-center",
          iconBox,
          inverted ? "bg-electric" : "bg-ink",
        )}
      >
        <svg width={svgSize} height={svgSize} viewBox="0 0 20 20" fill="none">
          <rect
            x="2.5"
            y="2.5"
            width="15"
            height="15"
            rx="3.5"
            stroke={inverted ? "#FFFFFF" : "#DCE3FF"}
            strokeWidth="1.6"
          />
          <path
            d="M6.2 10.2l2.6 2.6 5.2-5.4"
            stroke="#FFFFFF"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {showWordmark ? <span>SUBMITSAFE</span> : null}
    </span>
  );
}
